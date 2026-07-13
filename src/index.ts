#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createLevelMcpServer } from "./server.js";

async function main(): Promise<void> {
  const { server } = await createLevelMcpServer();
  await server.connect(new StdioServerTransport());
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error);
  process.stderr.write(`level-mcp failed to start: ${message}\n`);
  process.exitCode = 1;
});
