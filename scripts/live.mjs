import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
if (process.env.RUN_LIVE_TESTS !== "1") {
  console.error("Set RUN_LIVE_TESTS=1 to allow public exchange requests.");
  process.exit(1);
}
execFileSync("npm", ["run", "build"], { stdio: "inherit" });
const { fetchPortfolioMarketReturns, venues } =
  await import("../dist/index.js");
const { call, withClient } = await import("../test/client.mjs");
for (const v of venues)
  for (const key of v.requiredEnv) delete process.env[key];
const args = {
  markets: venues.map((v) => ({ exchange: v.exchange, asset: "BTC" })),
  days: 7,
};
function check(data) {
  assert.equal(data.fixture, false);
  assert.equal(data.series.length, 10);
  for (const [i, s] of data.series.entries()) {
    assert.equal(s.exchange, venues[i].exchange);
    assert.ok(s.price > 0);
    assert.equal(s.candles.length, 8);
    assert.equal(s.returns.length, 7);
    assert.ok([...s.returns, ...s.logReturns].every(Number.isFinite));
  }
}
check(await fetchPortfolioMarketReturns(args));
for (const mode of ["stdio", "http"])
  await withClient(mode, async (client) =>
    check(await call(client, "fetch_portfolio_market_returns", args)),
  );
console.log("Public data verified on all ten venues via ESM, stdio and HTTP.");
