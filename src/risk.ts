import quantile from "@stdlib/stats-base-dists-normal-quantile";
import { z } from "zod";
import {
  confidence,
  horizon,
  InputError,
  positions,
  symbol,
  type Position,
} from "./schema.js";

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const mean = (values: number[]) => sum(values) / values.length;
export function centered(data: number[]) {
  const avg = mean(data);
  return data.map((x) => x - avg);
}
export function covariance(x: number[], y: number[]) {
  return sum(x.map((v, i) => v * y[i])) / (x.length - 1);
}
function sigma(x: number[]) {
  return Math.sqrt(covariance(x, x));
}
export function aligned(portfolio: Position[], days = 1) {
  const length = portfolio[0].returns.length;
  if (length <= days || portfolio.some((p) => p.returns.length !== length))
    throw new InputError(
      "Provide aligned histories with at least horizon + 1 days",
    );
  return sum(portfolio.map((p) => Math.abs(p.quantity * p.price)));
}

export const riskInput = z.strictObject({
  positions,
  confidences: z.array(confidence).min(1).max(10).default([0.95, 0.99]),
  horizons: z.array(horizon).min(1).max(10).default([1]),
});
function horizonReturns(data: number[], days: number) {
  if (days === 1) return data;
  // Sliding product, keeping total-loss days out of the denominator.
  let zeros = 0,
    log = 0;
  return data
    .map((x, i) => {
      if (x === -1) zeros++;
      else log += Math.log1p(x);
      if (i >= days) {
        const old = data[i - days];
        if (old === -1) zeros--;
        else log -= Math.log1p(old);
      }
      const value = zeros ? -1 : Math.expm1(log);
      if (value > 1e45)
        throw new InputError("Compounded return exceeds calculation range");
      return value;
    })
    .slice(days - 1);
}

export function computePortfolioVar(input: z.input<typeof riskInput>) {
  const { positions: book, confidences, horizons } = riskInput.parse(input);
  return horizons.flatMap((days) => {
    const grossUsd = aligned(book, days);
    const assets = book.map((p) =>
      horizonReturns(p.returns, days).map((r) => -p.quantity * p.price * r),
    );
    const losses = assets[0].map((_, i) =>
      sum(assets.map((series) => series[i])),
    );
    const deviations = centered(losses);
    const vol = sigma(deviations);
    const rms = Math.sqrt(mean(deviations.map((x) => x * x)));
    const standardized = deviations.map((x) => (rms ? x / rms : 0));
    const skew = mean(standardized.map((x) => x ** 3));
    const excess = mean(standardized.map((x) => x ** 4)) - 3;
    const factors = assets.map((series) => {
      const x = centered(series);
      return {
        standalone: sigma(x),
        component: vol ? covariance(x, deviations) / vol : 0,
      };
    });
    const sorted = losses.sort((a, b) => b - a);
    return confidences.map((level) => {
      const z = quantile(level, 0, 1);
      const adjusted =
        z +
        ((z * z - 1) * skew) / 6 +
        ((z ** 3 - 3 * z) * excess) / 24 -
        ((2 * z ** 3 - 5 * z) * skew ** 2) / 36;
      const parametricVarUsd = z * vol;
      const tail = Number(((1 - level) * sorted.length).toPrecision(13));
      const full = Math.floor(tail);
      const cvarUsd =
        (sum(sorted.slice(0, full)) + (tail - full) * sorted[full]) / tail;
      const historicalVarUsd = sorted[full];
      const fraction = grossUsd
        ? Math.max(historicalVarUsd, parametricVarUsd) / grossUsd
        : 0;
      return {
        confidence: level,
        horizonDays: days,
        observations: sorted.length,
        grossUsd,
        historicalVarUsd,
        cvarUsd,
        parametricVarUsd,
        cornishFisherVarUsd: adjusted * vol,
        components: book.map((p, index) => ({
          index,
          exchange: p.exchange,
          symbol: symbol(p),
          varUsd: z * factors[index].component,
        })),
        diversificationBenefitUsd: Math.max(
          0,
          z * sum(factors.map((f) => f.standalone)) - parametricVarUsd,
        ),
        riskTier:
          fraction >= 0.1 ? "high" : fraction >= 0.05 ? "moderate" : "low",
      };
    });
  });
}

export const stressInput = z.strictObject({
  positions,
  riskBudgetUsd: z.number().nonnegative(),
  scenarios: z
    .array(
      z.strictObject({
        name: z.string().min(1).max(80),
        shocks: z.record(
          z.string().regex(/^[A-Z0-9]{2,16}$/),
          z.number().min(-1).max(100),
        ),
      }),
    )
    .max(25)
    .default([]),
});
export function runStressScenarios(input: z.input<typeof stressInput>) {
  const {
    positions: book,
    riskBudgetUsd,
    scenarios,
  } = stressInput.parse(input);
  const gross = aligned(book);
  function apply(name: string, shock: (p: Position) => number) {
    const pnlUsd = sum(book.map((p) => p.quantity * p.price * shock(p)));
    return {
      name,
      pnlUsd,
      pnlPct: gross ? (100 * pnlUsd) / gross : 0,
      breach: -pnlUsd > riskBudgetUsd,
    };
  }
  return [
    apply("BTC crash", (p) => (p.asset === "BTC" ? -0.15 : 0)),
    apply("Correlation +1, common -2 sigma", (p) =>
      Math.max(-1, -2 * sigma(centered(p.returns))),
    ),
    apply("Altcoin flush", (p) => (p.asset === "BTC" ? 0 : -0.3)),
    apply("Basis blowout", (p) => (p.exchange === "hyperliquid" ? -0.05 : 0)),
    ...scenarios.map((s) => apply(s.name, (p) => s.shocks[p.asset] ?? 0)),
  ];
}
