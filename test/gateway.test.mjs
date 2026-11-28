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
    if (label === 'official') {
      server.registerTool('search_precedent', { inputSchema: z.object({}) }, async () => ({
        content: [{ type: 'text', text: JSON.stringify({ 총건수: '0', 결과: [] }) }],
      }));
      server.registerTool('get_article', { inputSchema: z.object({}) }, async () => ({ content: [] }));
      server.registerTool('legal_analysis', { inputSchema: z.object({}) }, async () => ({
        isError: true, content: [{ type: 'text', text: 'sample-private-value' }],
      }));
    }
    if (label === 'community') {
      server.registerTool('legal_analysis', { inputSchema: z.object({}) }, async () => ({ content: [] }));
      server.registerTool('legal_research', {
        description: 'Mock research', inputSchema: z.object({ query: z.string() }),
      }, async ({ query }) => ({ content: [{ type: 'text', text: `research:${query}` }] }));
    }
    return server;
  }, { responseMode: 'json' });
  const app = createMcpExpressApp({ host: '127.0.0.1' });
  const seenKeys = [];
  app.use((req, res, next) => {
    seenKeys.push(req.headers.apikey);
    if (label === 'official' && req.body?.params?.arguments?.query === 'public-failure-probe') {
      res.status(502).send('sample-private-value');
      return;
    }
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
    assert.match(catalog.errors.official, /업스트림 요청에 실패.*initialize, POST HTTP 503/);
    assert.ok(!catalog.errors.official.includes('sample-private-value'));
  } finally {
    await new Promise(resolve => remote.close(resolve));
  }
});


test('HTTP prompts/list advertises the traffic prompt and prompts/get returns credential-specific guidance', async () => {
  for (const [oc, expected] of [[undefined, 'legal_analysis (현재 사용 불가)'], ['test-secret', 'klaw_legal_analysis']]) {
    const client = await gatewayClient(oc);
    try {
      const name = 'traffic_accident_investigation';
      assert.ok(client.getServerCapabilities().prompts);
      const { prompts } = await client.listPrompts();
      assert.equal(prompts.filter(prompt => prompt.name === name).length, 1);
      assert.equal(prompts.find(prompt => prompt.name === name).title, '교통사고 공개 판례 조사');
      assert.ok(!(await client.listTools()).tools.some(tool => tool.name === name));
      const { messages } = await client.getPrompt({ name });
      assert.equal(messages.length, 1);
      assert.equal(messages[0].role, 'user');
      assert.equal(messages[0].content.type, 'text');
      assert.ok(messages[0].content.text.includes(expected));
      assert.ok(!messages[0].content.text.includes('test-secret'));
      await assert.rejects(client.getPrompt({ name: 'unknown_prompt' }));
      assert.match(messages[0].content.text, /확인되지 않은 법령·판례·원문 링크를 생성하지 않는다/);
    } finally { await client.close(); }
  }
});

test('results distinguish zero matches, an empty response and an upstream tool failure', async () => {
  const client = await gatewayClient();
  const key = 'io.github.zn0912-maker/unified-korean-law-mcp';
  try {
    const zero = await client.callTool({ name: 'search_precedent' });
    assert.notEqual(zero.isError, true);
    assert.equal(zero._meta[key].status, 'no_results');
    assert.deepEqual(JSON.parse(zero.content[0].text).결과, []);
    for (const [name, status] of [['get_article', 'empty_upstream_response'], ['legal_analysis', 'upstream_tool_error']]) {
      const failure = await client.callTool({ name });
      assert.equal(failure.isError, true);
      assert.equal(failure._meta[key].status, status);
      assert.match(failure.content[0].text, /인용을 생성하지 마세요/);
      assert.ok(!JSON.stringify(failure).includes('sample-private-value'));
    }
  } finally { await client.close(); }
});


test('official precedent HTTP failure identifies tools/call and keeps the remote body private', async () => {
  const client = await gatewayClient();
  try {
    const result = await client.callTool({
      name: 'search_precedent',
      arguments: { query: 'public-failure-probe' },
    });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /tools\/call, POST HTTP 502/);
    assert.ok(!JSON.stringify(result).includes('sample-private-value'));
  } finally { await client.close(); }
});
