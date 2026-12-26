import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createServer } from "node:http";
import { z } from "zod";
import { venues, InputError } from "./schema.js";
import { fetchPortfolioMarketReturns, marketInput } from "./market.js";
import {
  computePortfolioVar,
  riskInput,
  runStressScenarios,
  stressInput,
} from "./risk.js";
import { planDeriskHedge, planInput } from "./planner.js";
import {
  GuardedExecutor,
  submitInput,
  cancelInput,
  type ExecutorOptions,
} from "./executor.js";

export const version = "0.1.0";
const local = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
const write = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: true,
};
async function result(run: () => unknown) {
  try {
    const value = await run();
    return {
      content: [{ type: "text" as const, text: JSON.stringify(value) }],
    };
  } catch (e) {
    return {
      isError: true,
      content: [
        {
          type: "text" as const,
          text:
            e instanceof InputError
              ? e.message
              : "Operation failed. Check inputs and local configuration.",
        },
      ],
    };
  }
}

export function createMcpServer(
  options: ExecutorOptions = {},
  executor = new GuardedExecutor(options),
) {
  const server = new McpServer({
    name: "multi-exchange-portfolio-var-mcp",
    version,
  });
  server.registerTool(
    "list_supported_exchanges",
    {
      description:
        "List candle and ticker markets, symbol examples and names of environment variables required for live orders.",
      inputSchema: z.strictObject({}),
      annotations: local,
    },
    () => result(() => venues),
  );
  server.registerTool(
    "fetch_portfolio_market_returns",
    {
      description:
        "Fetch closed UTC daily candles, current prices, trading rules and aligned simple (returns) and log returns. Set fixture for deterministic offline data.",
      inputSchema: marketInput,
      annotations: { ...local, openWorldHint: true },
    },
    (args) => result(() => fetchPortfolioMarketReturns(args)),
  );
  server.registerTool(
    "compute_portfolio_var",
    {
      description:
        "Compute historical VaR, Expected Shortfall, Gaussian and Cornish-Fisher VaR in USD, component VaR, diversification and tiers. Supply aligned daily simple returns and signed base quantities.",
      inputSchema: riskInput,
      annotations: local,
    },
    (args) => result(() => computePortfolioVar(args)),
  );
  server.registerTool(
    "run_stress_scenarios",
    {
      description:
        "Compare USD losses to a risk budget for BTC crash, perfect correlation, altcoin and basis shocks plus custom decimal shocks by base asset.",
      inputSchema: stressInput,
      annotations: local,
    },
    (args) => result(() => runStressScenarios(args)),
  );
  server.registerTool(
    "plan_derisk_hedge",
    {
      description:
        "Preview rounded limit orders and one-day Gaussian VaR reduction. Trim leading contributors or size a new perpetual hedge. Supply rules from market data.",
      inputSchema: planInput,
      annotations: local,
    },
    (args) => result(() => planDeriskHedge(args)),
  );
  server.registerTool(
    "submit_guarded_derisk_order",
    {
      description:
        "Preview one limit order by default. Live trading requires --live, confirmLive and environment credentials. A repeated live call may submit another order.",
      inputSchema: submitInput,
      annotations: write,
    },
    (args) => result(() => executor.submit(args)),
  );
  server.registerTool(
    "cancel_owned_derisk_order",
    {
      description:
        "Preview cancellation by owned journal UUID. Live cancellation requires --live, confirmLive and matching environment credentials.",
      inputSchema: cancelInput,
      annotations: { ...write, idempotentHint: true },
    },
    (args) => result(() => executor.cancel(args)),
  );
  return server;
}

export function createHttpServer(options: ExecutorOptions = {}) {
  // Each stateless MCP request gets a transport. The executor and session limits span all requests.
  const executor = new GuardedExecutor(options);
  return createServer(async (req, res) => {
    const hosts = ["127.0.0.1", "localhost"].map(
      (h) => h + ":" + req.socket.localPort,
    );
    if (
      !hosts.includes(req.headers.host ?? "") ||
      (req.headers.origin !== undefined &&
        !hosts.some((h) => req.headers.origin === "http://" + h))
    ) {
      res.writeHead(403).end();
      return;
    }
    if (req.url !== "/mcp") {
      res.writeHead(404).end();
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(405, { Allow: "POST" }).end();
      return;
    }
    const server = createMcpServer(options, executor);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.once("close", () => void server.close());
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
}
