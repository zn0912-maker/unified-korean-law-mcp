import assert from 'node:assert/strict';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { loadConfig } from '../dist/config.js';
import { startHttpServer } from '../dist/http-server.js';
import { GatewayRouter } from '../dist/router.js';

const metadataKey = 'io.github.zn0912-maker/unified-korean-law-mcp';
const deployedUrl = 'https://unified-korean-law-mcp.onrender.com/mcp';
const trafficLaw = { law_name: '도로교통법', no: 27 };
const trafficCases = { query: '교통사고처리특례법위반', display: 1 };

async function verify(url, local) {
  const client = new Client({ name: 'gateway-live-test', version: '1' });
  let stage = 'initialize';
  let httpStatus;
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(url), {
      fetch: async (input, init) => {
        const response = await fetch(input, {
          ...init, redirect: 'error',
          signal: AbortSignal.any([AbortSignal.timeout(55000), ...(init?.signal ? [init.signal] : [])]),
        });
        httpStatus = response.status;
        return response;
      },
    }));
    console.log(`[${url}] MCP initialize OK`);
    stage = 'tools/list';
    const { tools } = await client.listTools();
    console.log(`[${url}] 도구 ${tools.length}개: ${tools.map(tool => tool.name).join(', ')}`);

    async function call(name, args, source) {
      stage = name;
      assert.ok(tools.some(tool => tool.name === name), `tools/list에 ${name} 없음`);
      const result = await client.callTool({ name, arguments: args });
      assert.ok(!result.isError, result.content[0]?.text ?? name);
      if (source) {
        const origin = result._meta?.[metadataKey];
        assert.equal(origin?.source, source);
        assert.equal(origin.originalTool, name);
      }
      const payload = result.content[0]?.text;
      assert.ok(payload?.trim(), name);
      console.log(JSON.stringify({ name, request: args, response: payload, source }));
      return payload;
    }

    const status = JSON.parse(await call('gateway_status', {}));
    assert.ok(status.official.available, JSON.stringify(status.errors));
    assert.equal(tools.length, status.official.tools + status.koreanLaw.tools + 1);
    if (local || status.koreanLaw.enabled) {
      assert.ok(status.koreanLaw.available, JSON.stringify(status.errors));
      assert.equal(tools.length, 35);
    }
    const checks = [
      async () => {
        const article = JSON.parse(await call('get_article', trafficLaw, 'official'));
        assert.equal(article.법령명, '도로교통법');
        assert.equal(article.조문, '제27조');
        assert.ok(article.항.some(item => item.내용.includes('일시정지')));
        assert.equal(new URL(article.출처).hostname, 'www.law.go.kr');
      },
      async () => {
        const precedents = JSON.parse(await call('search_precedent', trafficCases, 'official'));
        const first = precedents.결과[0];
        assert.match(first.사건번호, /^\d{2,4}[가-힣]+\d+$/);
        assert.match(first.선고일자, /^\d{8}$/);
        assert.ok(first.prec_id && first.데이터출처);
      },
    ];
    if (local) {
      checks.push(async () => {
        const historical = await call('legal_analysis', {
          mode: 'applicable_law', lawName: '도로교통법', jo: '제27조', date: '2022-07-11',
        }, 'community');
        assert.match(historical, /MST 236207/);
        assert.match(historical, /현행과 비교/);
      });
    }
    const errors = [];
    for (const check of checks) {
      try {
        await check();
      } catch (error) {
        console.error(`[${url}] ${stage}: ${error.message}`);
        errors.push(new Error(stage, { cause: error }));
      }
    }
    if (errors.length) {
      stage = errors.map(error => error.message).join(', ');
      throw new AggregateError(errors, '조회 검증 실패');
    }
  } catch (error) {
    const layer = stage === 'initialize'
      ? 'MCP 연결 단계 실패 (네트워크·프록시·호스트 기동 가능성, Render 절전 여부 미확인)'
      : 'MCP 연결 후 검증 실패';
    throw new Error(`[${url}] ${layer}: ${stage}${httpStatus ? ` (마지막 HTTP ${httpStatus})` : ''}`, { cause: error });
  } finally {
    await client.close();
  }
}

async function verifyLocal() {
  const config = { ...loadConfig(), host: '127.0.0.1', port: 0,
    allowedHosts: ['127.0.0.1'], allowPublicCommunity: true };
  const server = await startHttpServer(new GatewayRouter(config));
  try {
    await verify(`http://127.0.0.1:${server.address().port}/mcp`, true);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

const runs = [];
if (!process.argv.includes('--deployed-only')) runs.push(verifyLocal());
if (!process.argv.includes('--upstream-only')) runs.push(verify(deployedUrl, false));
for (const result of await Promise.allSettled(runs)) {
  if (result.status === 'rejected') {
    console.error(result.reason);
    process.exitCode = 1;
  }
}
