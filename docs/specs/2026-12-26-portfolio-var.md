# Portfolio VaR v0.1.0

## Goal
Ship an ESM library and seven MCP tools over stdio and Streamable HTTP for keyless market data, portfolio risk, scenario analysis and guarded de-risking across ten Siebly SDKs.

## Decisions
Use closed UTC daily candles, aligned by date, and USD or stablecoin quotes valued at par. Provide deterministic fixtures. Compute portfolio loss quantiles, expected shortfall, covariance contributions and Cornish-Fisher estimates. Plan limit orders with explicit market rules. Preserve SDK defaults and attribution. Require process opt-in, per-call confirmation and environment credentials. Reserve capacity in a persistent local journal before submitting, retaining uncertain orders against limits. Bind HTTP to loopback.

Use SQLite transactions across requests and processes. Reserve the greater of quoted and limit notional against $1,000 per order, $5,000 per session, $10,000 per UTC day and ten open orders. Release slots on confirmed fills or cancellations. Keep asynchronous acknowledgements reserved. Use spot markets except for Hyperliquid perpetuals, which also provide the optional hedge leg.

## Acceptance criteria
All seven tools are discoverable, validated and callable on both transports. No tool accepts credentials. Dry runs require no private connection. Only owned orders can be canceled. Enforce per-order, session, UTC day and open-order limits. Ship declarations, CLI, manifest, MIT license, usage examples, fee disclosure and SDK links.

## Test plan
Check math and sizing with known inputs, guard failures and persistence, SDK signing and attribution with local interception, and both transports with real MCP clients. Gate public-data integration tests behind RUN_LIVE_TESTS=1 and verify refusal without it. Run typecheck, build, lint, offline tests and clean tarball installation checks. Do not contact production during development.
