import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const root = mkdtempSync(join(tmpdir(), "portfolio-package-"));
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const { name, version, mcpName } = read("package.json");
const manifest = read("server.json");
assert.equal(manifest.name, mcpName);
assert.equal(manifest.version, version);
assert.equal(manifest.packages[0].identifier, name);
assert.equal(manifest.packages[0].version, version);
const run = (program, ...args) =>
  execFileSync(program, args, { cwd: root, encoding: "utf8" });
try {
  execFileSync(
    "npm",
    ["pack", "--ignore-scripts", "--pack-destination", root],
    { stdio: "pipe" },
  );
  const archive = join(root, name + "-" + version + ".tgz");
  const entries = run("tar", "-tzf", archive).trim().split("\n");
  for (const required of [
    "package.json",
    "README.md",
    "LICENSE",
    "server.json",
    "dist/index.js",
    "dist/index.d.ts",
    "dist/cli.js",
  ])
    assert.ok(entries.includes("package/" + required));
  for (const entry of entries) {
    assert.match(
      entry,
      /^package\/(?:package\.json|README\.md|LICENSE|server\.json|dist\/[a-z-]+\.(?:js|d\.ts))$/,
    );
    assert.doesNotMatch(entry, /test|fixture|mock|spec|\.env/i);
    const body = run("tar", "-xOzf", archive, entry);
    assert.ok(
      !/(?:\/workspace|\/home\/box|-----BEGIN [^\n]*PRIVATE KEY|\b(?:ghp_|github_pat_|npm_)[a-zA-Z0-9_]{24,}|\bAKIA[A-Z\d]{16}|(?:api[_-]?(?:secret|key)|password|passphrase|private[_-]?key|token)\s*["']?\s*[:=]\s*["'][^"'\s]{8,}["'])/i.test(
        body,
      ),
      "Suspicious content in " + entry,
    );
  }
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ private: true, type: "module" }),
  );
  run(
    "npm",
    "install",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    archive,
    "@types/node@22",
  );
  const bin = join(root, "node_modules", ".bin", name);
  assert.match(run(bin, "--help"), /--http/);
  assert.equal(run(bin, "--version").trim(), version);
  const smoke = `import { createMcpServer,createHttpServer,computePortfolioVar,runStressScenarios,GuardedExecutor,planDeriskHedge,fetchPortfolioMarketReturns } from "${name}";
const { series: [p] } = await fetchPortfolioMarketReturns({markets:[{exchange:"binance",asset:"BTC"}],fixture:true});
const { price, rules, asset, exchange, returns } = p;
const positions = [{ price, rules, asset, exchange, returns, quantity:0.04 }];
const risk = computePortfolioVar({positions})[0].parametricVarUsd;
const plan = planDeriskHedge({positions});
const dry = await new GuardedExecutor().submit({order:plan.orders[0].order});
if (!dry.dryRun || !(risk > 0) || !runStressScenarios({positions,riskBudgetUsd:10}).length) throw Error();
await createMcpServer().close();
createHttpServer().close();
`;
  writeFileSync(join(root, "smoke.mts"), smoke);
  run(process.execPath, "--input-type=module", "-e", smoke);
  run(
    resolve("node_modules/.bin/tsc"),
    "--strict",
    "--target",
    "ES2023",
    "--module",
    "NodeNext",
    "--noEmit",
    "smoke.mts",
  );
  console.log(
    "Verified " +
      entries.length +
      " packed files, clean install, CLI, ESM and TypeScript declarations.",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
