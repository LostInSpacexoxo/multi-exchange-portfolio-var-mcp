#!/usr/bin/env node
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createMcpServer, createHttpServer, version } from "./server.js";

const notice =
  "Hyperliquid: the SDK attempts SIEBLY referral and applies a 0.1% builder fee when approved. A main wallet may trigger automatic approval.";
const help = `multi-exchange-portfolio-var-mcp [--http --port <n>] [--live]
  Default transport is MCP stdio. HTTP listens on http://127.0.0.1:3000/mcp.
  --live enables confirmed trading with environment credentials.
  --version  Print version
  --help     Show this message
${notice}`;
async function main() {
  const { values } = parseArgs({
    options: {
      version: { type: "boolean" },
      help: { type: "boolean" },
      http: { type: "boolean" },
      port: { type: "string" },
      live: { type: "boolean" },
    },
  });
  if (values.version) return console.log(version);
  if (values.help) return console.log(help);
  const port = Number(values.port ?? 3000);
  if (
    values.port !== undefined &&
    (!values.http || !/^\d+$/.test(values.port) || port > 65535)
  )
    throw Error();
  const options = { live: values.live };
  if (values.live)
    console.error("LIVE orders enabled with confirmLive. " + notice);
  if (values.http) {
    const http = createHttpServer(options);
    http.on("error", () => {
      console.error("Cannot listen on HTTP port");
      process.exitCode = 1;
    });
    http.listen(port, "127.0.0.1", () => {
      const address = http.address();
      if (address && typeof address !== "string")
        console.error(
          "MCP listening at http://127.0.0.1:" + address.port + "/mcp",
        );
    });
    const stop = () => http.close();
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  } else {
    const server = createMcpServer(options);
    await server.connect(new StdioServerTransport());
    const stop = () => void server.close();
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
  }
}
main().catch(() => {
  console.error("Cannot start MCP server. See --help.");
  process.exitCode = 1;
});
