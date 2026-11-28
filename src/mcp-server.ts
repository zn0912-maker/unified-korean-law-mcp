import { McpServer, type McpRequestContext, type Tool } from '@modelcontextprotocol/server';
import { extractOc } from './auth.js';
import { GatewayRouter } from './router.js';

const statusTool: Tool = {
  name: 'gateway_status',
  title: 'Unified Korean Law MCP 상태',
  description: '현재 호출자의 사용 가능 업스트림 도구 수와 장애 상태를 확인합니다. 비밀키는 표시하지 않습니다.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
};

export async function createGatewayMcpServer(router: GatewayRouter, ctx: McpRequestContext): Promise<McpServer> {
  const stdio = !ctx.requestInfo;
  const oc = extractOc(ctx.requestInfo, router.config, stdio, router.config.defaultOc);
  const catalog = await router.discover(oc);
  const server = new McpServer({ name: 'unified-korean-law-mcp', version: '0.1.0' });
  server.server.registerCapabilities({ tools: { listChanged: false } });

  server.server.setRequestHandler('tools/list', async () => ({
    tools: [statusTool, ...catalog.tools],
  }));

  server.server.setRequestHandler('tools/call', async request => {
    const { name, arguments: args = {} } = request.params;
    if (name === 'gateway_status') {
      const status = {
        service: 'unified-korean-law-mcp',
        official: { tools: catalog.sourceCounts.official, available: !catalog.errors.official },
        koreanLaw: {
          enabled: catalog.communityEnabled,
          tools: catalog.sourceCounts.community,
          available: catalog.communityEnabled && !catalog.errors.community,
          ocProvided: Boolean(oc),
        },
        errors: catalog.errors,
        note: '독립적인 법적 검증 또는 자동 폴백을 수행하지 않습니다. 원문을 확인해 주세요.',
      };
      return { content: [{ type: 'text', text: JSON.stringify(status, null, 2) }] };
    }
    return router.call(catalog, name, args, oc);
  });

  return server;
}
