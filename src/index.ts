#!/usr/bin/env node
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { loadConfig } from './config.js';
import { createGatewayMcpServer } from './mcp-server.js';
import { startHttpServer } from './http-server.js';
import { GatewayRouter } from './router.js';

async function main(): Promise<void> {
  const router = new GatewayRouter(loadConfig());
  const stdio = process.argv.includes('--stdio') || process.env.MCP_TRANSPORT === 'stdio';
  if (stdio) {
    const handle = serveStdio(ctx => createGatewayMcpServer(router, ctx));
    process.once('SIGTERM', () => void handle.close());
    process.once('SIGINT', () => void handle.close());
    console.error('unified-korean-law-mcp: stdio ready');
    return;
  }
  await startHttpServer(router);
  console.error(`unified-korean-law-mcp: HTTP ready on ${router.config.host}:${router.config.port}`);
}

main().catch(error => {
  console.error(`Startup error: ${error instanceof Error ? error.message : 'unknown error'}`);
  process.exitCode = 1;
});
