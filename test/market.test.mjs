import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fetchPortfolioMarketReturns,
  exchanges,
  alignMarket,
} from "../dist/index.js";
test("daily series align across all venues and exclude partial bars", async () => {
  const args = {
    markets: exchanges.map((exchange) => ({ exchange, asset: "BTC" })),
    fixture: true,
    days: 10,
  };
  const result = await fetchPortfolioMarketReturns(args);
  assert.deepEqual(result, await fetchPortfolioMarketReturns(args));
  assert.equal(result.series.length, 10);
  assert.equal(result.dates.length, 10);
  for (const s of result.series) {
    assert.deepEqual(s.returns, result.series[0].returns);
    assert.equal(s.returns.length, 10);
    assert.ok(Math.abs(s.logReturns[0] - Math.log1p(s.returns[0])) < 1e-14);
  }
  const s = result.series[0];
  const end = Date.UTC(2025, 0, 1);
  s.candles.reverse();
  assert.deepEqual(alignMarket(s, 10, end).returns, s.returns);
  s.candles.splice(3, 1);
  assert.throws(() => alignMarket(s, 10, end));
});
