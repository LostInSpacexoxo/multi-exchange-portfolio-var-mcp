import { test } from "node:test";
import assert from "node:assert/strict";
import { computePortfolioVar, runStressScenarios } from "../dist/index.js";
const btc = {
  exchange: "binance",
  asset: "BTC",
  price: 100,
  quantity: 1,
  returns: [-0.2, -0.1, 0, 0.1, 0.2],
};
const eth = { ...btc, asset: "ETH", returns: btc.returns.map((x) => -x) };
const close = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 1e-7, String(actual));
test("empirical losses, fractional tail and Gaussian sample volatility", () => {
  const [a, b] = computePortfolioVar({
    positions: [btc],
    confidences: [0.8, 0.95],
    horizons: [1],
  });
  close(a.historicalVarUsd, 10);
  close(a.cvarUsd, 20);
  close(b.parametricVarUsd, Math.sqrt(250) * 1.64485362695147);
  close(b.components[0].varUsd, b.parametricVarUsd);
  const z = 1.64485362695147;
  close(
    b.cornishFisherVarUsd,
    Math.sqrt(250) * (z - (1.3 * (z ** 3 - 3 * z)) / 24),
  );
  close(
    computePortfolioVar({
      positions: [btc],
      confidences: [0.7],
      horizons: [1],
    })[0].cvarUsd,
    50 / 3,
  );
});
test("compounds overlapping horizons and rejects misalignment", () => {
  const [a] = computePortfolioVar({ positions: [btc], horizons: [2] });
  close(a.historicalVarUsd, 28);
  assert.throws(() =>
    computePortfolioVar({ positions: [btc, { ...eth, returns: [1, 2] }] }),
  );
  assert.throws(() => computePortfolioVar({ positions: [btc], horizons: [5] }));
});
test("offsetting returns diversify completely, signed components add up", () => {
  const [a] = computePortfolioVar({ positions: [btc, eth] });
  close(a.parametricVarUsd, 0);
  assert.ok(a.diversificationBenefitUsd > 0);
  const [b] = computePortfolioVar({
    positions: [btc, { ...eth, quantity: 0.5 }],
  });
  assert.ok(b.components[1].varUsd < 0);
  close(b.components[0].varUsd + b.components[1].varUsd, b.parametricVarUsd);
});
test("budget, correlated losses, basis and custom historical replay", () => {
  const results = runStressScenarios({
    positions: [btc, { ...eth, exchange: "hyperliquid" }],
    riskBudgetUsd: 10,
    scenarios: [{ name: "replay", shocks: { ETH: -0.4 } }],
  });
  assert.equal(results[0].pnlUsd, -15);
  assert.equal(results[0].breach, true);
  assert.ok(results[1].pnlUsd < -30);
  assert.equal(results[2].pnlUsd, -30);
  assert.equal(results[3].pnlUsd, -5);
  assert.equal(results[4].pnlPct, -20);
});
