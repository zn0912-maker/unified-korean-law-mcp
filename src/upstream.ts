import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { Tool, CallToolResult } from '@modelcontextprotocol/server';

export type UpstreamId = 'official' | 'community';
export interface UpstreamSettings {
  url: string;
  oc?: string;
  timeoutMs: number;
}

export async function withUpstream<T>(
  settings: UpstreamSettings,
  operation: 'tools/list' | 'tools/call',
  action: (client: Client) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), settings.timeoutMs);
  const headers: Record<string, string> = {};
  if (settings.oc) {
    const url = new URL(settings.url);
    if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
      clearTimeout(timer);
      throw new Error('OC 전송에는 HTTPS가 필요합니다.');
    }
    headers.apikey = settings.oc;
  }
  const client = new Client({ name: 'unified-korean-law-mcp', version: '0.1.0' });
  let phase = 'initialize';
  let postStatus: number | undefined;
  try {
    const transport = new StreamableHTTPClientTransport(new URL(settings.url), {
      requestInit: { headers },
      fetch: async (input, init) => {
        const response = await fetch(input, {
          ...init,
          redirect: 'error',
          signal: init?.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal,
        });
        if (init?.method === 'POST') postStatus = response.status;
        return response;
      },
    });
    await client.connect(transport);
    phase = operation;
    postStatus = undefined;
    return await action(client);
  } catch {
    const stage = postStatus === undefined ? phase : `${phase}, POST HTTP ${postStatus}`;
    if (controller.signal.aborted) throw new Error(`Upstream timed out after ${settings.timeoutMs}ms (${stage})`);
    // SDK errors can contain remote response bodies, including credentials.
    throw new Error(`업스트림 요청에 실패했습니다. (${stage})`);
  } finally {
    clearTimeout(timer);
    // Close even on connection errors. The timeout-aborted transport will not be reused.
    try { await client.close(); } catch { /* best effort cleanup */ }
  }
}

export async function listUpstreamTools(settings: UpstreamSettings): Promise<Tool[]> {
  return withUpstream(settings, 'tools/list', async client => {
    const result = await client.listTools();
    return result.tools;
  });
}

export async function invokeUpstream(settings: UpstreamSettings, name: string, args: Record<string, unknown>): Promise<CallToolResult> {
  return withUpstream(settings, 'tools/call', client => client.callTool({ name, arguments: args }));
}
