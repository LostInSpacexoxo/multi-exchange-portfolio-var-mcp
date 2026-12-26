import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";

export async function withClient(mode, run) {
  const client = new Client({ name: "portfolio-check", version: "1" });
  const args = ["dist/cli.js"];
  let child, exit, transport, url;
  try {
    if (mode === "http") {
      child = spawn(process.execPath, [...args, "--http", "--port", "0"], {
        stdio: ["ignore", "pipe", "pipe"],
        env: { PATH: process.env.PATH },
      });
      exit = once(child, "exit");
      const data = await Promise.race([once(child.stderr, "data"), exit]);
      url = new URL(
        String(data[0]).match(/http:\/\/127\.0\.0\.1:\d+\/mcp/)?.[0],
      );
      transport = new StreamableHTTPClientTransport(url);
    } else {
      transport = new StdioClientTransport({ command: process.execPath, args });
    }
    await client.connect(transport);
    assert.equal(client.getServerVersion()?.version, "0.1.0");
    await run(client, url);
  } finally {
    await client.close();
    if (child) {
      child.kill("SIGTERM");
      assert.deepEqual(await exit, [0, null]);
    } else if (transport) assert.equal(transport.pid, null);
  }
}
export async function call(client, name, args = {}) {
  const response = await client.callTool({ name, arguments: args }, undefined, {
    timeout: 180000,
  });
  assert.ok(!response.isError, response.content[0].text);
  return JSON.parse(response.content[0].text);
}
