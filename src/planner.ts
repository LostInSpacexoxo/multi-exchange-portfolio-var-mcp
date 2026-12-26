import { z } from "zod";
import { Decimal } from "decimal.js";
import { aligned, computePortfolioVar, centered, covariance } from "./risk.js";
import {
  positions,
  position,
  confidence,
  rules,
  InputError,
  type Position,
} from "./schema.js";
import { orderPreview, type Order } from "./orders.js";

const tradable = position.extend({ rules });
export const planInput = z.strictObject({
  positions,
  confidence: confidence.default(0.95),
  fraction: z.number().positive().max(1).default(0.25),
  topN: z.number().int().min(1).max(10).default(1),
  hedge: tradable
    .extend({ exchange: z.literal("hyperliquid"), quantity: z.literal(0) })
    .optional()
    .describe("Optional new perpetual leg. Omit to trim top contributors."),
});
function rounded(p: Position, delta: number, reduce: boolean) {
  if (!p.rules)
    throw new InputError("Supply venue rules for each traded position");
  const { tickSize, quantityStep, minQuantity, minNotional } = p.rules;
  const quantity = new Decimal(Math.abs(delta))
    .div(quantityStep)
    .floor()
    .mul(quantityStep);
  const ticks = new Decimal(p.price).div(tickSize);
  const price = (delta > 0 ? ticks.floor() : ticks.ceil()).mul(tickSize);
  if (
    price.lte(0) ||
    quantity.lte(0) ||
    quantity.lt(minQuantity ?? 0) ||
    quantity.mul(price).lt(minNotional ?? 0)
  )
    throw new InputError("Order below venue minimum");
  const order: Order = {
    exchange: p.exchange,
    asset: p.asset,
    price: price.toNumber(),
    quantity: quantity.toNumber(),
    side: delta > 0 ? "buy" : "sell",
  };
  if (p.exchange === "hyperliquid") order.reduceOnly = reduce;
  return order;
}
export function planDeriskHedge(input: z.input<typeof planInput>) {
  const {
    positions: book,
    confidence,
    fraction,
    topN,
    hedge,
  } = planInput.parse(input);
  const estimate = () =>
    computePortfolioVar({
      positions: book,
      confidences: [confidence],
      horizons: [1],
    })[0];
  const before = estimate();
  const orders = [];
  function trade(p: Position, delta: number, reduce: boolean) {
    const order = rounded(p, delta, reduce);
    p.quantity = new Decimal(p.quantity)
      .plus(Math.sign(delta) * order.quantity)
      .toNumber();
    return { order, preview: orderPreview(order) };
  }
  if (hedge) {
    aligned([...book, hedge]);
    const pnl = centered(
      hedge.returns.map((_, i) =>
        book.reduce((a, p) => a + p.price * p.quantity * p.returns[i], 0),
      ),
    );
    const unit = centered(hedge.returns.map((x) => x * hedge.price));
    const variance = covariance(unit, unit);
    if (!variance) throw new InputError("Hedge has no variance");
    const delta = (-fraction * covariance(pnl, unit)) / variance;
    orders.push(trade(hedge, delta, false));
    book.push(hedge);
  } else {
    for (const { index } of before.components
      .filter((c) => c.varUsd > 0)
      .sort((a, b) => b.varUsd - a.varUsd)
      .slice(0, topN)) {
      const p = book[index];
      const delta = new Decimal(-p.quantity).mul(fraction).toNumber();
      orders.push(trade(p, delta, true));
    }
  }
  const after = estimate();
  const reductionUsd = before.parametricVarUsd - after.parametricVarUsd;
  if (reductionUsd <= 0)
    throw new InputError("No risk-reducing plan at this size");
  return {
    dryRun: true,
    orders,
    beforeVarUsd: before.parametricVarUsd,
    afterVarUsd: after.parametricVarUsd,
    reductionUsd,
    confidence,
    horizonDays: 1,
  };
}
