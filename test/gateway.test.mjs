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
  const node = toNodeHandler(handler);
  app.all('/mcp', (req, res) => void node(req, res, req.body));
  const server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  return {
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
  } finally { await client.close(); }
});

test('unknown tools fail explicitly without silent unrelated fallback', async () => {
  const catalog = await router.discover();
  const result = await router.call(catalog, 'klaw_search_law', {}, undefined);
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /apikey/);
});
