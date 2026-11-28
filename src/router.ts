import type { CallToolResult, Tool } from '@modelcontextprotocol/server';
import type { GatewayConfig } from './config.js';
import { credentialPartition, TtlCache } from './cache.js';
import { redactSecrets } from './auth.js';
import { invokeUpstream, listUpstreamTools, UpstreamRateLimit, type UpstreamId, type UpstreamSettings } from './upstream.js';
import { PublicCommunityQuota } from './public-quota.js';

export interface RoutedTool {
  source: UpstreamId;
  originalName: string;
  publicTool: Tool;
}

export interface Catalog {
  tools: Tool[];
  routes: Map<string, RoutedTool>;
  errors: Partial<Record<UpstreamId, string>>;
  sourceCounts: Record<UpstreamId, number>;
  communityEnabled: boolean;
}

export function mergeCatalogs(official: Tool[], community: Tool[], communityEnabled: boolean): Catalog {
  const routes = new Map<string, RoutedTool>();
  const tools: Tool[] = [];

  for (const [source, list] of [['official', official], ['community', community]] as const) {
    for (const tool of list) {
      let publicName = tool.name;
      if (routes.has(publicName) || publicName === 'gateway_status') {
        publicName = `${source === 'community' ? 'klaw' : 'openlaw'}_${tool.name}`;
      }
      let suffix = 2;
      const base = publicName;
      while (routes.has(publicName) || publicName === 'gateway_status') publicName = `${base}_${suffix++}`;

      const publicTool: Tool = {
        ...tool,
        name: publicName,
        description: `[${source === 'official' ? '공식 OPEN LAW' : 'Korean Law MCP'}] ${tool.description ?? tool.name}`,
      };
      routes.set(publicName, { source, originalName: tool.name, publicTool });
      tools.push(publicTool);
    }
  }

  return {
    tools,
    routes,
    errors: {},
    sourceCounts: { official: official.length, community: community.length },
    communityEnabled,
  };
}

export class GatewayRouter {
  private readonly catalogCache: TtlCache<Tool[]>;
  private readonly publicQuota: PublicCommunityQuota;

  constructor(readonly config: GatewayConfig) {
    this.catalogCache = new TtlCache<Tool[]>(config.toolCacheTtlMs, 64);
    this.publicQuota = new PublicCommunityQuota(config.publicCallsPerMinute, config.publicCallsPerDay);
  }

  private settings(source: UpstreamId, oc?: string): UpstreamSettings {
    return {
      url: source === 'official' ? this.config.officialUrl : this.config.communityUrl,
      oc: source === 'community' ? oc : undefined,
      timeoutMs: this.config.timeoutMs,
    };
  }

  async discover(oc?: string): Promise<Catalog> {
    const communityEnabled = Boolean(oc || this.config.allowPublicCommunity);
    const sources: UpstreamId[] = communityEnabled ? ['official', 'community'] : ['official'];
    const settled = await Promise.allSettled(sources.map(source => {
      const cacheKey = `${source}:${source === 'community' ? credentialPartition(oc) : 'public'}`;
      return this.catalogCache.getOrLoad(cacheKey, () => listUpstreamTools(this.settings(source, oc)));
    }));

    const lists: Partial<Record<UpstreamId, Tool[]>> = {};
    const errors: Partial<Record<UpstreamId, string>> = {};
    for (let i = 0; i < sources.length; i++) {
      const source = sources[i]!;
      const result = settled[i]!;
      if (result.status === 'fulfilled') lists[source] = result.value;
      else errors[source] = redactSecrets(String(result.reason), oc);
    }
    const catalog = mergeCatalogs(lists.official ?? [], lists.community ?? [], communityEnabled);
    catalog.errors = errors;
    return catalog;
  }

  async call(catalog: Catalog, name: string, args: Record<string, unknown>, oc?: string): Promise<CallToolResult> {
    const route = catalog.routes.get(name);
    if (!route) {
      const hint = !catalog.communityEnabled
        ? 'Korean Law MCP 전용 도구를 사용하려면 apikey 헤더에 본인의 법제처 OC 키를 전달해 주세요. URL의 ?oc= 지원은 선택적이며 노출 위험이 있습니다.'
        : 'tools/list에 나온 도구 이름을 다시 확인해 주세요.';
      return { isError: true, content: [{ type: 'text', text: `알 수 없는 도구: ${name}. ${hint}` }] };
    }

    const publicCall = route.source === 'community' && !oc;
    if (publicCall) {
      const wait = this.publicQuota.take();
      if (wait) return { isError: true, content: [{ type: 'text', text: `공용 호출 한도에 도달했습니다. ${wait}초 후 다시 시도하세요.` }] };
    }
    try {
      const result = await invokeUpstream(this.settings(route.source, oc), route.originalName, args);
      if (result.isError) {
        return { isError: true, content: [{ type: 'text', text: `업스트림 도구 오류 (${route.source}/${route.originalName})` }] };
      }
      const sourceName = route.source === 'official' ? '법제처 공식 OPEN LAW MCP' : 'Korean Law MCP';
      const provenance = `실제 호출 출처: ${sourceName}\n원본 도구: ${route.originalName}\n검증 범위: 원본 MCP 도구가 제공한 결과에 한정. 독립적인 교차검증 또는 법률 자문이 아닙니다.\n자동 폴백: 수행하지 않음`;
      return {
        ...result,
        content: [...(result.content ?? []), { type: 'text', text: provenance }],
        _meta: {
          ...(result._meta ?? {}),
          'io.github.zn0912-maker/unified-korean-law-mcp': {
            source: route.source,
            originalTool: route.originalName,
            fallback: false,
          },
        },
      };
    } catch (error) {
      if (publicCall && error instanceof UpstreamRateLimit) this.publicQuota.defer(error.seconds);
      const message = redactSecrets(String(error), oc);
      return {
        isError: true,
        content: [{ type: 'text', text: `도구 호출 실패 (${route.source}/${route.originalName}): ${message}. 자동 폴백은 하지 않았습니다.` }],
      };
    }
  }

  clearToolCache(): void {
    this.catalogCache.clear();
  }
}
