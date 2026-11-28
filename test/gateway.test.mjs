import { createServer, get } from 'node:http';
import { listUpstreamTools } from '../dist/upstream.js';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createMcpExpressApp } from '@modelcontextprotocol/express';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';
import * as z from 'zod/v4';
import { extractOc, redactSecrets } from '../dist/auth.js';
import { credentialPartition, TtlCache } from '../dist/cache.js';
import { mergeCatalogs, GatewayRouter } from '../dist/router.js';
import { startHttpServer } from '../dist/http-server.js';

const baseConfig = {
  officialUrl: '', communityUrl: '', host: '127.0.0.1', port: 0,
  allowedHosts: ['127.0.0.1', 'localhost'], timeoutMs: 4000,
  toolCacheTtlMs: 20000, allowOcQuery: true, allowPublicCommunity: false,
  defaultOc: undefined,
  requestsPerMinute: 600,
  publicCallsPerMinute: 6, publicCallsPerDay: 100, maxConcurrentRequests: 16,
};

test('OC extraction prioritizes headers, supports optional query, ignores Bearer', () => {
  const req = new Request('http://localhost/mcp?oc=query-secret', {
    headers: { 'apikey': 'header-secret', 'law-oc': 'backup', authorization: 'Bearer gateway-token' },
  });
  assert.equal(extractOc(req, { allowOcQuery: true }), 'header-secret');
  assert.equal(extractOc(new Request('http://localhost/mcp?oc=via-url'), { allowOcQuery: true }), 'via-url');
  assert.equal(extractOc(new Request('http://localhost/mcp?oc=via-url'), { allowOcQuery: false }), undefined);
  assert.equal(extractOc(new Request('http://localhost/mcp', { headers: { authorization: 'Bearer gateway-token' } }), { allowOcQuery: true }), undefined);
  assert.equal(extractOc(undefined, { allowOcQuery: true }, true, 'stdio-key'), 'stdio-key');
  assert.equal(extractOc(undefined, { allowOcQuery: true }), undefined);
  assert.ok(!redactSecrets('https://example/mcp?oc=leaky apikey: leaky', 'leaky').includes('leaky'));
});

test('cache coalesces loads, evicts least recently used, and partitions credentials', async () => {
  const cache = new TtlCache(10000, 2);
  let calls = 0;
  await Promise.all(Array.from({ length: 3 }, () => cache.getOrLoad('a', async () => { calls++; return 1; })));
  assert.equal(calls, 1);
  await cache.getOrLoad('b', async () => 2);
  assert.equal(cache.get('a'), 1);
  await cache.getOrLoad('c', async () => 3);
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('a'), 1);
  const token = 'my-plain-key';
  assert.equal(credentialPartition(token), credentialPartition(token));
  assert.notEqual(credentialPartition(token), credentialPartition('other-key'));
  assert.ok(!credentialPartition(token).includes(token));
});

test('colliding upstream names are prefixed and original official name is retained', () => {
  const t = name => ({ name, inputSchema: { type: 'object', properties: {} } });
  const catalog = mergeCatalogs([t('search_law')], [t('search_law'), t('legal_research')], true);
  assert.deepEqual(catalog.tools.map(tool => tool.name), ['search_law', 'klaw_search_law', 'legal_research']);
  assert.equal(catalog.routes.get('klaw_search_law').originalName, 'search_law');
  assert.equal(catalog.routes.get('search_law').source, 'official');
});

async function launchMock(label) {
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: `mock-${label}`, version: '1.0.0' });
    server.registerTool('search_law', {
      description: `Mock ${label} search`,
      inputSchema: z.object({ query: z.string() }),
    }, async ({ query }) => ({ content: [{ type: 'text', text: `${label}:${query}` }] }));
    if (label === 'community') {
      server.registerTool('legal_research', {
        description: 'Mock research', inputSchema: z.object({ query: z.string() }),
      }, async ({ query }) => ({ content: [{ type: 'text', text: `research:${query}` }] }));
    }
    return server;
  }, { responseMode: 'json' });
  const app = createMcpExpressApp({ host: '127.0.0.1' });
  const seenKeys = [];
  app.use((req, _res, next) => {
    seenKeys.push(req.headers.apikey);
    next();
  });
  const node = toNodeHandler(handler);
  app.all('/mcp', (req, res) => void node(req, res, req.body));
  const server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  return {
    seenKeys,
    url: `http://127.0.0.1:${server.address().port}/mcp`,
    async close() { await handler.close(); await new Promise(resolve => server.close(resolve)); },
  };
}

let official;
let community;
let gateway;
let router;

before(async () => {
  official = await launchMock('official');
  community = await launchMock('community');
  router = new GatewayRouter({ ...baseConfig, officialUrl: official.url, communityUrl: community.url });
  gateway = await startHttpServer(router);
});

after(async () => {
  if (gateway) await new Promise(resolve => gateway.close(resolve));
  if (official) await official.close();
  if (community) await community.close();
});

async function gatewayClient(oc) {
  const client = new Client({ name: 'gateway-unit-test', version: '1.0' });
  const options = oc ? { requestInit: { headers: { apikey: oc } } } : undefined;
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${gateway.address().port}/mcp`), options);
  await client.connect(transport);
  return client;
}

test('HTTP /health returns a safe response', async () => {
  const url = `http://127.0.0.1:${gateway.address().port}/health`;
  const result = await fetch(url);
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { ok: true, service: 'unified-korean-law-mcp' });
});

test('anonymous clients see official tools and provenance, not community tools', async () => {
  const client = await gatewayClient();
  try {
    const listed = await client.listTools();
    assert.ok(listed.tools.some(tool => tool.name === 'search_law'));
    assert.ok(!listed.tools.some(tool => tool.name === 'klaw_search_law'));
    const result = await client.callTool({ name: 'search_law', arguments: { query: '교통사고' } });
    const content = result.content.map(x => x.text ?? '').join('\n');
    assert.match(content, /official:교통사고/);
    assert.match(content, /실제 호출 출처: 법제처 공식 OPEN LAW MCP/);
    assert.match(content, /자동 폴백: 수행하지 않음/);
  } finally { await client.close(); }
});

test('per-client OC unlocks community tools without changing official routing', async () => {
  const client = await gatewayClient('test-secret');
  try {
    const listed = await client.listTools();
    assert.ok(listed.tools.some(tool => tool.name === 'klaw_search_law'));
    assert.ok(listed.tools.some(tool => tool.name === 'legal_research'));
    const result = await client.callTool({ name: 'klaw_search_law', arguments: { query: '판례' } });
    const content = result.content.map(x => x.text ?? '').join('\n');
    assert.match(content, /community:판례/);
    assert.match(content, /실제 호출 출처: Korean Law MCP/);
    assert.ok(!content.includes('test-secret'));
    const status = await client.callTool({ name: 'gateway_status', arguments: {} });
    assert.match(status.content[0].text, /"ocProvided": true/);
    assert.ok(community.seenKeys.length > 0);
    assert.ok(community.seenKeys.every(key => key === 'test-secret'));
    assert.ok(official.seenKeys.every(key => key === undefined));
  } finally { await client.close(); }
});

test('unknown tools fail explicitly without silent unrelated fallback', async () => {
  const catalog = await router.discover();
  const result = await router.call(catalog, 'klaw_search_law', {}, undefined);
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /apikey/);
});

test('configured host and origin are enforced on HTTP requests', async () => {
  const url = `http://127.0.0.1:${gateway.address().port}/health`;
  for (const [headers, expected] of [
    [{ Origin: 'http://localhost' }, 200],
    [{ Origin: 'https://unlisted.example' }, 403],
    [{ Host: 'unlisted.example' }, 403],
  ]) {
    const status = await new Promise((resolve, reject) => {
      get(url, { headers }, res => { res.resume(); resolve(res.statusCode); }).on('error', reject);
    });
    assert.equal(status, expected);
  }
});

test('upstream deadline cancels an unresponsive connection', { timeout: 4000 }, async () => {
  const stalled = createServer((_req, _res) => {});
  await new Promise(resolve => stalled.listen(0, '127.0.0.1', resolve));
  try {
    const settings = { url: `http://127.0.0.1:${stalled.address().port}/mcp`, timeoutMs: 150 };
    await assert.rejects(listUpstreamTools(settings), /timed out after 150ms/);
  } finally {
    stalled.closeAllConnections();
    await new Promise(resolve => stalled.close(resolve));
  }
});

test('MCP quota returns 429 with retry interval and leaves health available', async () => {
  const limited = await startHttpServer(new GatewayRouter({ ...router.config, requestsPerMinute: 1 }));
  const base = `http://127.0.0.1:${limited.address().port}`;
  try {
    const options = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' };
    assert.notEqual((await fetch(base + '/mcp', options)).status, 429);
    const blocked = await fetch(base + '/mcp', options);
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
    assert.equal((await fetch(base + '/health')).status, 200);
  } finally {
    await new Promise(resolve => limited.close(resolve));
  }
});

test('malformed JSON returns a fixed error without request data', async () => {
  const response = await fetch(`http://127.0.0.1:${gateway.address().port}/mcp`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: 'sample-private-value',
  });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.error.code, -32700);
  assert.ok(!JSON.stringify(body).includes('sample-private-value'));
});

test('remote HTTP error bodies stay out of discovery diagnostics', async () => {
  const remote = createServer((_req, res) => {
    res.writeHead(503);
    res.end('sample-private-value');
  });
  await new Promise(resolve => remote.listen(0, '127.0.0.1', resolve));
  try {
    const localRouter = new GatewayRouter({ ...router.config,
      officialUrl: `http://127.0.0.1:${remote.address().port}/mcp` });
    const catalog = await localRouter.discover();
    assert.match(catalog.errors.official, /업스트림 요청에 실패/);
    assert.ok(!catalog.errors.official.includes('sample-private-value'));
  } finally {
    await new Promise(resolve => remote.close(resolve));
  }
});

test('public quota ages attempts, honors daily cap and shared pause', async () => {
  const { PublicCommunityQuota } = await import('../dist/public-quota.js');
  const quota = new PublicCommunityQuota(1, 2);
  assert.equal(quota.take(0), 0);
  assert.equal(quota.take(59999), 1);
  assert.equal(quota.take(60000), 0);
  assert.equal(quota.take(120000), 86280);
  quota.defer(5, 86400000);
  assert.equal(quota.take(86400000), 5);
  assert.equal(quota.take(86405000), 0);
});

test('anonymous tool quota leaves discovery, official and personal OC calls usable', async () => {
  const local = new GatewayRouter({ ...router.config, allowPublicCommunity: true, publicCallsPerMinute: 1 });
  const catalog = await local.discover();
  const args = { query: '관세법' };
  assert.ok(!(await local.call(catalog, 'klaw_search_law', args)).isError);
  assert.match((await local.call(catalog, 'klaw_search_law', args)).content[0].text, /공용 호출 한도/);
  assert.ok((await local.discover()).sourceCounts.community > 0);
  assert.ok(!(await local.call(catalog, 'search_law', args)).isError);
  const own = await local.discover('personal-test');
  assert.ok(!(await local.call(own, 'klaw_search_law', args, 'personal-test')).isError);
});

test('upstream 429 carries only the retry interval', async () => {
  const remote = createServer((_req, res) => {
    res.writeHead(429, { 'Retry-After': '7' });
    res.end('private diagnostic');
  });
  await new Promise(resolve => remote.listen(0, '127.0.0.1', resolve));
  try {
    await assert.rejects(listUpstreamTools({ url: `http://127.0.0.1:${remote.address().port}/mcp`, timeoutMs: 2000 }),
      error => error.seconds === 7 && !error.message.includes('private diagnostic'));
  } finally {
    await new Promise(resolve => remote.close(resolve));
  }
});

test('one in-flight MCP request holds its slot until completion', { timeout: 8000 }, async () => {
  let entered;
  const waiting = new Promise(resolve => { entered = resolve; });
  const stalled = createServer((_req, _res) => entered());
  await new Promise(resolve => stalled.listen(0, '127.0.0.1', resolve));
  const single = await startHttpServer(new GatewayRouter({ ...router.config,
    officialUrl: `http://127.0.0.1:${stalled.address().port}/mcp`, maxConcurrentRequests: 1 }));
  const url = new URL(`http://127.0.0.1:${single.address().port}/mcp`);
  const client = new Client({ name: 'concurrency-test', version: '1' });
  const connecting = client.connect(new StreamableHTTPClientTransport(url));
  try {
    await waiting;
    const blocked = await fetch(url, { method: 'POST' });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.headers.get('retry-after'), '1');
    stalled.closeAllConnections();
    await connecting;
    assert.notEqual((await fetch(url, { method: 'POST' })).status, 429);
  } finally {
    await client.close();
    stalled.closeAllConnections();
    await Promise.all([stalled, single].map(server => new Promise(resolve => server.close(resolve))));
  }
});
