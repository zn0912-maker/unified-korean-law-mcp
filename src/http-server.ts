import { createServer, type Server as HttpServer } from 'node:http';
import type { ErrorRequestHandler } from 'express';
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
  let windowEnds = 0;
  let requestCount = 0;
  let activeRequests = 0;
  app.all('/mcp', async (req, res) => {
    const now = Date.now();
    if (now >= windowEnds) {
      windowEnds = now + 60000;
      requestCount = 0;
    }
    if (requestCount >= config.requestsPerMinute) {
      res.set('Retry-After', String(Math.ceil((windowEnds - now) / 1000)));
      res.status(429).json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: '요청 한도를 초과했습니다.' } });
      return;
    }
    requestCount++;
    if (activeRequests >= config.maxConcurrentRequests) {
      res.set('Retry-After', '1').status(429).json({ jsonrpc: '2.0', id: null,
        error: { code: -32000, message: '처리 중인 요청이 많습니다. 잠시 후 다시 시도하세요.' } });
      return;
    }
    activeRequests++;
    try {
      await nodeHandler(req, res, req.body);
    } finally {
      activeRequests--;
    }
  });

  const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const status = error?.status;
    const code = Number.isInteger(status) && status >= 400 && status < 500 ? status : 500;
    res.status(code).json({ jsonrpc: '2.0', id: null, error: {
      code: error?.type === 'entity.parse.failed' ? -32700 : -32000,
      message: code < 500 ? '요청을 처리할 수 없습니다.' : '서버 내부 오류입니다.',
    } });
  };
  app.use(handleError);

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
