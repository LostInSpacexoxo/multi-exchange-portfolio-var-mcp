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
assert.equal(venues.length, 10);
const failures = [];
async function check(mode, read) {
  for (const { exchange } of venues) {
    try {
      const data = await read({
        markets: [{ exchange, asset: "BTC" }],
        days: 7,
      });
      assert.equal(data.fixture, false);
      const [s] = data.series;
      assert.equal(s.exchange, exchange);
      assert.ok(s.price > 0);
      assert.equal(s.candles.length, 8);
      assert.equal(s.returns.length, 7);
      assert.equal(s.logReturns.length, 7);
      assert.ok([...s.returns, ...s.logReturns].every(Number.isFinite));
      console.log(mode, exchange, "passed");
    } catch {
      failures.push(mode + " " + exchange);
    }
  }
}
await check("ESM", fetchPortfolioMarketReturns);
for (const mode of ["stdio", "http"]) {
  await withClient(mode, (client) =>
    check(mode, (args) => call(client, "fetch_portfolio_market_returns", args)),
  );
}
if (failures.length)
  throw Error("Public market data checks failed for " + failures.join(", "));
console.log("Public data verified on all ten venues via ESM, stdio and HTTP.");
