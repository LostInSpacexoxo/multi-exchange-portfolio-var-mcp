# multi-exchange-portfolio-var-mcp

Estimate portfolio losses, replay shocks and preview limit orders across ten venues. Public data and all calculations work without credentials. Requires Node.js 22.13+ and npm.

```sh
npm install multi-exchange-portfolio-var-mcp@0.1.0
npx -y multi-exchange-portfolio-var-mcp@0.1.0 --help
```

> **Hyperliquid referral and 0.1% builder fee**
>
> On live order or cancellation activity the SDK attempts to set the `SIEBLY` referral. Approved orders carry the Siebly builder code at **0.1%**. The SDK checks approval and may attempt approval in the background when given a main-wallet key. An agent wallet cannot grant it. Without confirmed approval the SDK can proceed without the builder. Review the [SDK notice](https://github.com/sieblyio/hyperliquid-api#referral--builder-codes-4-fee-discount) and [builder terms](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes) before enabling trading.

Install from GitHub with `npm install github:LostInSpacexoxo/multi-exchange-portfolio-var-mcp`. The Git install builds TypeScript during preparation. The npm examples target the v0.1.0 release once published.

## Run

```sh
npx -y multi-exchange-portfolio-var-mcp@0.1.0
npx -y multi-exchange-portfolio-var-mcp@0.1.0 --http --port 3000
npx -y multi-exchange-portfolio-var-mcp@0.1.0 --version
```

The first command waits for MCP messages on stdio. The second serves stateless Streamable HTTP at `http://127.0.0.1:3000/mcp`. Configure one transport per client. HTTP accepts MCP POST requests and checks Host and Origin. Any process with local access can call it. Keep it on a trusted machine and avoid exposing it through proxies. Prefer stdio for live execution.

### Claude Code

```sh
claude mcp add --transport stdio portfolio-var -- npx -y multi-exchange-portfolio-var-mcp@0.1.0
```

### Claude Desktop and Cursor

Merge this into Claude Desktop's `claude_desktop_config.json` or Cursor's `.cursor/mcp.json`.

```json
{
  "mcpServers": {
    "portfolio-var": {
      "command": "npx",
      "args": ["-y", "multi-exchange-portfolio-var-mcp@0.1.0"]
    }
  }
}
```

### Codex

Add to `~/.codex/config.toml`.

```toml
[mcp_servers.portfolio-var]
command = "npx"
args = ["-y", "multi-exchange-portfolio-var-mcp@0.1.0"]
```

## From prices to a dry run

Use the following as MCP tool arguments or import the typed ESM functions. Prices are USD per base unit. USDT and USDC are valued at par. Specify the uppercase base asset, e.g. `BTC`. Each venue has one quote and market type in this release.

| Tool | Inputs and result |
| --- | --- |
| `list_supported_exchanges` | `{}` returns venue IDs, candle and ticker market types, example symbols and required environment variable names. |
| `fetch_portfolio_market_returns` | `{"markets":[{"exchange":"binance","asset":"BTC"}],"days":30,"fixture":true}` returns aligned dates, OHLCV bars, ticker prices, order rules, simple `returns` and `logReturns`. Omit `fixture` for public data. |
| `compute_portfolio_var` | Supply `positions`, optional `confidences` (default `[0.95,0.99]`) and `horizons` (default `[1]`, e.g. `[1,7]`). Each horizon and confidence pair gets a separate report. |
| `run_stress_scenarios` | Supply `positions`, `riskBudgetUsd` and optionally `scenarios` such as `[{"name":"Replay","shocks":{"BTC":-0.15,"ETH":-0.22}}]`. Reports signed USD and percentage PnL and whether loss exceeds budget. |
| `plan_derisk_hedge` | Supply `positions` with `rules`, optional `fraction` (0.25), `topN` (1) and `confidence` (0.95). For a new offsetting leg add a Hyperliquid position as `hedge` with quantity zero and aligned history. |
| `submit_guarded_derisk_order` | Supply `{"order":{"exchange":"binance","asset":"BTC","side":"sell","quantity":0.01,"price":60000}}` to preview. A live submission returns a local `journalId` and the venue order ID on acknowledgement. |
| `cancel_owned_derisk_order` | Supply the returned UUID as `journalId` to preview cancellation. The journal supplies the venue, pair and order ID. |

A position contains `exchange`, `asset`, signed base-unit `quantity`, positive `price`, and chronological daily **simple** `returns` in decimal units. Add `rules` with `tickSize`, `quantityStep` and optional `minQuantity` and `minNotional` for planning. Copy these fields from each market series and provide your holdings. The tools reject extra fields.

### ESM example with deterministic fixtures

```js
import {
  fetchPortfolioMarketReturns, computePortfolioVar, planDeriskHedge,
  GuardedExecutor
} from "multi-exchange-portfolio-var-mcp";

const { series: [btc] } = await fetchPortfolioMarketReturns({
  markets: [{ exchange: "binance", asset: "BTC" }],
  days: 30, fixture: true
});
const { exchange, asset, price, returns, rules } = btc;
const positions = [{ exchange, asset, price, returns, rules, quantity: 0.04 }];
console.log(JSON.stringify(computePortfolioVar({ positions, confidences: [0.95] }), null, 2));
const plan = planDeriskHedge({ positions });
const executor = new GuardedExecutor();
const preview = await executor.submit({ order: plan.orders[0].order });
```

**Fixture output** from the example's risk calculation

```json
[
  {
    "confidence": 0.95,
    "horizonDays": 1,
    "observations": 30,
    "grossUsd": 2400,
    "historicalVarUsd": 153.80594666227339,
    "cvarUsd": 154.77344736688892,
    "parametricVarUsd": 194.61662708292997,
    "cornishFisherVarUsd": 197.0266330235658,
    "components": [
      {
        "index": 0,
        "exchange": "binance",
        "symbol": "BTCUSDT",
        "varUsd": 194.61662708293
      }
    ],
    "diversificationBenefitUsd": 0,
    "riskTier": "moderate"
  }
]
```

The same fixture trims 0.01 BTC, reducing projected one-day Gaussian VaR by $48.65. The library also exports `runStressScenarios`, `orderPreview`, `venues`, `createMcpServer`, `createHttpServer`, input schemas and TypeScript declarations.

## Model and limitations

- Public history covers 2–75 daily returns ending yesterday UTC. HTX hours are aggregated into UTC days. Coinbase uses keyless Exchange products, candles and ticker. Hyperliquid uses midpoints. A missing day fails the request. For longer histories supply aligned arrays directly, up to 5,000 daily returns per asset. Check dates before combining separate fetches.
- A horizon of H days uses overlapping H-day buy-and-hold returns compounded per asset. The sample must have at least H+1 days. Positive VaR indicates a loss. Historical VaR is the nearest-rank loss quantile. CVaR averages the worst (1 − confidence) fraction of losses with fractional weight at the boundary. Short samples can reduce tail estimates to a single observation.
- Gaussian VaR uses zero drift and sample covariance of horizon dollar losses. Euler contributions use each signed loss series' covariance with total loss, scaled by the normal quantile and divided by portfolio volatility. They sum to Gaussian VaR. Diversification benefit subtracts Gaussian VaR from summed standalone VaRs. The [Cornish–Fisher adjustment](https://rdrr.io/cran/PerformanceAnalytics/src/R/VaR.R) uses empirical loss skewness and excess kurtosis. Extreme moments can make this approximation unreliable.
- Risk tier uses the larger of historical and Gaussian VaR divided by gross absolute exposure. Low is below 5%, moderate is 5% to below 10%, high is at least 10%. Scenario percentages also use gross exposure. Built-ins shock BTC by −15%, apply a common −2 standard deviation move to every asset (correlation +1, floored at −100%), shock non-BTC assets by −30%, and mark perpetuals down 5% for basis stress. Custom shocks leave omitted assets unchanged.
- The planner ranks positive component risks, or scales the minimum-variance hedge by `fraction` using negative portfolio-to-hedge covariance divided by unit hedge variance. It rounds quantities down, sell limits up and buy limits down. It recomputes VaR after assumed fills and rejects plans that fail to reduce it. The model omits fees, slippage, liquidation, funding accrual and stablecoin depegs. It cannot verify positions or guarantee fills or future loss bounds.

## Guarded execution

**Trading can lose money.** Neither planning nor a dry run sends a private request. Preview parameters are the arguments passed to SDK methods before signing, SDK-generated attribution and client IDs. The HTX account field is a placeholder until execution.

1. Configure the relevant environment variables in the server process only. Use restricted trading permissions and disable withdrawals. Never send credentials in MCP calls.
2. Start the server explicitly with `npx -y multi-exchange-portfolio-var-mcp@0.1.0 --live` (or construct `new GuardedExecutor({ live: true })` for ESM).
3. Review the specific order and account. Both submission and cancellation default to dry runs. Executing either also requires `"confirmLive": true` on that call. Repeating a submission can create another order. The executor checks size and price rules, but accepts direct limit orders and does not verify that a trade reduces your actual holdings.

Hard limits are **$1,000 per order, $5,000 per executor session, $10,000 per UTC day and 10 open orders**. The library's `caps` option can lower these. HTTP requests share an executor. Live submissions reserve the greater of current and limit notional rounded up to cents. Actual fill values can change. Cancellations never refund cumulative capacity.

The SQLite journal at `~/.portfolio-var/orders.sqlite` stores a credential fingerprint, venue, pair, reservation, status and IDs. Keep this directory private and use the same persistent journal across restarts. Limits cover this journal only. Only a recorded open order with matching credentials can be canceled live. Orders reported immediately filled release their open slot. Pending submissions, later fills without reconciliation and asynchronous cancellation acknowledgements continue to occupy slots. If a call is interrupted or capacity remains reserved, stop trading and reconcile the journal against exchange records before retrying. There is no automated fill reconciliation in v0.1.0.

## SDKs and credentials

The Siebly SDKs are easy to use because they provide typed request parameters, handle exchange-specific signing and attach broker attribution. This server uses their REST clients directly. Public operations need no keys. The Coinbase trading client uses Advanced Trade credentials with the private key in PEM format.

| Venue | Market | npm | GitHub | Live environment |
| --- | --- | --- | --- | --- |
| `gateio` | spot BTC_USDT | [gateio-api](https://www.npmjs.com/package/gateio-api) | [gateio-api](https://github.com/sieblyio/gateio-api) | `GATEIO_API_KEY`, `GATEIO_API_SECRET` |
| `kucoin` | spot BTC-USDT | [kucoin-api](https://www.npmjs.com/package/kucoin-api) | [kucoin-api](https://github.com/sieblyio/kucoin-api) | `KUCOIN_API_KEY`, `KUCOIN_API_SECRET`, `KUCOIN_API_PASSPHRASE` |
| `coinbase` | spot BTC-USD | [coinbase-api](https://www.npmjs.com/package/coinbase-api) | [coinbase-api](https://github.com/sieblyio/coinbase-api) | `COINBASE_API_KEY`, `COINBASE_API_SECRET` |
| `hyperliquid` | perpetual BTC | [@siebly/hyperliquid-api](https://www.npmjs.com/package/@siebly/hyperliquid-api) | [hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) | `HYPERLIQUID_PRIVATE_KEY` |
| `kraken` | spot XBTUSD | [@siebly/kraken-api](https://www.npmjs.com/package/@siebly/kraken-api) | [kraken-api](https://github.com/sieblyio/kraken-api) | `KRAKEN_API_KEY`, `KRAKEN_API_SECRET` |
| `htx` | spot btcusdt | [@siebly/htx-api](https://www.npmjs.com/package/@siebly/htx-api) | [htx-api](https://github.com/sieblyio/htx-api) | `HTX_API_KEY`, `HTX_API_SECRET`, `HTX_ACCOUNT_ID` |
| `binance` | spot BTCUSDT | [binance](https://www.npmjs.com/package/binance) | [binance](https://github.com/sieblyio/binance) | `BINANCE_API_KEY`, `BINANCE_API_SECRET` |
| `bybit` | spot BTCUSDT | [bybit-api](https://www.npmjs.com/package/bybit-api) | [bybit-api](https://github.com/sieblyio/bybit-api) | `BYBIT_API_KEY`, `BYBIT_API_SECRET` |
| `okx` | spot BTC-USDT | [okx-api](https://www.npmjs.com/package/okx-api) | [okx-api](https://github.com/sieblyio/okx-api) | `OKX_API_KEY`, `OKX_API_SECRET`, `OKX_API_PASSPHRASE` |
| `bitget` | spot BTCUSDT | [bitget-api](https://www.npmjs.com/package/bitget-api) | [bitget-api](https://github.com/sieblyio/bitget-api) | `BITGET_API_KEY`, `BITGET_API_SECRET`, `BITGET_API_PASSPHRASE` |

## Development

```sh
npm ci
npm run typecheck
npm run build
npm run lint
npm test
npm run verify:package
```

Offline tests intercept SDK traffic and launch both MCP transports locally. Package verification installs a tarball in a temporary directory. The opt-in command `RUN_LIVE_TESTS=1 npm run test:live` contacts public market APIs on all ten venues via the library and both transports. It never submits orders. Without the flag it exits non-zero.

[MIT license](LICENSE)
