import assert from 'node:assert/strict';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { loadConfig } from '../dist/config.js';
import { startHttpServer } from '../dist/http-server.js';
import { GatewayRouter } from '../dist/router.js';

// 두 공개 서버를 개인 키 없이 게이트웨이 HTTP 경로로 검증한다.
const config = { ...loadConfig(), host: '127.0.0.1', port: 0,
  allowedHosts: ['127.0.0.1'], allowPublicCommunity: true };
const server = await startHttpServer(new GatewayRouter(config));
const client = new Client({ name: 'gateway-live-test', version: '1' });
try {
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${server.address().port}/mcp`)));
  const { tools } = await client.listTools();
  const statusResult = await client.callTool({ name: 'gateway_status', arguments: {} });
  const status = JSON.parse(statusResult.content[0].text);
  assert.ok(status.official.available && status.koreanLaw.available);
  assert.equal(status.official.tools + status.koreanLaw.tools + 1, tools.length);
  console.log(`도구 목록: 공식 ${status.official.tools}개, 커뮤니티 ${status.koreanLaw.tools}개`);
  for (const [name, source] of [['search_law_name', 'official'], ['search_law', 'community']]) {
    assert.ok(tools.some(tool => tool.name === name), name);
    const result = await client.callTool({ name, arguments: { query: '관세법', display: 1 } });
    assert.ok(!result.isError, name);
    assert.equal(result._meta?.['io.github.zn0912-maker/unified-korean-law-mcp']?.source, source);
    assert.match(result.content[0].text, /관세법/);
    assert.match(result.content[0].text, /MST/i);
    console.log(`${source}: ${name} 목록 및 관세법 검색 결과 확인`);
  }
} finally {
  await client.close();
  await new Promise(resolve => server.close(resolve));
}
