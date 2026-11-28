import type { CallToolResult, Tool } from '@modelcontextprotocol/server';
import type { GatewayConfig } from './config.js';
import { credentialPartition, TtlCache } from './cache.js';
import { redactSecrets } from './auth.js';
import { invokeUpstream, listUpstreamTools, type UpstreamId, type UpstreamSettings } from './upstream.js';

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

  constructor(readonly config: GatewayConfig) {
    this.catalogCache = new TtlCache<Tool[]>(config.toolCacheTtlMs, 64);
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

    const identity = { source: route.source, originalTool: route.originalName, fallback: false };
    const metadataKey = 'io.github.zn0912-maker/unified-korean-law-mcp';
    const failure = (status: string, text: string): CallToolResult => ({
      isError: true,
      content: [{ type: 'text', text: `${text} (${route.source}/${route.originalName}). 확인된 법령·판례가 없습니다. 인용을 생성하지 마세요.` }],
      _meta: { [metadataKey]: { ...identity, status } },
    });
    try {
      const result = await invokeUpstream(this.settings(route.source, oc), route.originalName, args);
      if (result.isError) return failure('upstream_tool_error', '업스트림 도구 오류');

      const evidence = (result.content ?? []).some(item => item.type !== 'text' || item.text.trim());
      if (!evidence && !Object.keys(result.structuredContent ?? {}).length) {
        return failure('empty_upstream_response', '업스트림 응답에 조회 결과가 없습니다');
      }
      const first = result.content?.[0];
      const noResults = route.source === 'official' && route.originalName === 'search_precedent'
        && first?.type === 'text' && officialPrecedentSearchIsEmpty(first.text);
      const sourceName = route.source === 'official' ? '법제처 공식 OPEN LAW MCP' : 'Korean Law MCP';
      const provenance = `실제 호출 출처: ${sourceName}\n원본 도구: ${route.originalName}\n검증 범위: 원본 MCP 도구가 제공한 결과에 한정. 독립적인 교차검증 또는 법률 자문이 아닙니다.\n자동 폴백: 수행하지 않음`;
      const evidenceNote = noResults
        ? '검색 결과 없음: 이 검색에서 확인된 판례가 없습니다.'
        : '인용 기준: 응답에 근거가 없는 법령·판례와 확인에 실패한 인용은 미확인으로 표시하세요.';
      return {
        ...result,
        content: [...(result.content ?? []), { type: 'text', text: `${provenance}\n${evidenceNote}` }],
        _meta: {
          ...(result._meta ?? {}),
          [metadataKey]: { ...identity, status: noResults ? 'no_results' : 'upstream_response' },
        },
      };
    } catch (error) {
      return failure('upstream_request_failed', redactSecrets(String(error), oc));
    }
  }

  clearToolCache(): void {
    this.catalogCache.clear();
  }
}


function officialPrecedentSearchIsEmpty(text: string): boolean {
  try {
    const result = JSON.parse(text);
    return (result?.총건수 === '0' || result?.총건수 === 0)
      && Array.isArray(result.결과) && result.결과.length === 0;
  } catch {
    return false;
  }
}
