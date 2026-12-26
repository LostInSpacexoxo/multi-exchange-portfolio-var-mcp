import { test } from "node:test";
import assert from "node:assert/strict";
import { planDeriskHedge } from "../dist/index.js";
const p = {
  asset: "BTC",
  exchange: "binance",
  quantity: 1.09,
  price: 100.08,
  returns: [0.1, -0.1, 0.2, -0.2],
  rules: { quantityStep: 0.1, tickSize: 0.25 },
};
test("trim rounds down and projects actual rounded exposure", () => {
  const r = planDeriskHedge({ positions: [p], fraction: 0.5 });
  assert.equal(r.orders[0].order.quantity, 0.5);
  assert.equal(r.orders[0].order.price, 100.25);
  assert.equal(r.orders[0].preview.params.quantity, "0.5");
  assert.ok(Math.abs(r.reductionUsd / r.beforeVarUsd - 0.5 / 1.09) < 1e-8);
  assert.throws(() => planDeriskHedge({ positions: [p], fraction: 0.01 }));
  assert.throws(() =>
    planDeriskHedge({
      positions: [{ ...p, rules: { ...p.rules, minNotional: 200 } }],
    }),
  );
});
test("minimum variance hedge can offset a short", () => {
  const r = planDeriskHedge({
    positions: [{ ...p, quantity: -1 }],
    fraction: 1,
    hedge: { ...p, exchange: "hyperliquid", quantity: 0 },
  });
  assert.equal(r.orders[0].order.side, "buy");
  assert.equal(r.orders[0].order.price, 100);
  assert.equal(r.orders[0].order.quantity, 1);
  assert.ok(r.afterVarUsd < 1e-10);
});
test("a decimal trim exactly on a quantity step retains the full step", () => {
  const result = planDeriskHedge({
    positions: [
      { ...p, quantity: 0.7, rules: { ...p.rules, quantityStep: 0.01 } },
    ],
    fraction: 0.1,
  });
  assert.equal(result.orders[0].order.quantity, 0.07);
});
