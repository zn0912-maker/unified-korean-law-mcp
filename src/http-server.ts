import { createServer, type Server as HttpServer } from 'node:http';
import { createMcpExpressApp } from '@modelcontextprotocol/express';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { createGatewayMcpServer } from './mcp-server.js';
import { GatewayRouter } from './router.js';

export async function startHttpServer(router: GatewayRouter): Promise<HttpServer> {
  const { config } = router;
  const app = createMcpExpressApp({ host: config.host, allowedHosts: config.allowedHosts, allowedOrigins: config.allowedOrigins ?? config.allowedHosts });
  app.disable('x-powered-by');

  const handler = createMcpHandler(ctx => createGatewayMcpServer(router, ctx), {
    responseMode: 'json',
  });
  const nodeHandler = toNodeHandler(handler);

  app.get('/', (_req, res) => res.json({
    name: 'unified-korean-law-mcp',
    version: '0.1.0',
    endpoint: '/mcp',
    upstreams: ['official OPEN LAW MCP', 'Korean Law MCP'],
    auth: 'Optional personal OC via apikey header; ?oc= only if ALLOW_OC_QUERY=true',
  }));
  app.get('/health', (_req, res) => res.json({ ok: true, service: 'unified-korean-law-mcp' }));
  app.all('/mcp', (req, res) => void nodeHandler(req, res, req.body));

  const server = createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.host, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  const shutdown = () => {
    server.close();
    void handler.close();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  return server;
}
