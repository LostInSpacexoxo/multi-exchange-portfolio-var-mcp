import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { call, withClient } from "./client.mjs";
for (const mode of ["stdio", "http"])
  test("MCP " + mode, { timeout: 20000 }, () =>
    withClient(mode, async (client, url) => {
      const { tools } = await client.listTools();
      assert.equal(tools.length, 7);
      for (const tool of tools) {
        assert.equal(tool.inputSchema.additionalProperties, false);
        assert.equal(
          tool.annotations.readOnlyHint,
          !/^(submit|cancel)/.test(tool.name),
        );
        assert.equal(
          tool.annotations.openWorldHint,
          /^(submit|cancel|fetch)/.test(tool.name),
        );
      }
      const venues = await call(client, "list_supported_exchanges");
      assert.equal(venues.length, 10);
      const data = await call(client, "fetch_portfolio_market_returns", {
        markets: venues.map((v) => ({ exchange: v.exchange, asset: "BTC" })),
        fixture: true,
        days: 10,
      });
      assert.equal(data.series.length, 10);
      const { price, returns, rules, exchange, asset } = data.series[0];
      const positions = [
        { price, returns, rules, exchange, asset, quantity: 0.04 },
      ];
      const risk = await call(client, "compute_portfolio_var", {
        positions,
        horizons: [1, 7],
      });
      assert.equal(risk.length, 4);
      assert.equal(
        (
          await call(client, "run_stress_scenarios", {
            positions,
            riskBudgetUsd: 10,
          })
        )[0].breach,
        true,
      );
      const { orders } = await call(client, "plan_derisk_hedge", { positions });
      const { order, preview } = orders[0];
      const dry = await call(client, "submit_guarded_derisk_order", { order });
      assert.ok(dry.dryRun);
      assert.deepEqual(dry.preview, preview);
      for (const [name, args] of [
        ["submit_guarded_derisk_order", { order, confirmLive: true }],
        ["submit_guarded_derisk_order", { order, apiKey: "placeholder" }],
        ["compute_portfolio_var", { positions: [] }],
        ["cancel_owned_derisk_order", { journalId: randomUUID() }],
        ["unknown", {}],
      ]) {
        const response = await client.callTool({ name, arguments: args });
        assert.ok(response.isError);
        assert.ok(!JSON.stringify(response).includes("placeholder"));
      }
      if (url) {
        assert.equal(
          (
            await fetch(url, {
              method: "POST",
              headers: { origin: "https://remote.invalid" },
            })
          ).status,
          403,
        );
        assert.equal(
          (
            await fetch(url, {
              method: "POST",
              headers: {
                accept: "application/json, text/event-stream",
                "content-type": "application/json",
              },
              body: "{",
            })
          ).status,
          400,
        );
      }
    }),
  );
test("CLI validates arguments and sends live notice only to stderr", () => {
  const run = (...args) =>
    spawnSync(process.execPath, ["dist/cli.js", ...args], {
      encoding: "utf8",
      input: "",
      timeout: 5000,
    });
  assert.equal(run("--version").stdout.trim(), "0.1.0");
  assert.equal(run("--http", "--port", "65536").status, 1);
  const live = run("--live");
  assert.equal(live.status, 0);
  assert.match(live.stderr, /SIEBLY.*0\.1%/);
  assert.equal(live.stdout, "");
});
