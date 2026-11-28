import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { Tool, CallToolResult } from '@modelcontextprotocol/server';

export type UpstreamId = 'official' | 'community';
export class UpstreamRateLimit extends Error {
  constructor(readonly seconds: number) {
    super(`업스트림 요청 한도에 도달했습니다. ${seconds}초 후 다시 시도하세요.`);
  }
}
export interface UpstreamSettings {
  url: string;
  oc?: string;
  timeoutMs: number;
}

export async function withUpstream<T>(
  settings: UpstreamSettings,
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
  let rateLimit: UpstreamRateLimit | undefined;
  try {
    const transport = new StreamableHTTPClientTransport(new URL(settings.url), {
      requestInit: { headers },
      fetch: async (input, init) => {
        const response = await fetch(input, {
          ...init, redirect: 'error',
          signal: init?.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal,
        });
        if (response.status === 429) {
          const raw = response.headers.get('retry-after') ?? '';
          const seconds = /^\d+$/.test(raw) ? Number(raw) : Math.ceil((Date.parse(raw) - Date.now()) / 1000);
          rateLimit = new UpstreamRateLimit(Number.isSafeInteger(seconds) ? Math.max(1, seconds) : 60);
          await response.body?.cancel();
          throw rateLimit;
        }
        return response;
      },
    });
    await client.connect(transport);
    return await action(client);
  } catch {
    if (rateLimit) throw rateLimit;
    if (controller.signal.aborted) throw new Error(`Upstream timed out after ${settings.timeoutMs}ms`);
    // SDK errors can contain remote response bodies, including credentials.
    throw new Error('업스트림 요청에 실패했습니다.');
  } finally {
    clearTimeout(timer);
    // Close even on connection errors. The timeout-aborted transport will not be reused.
    try { await client.close(); } catch { /* best effort cleanup */ }
  }
}

export async function listUpstreamTools(settings: UpstreamSettings): Promise<Tool[]> {
  return withUpstream(settings, async client => {
    const result = await client.listTools();
    return result.tools;
  });
}

export async function invokeUpstream(settings: UpstreamSettings, name: string, args: Record<string, unknown>): Promise<CallToolResult> {
  return withUpstream(settings, client => client.callTool({ name, arguments: args }));
}
