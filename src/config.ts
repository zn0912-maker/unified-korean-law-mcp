export interface GatewayConfig {
  officialUrl: string;
  communityUrl: string;
  host: string;
  port: number;
  allowedHosts: string[];
  allowedOrigins: string[];
  timeoutMs: number;
  requestsPerMinute: number;
  maxConcurrentRequests: number;
  toolCacheTtlMs: number;
  allowOcQuery: boolean;
  allowPublicCommunity: boolean;
  publicCallsPerMinute: number;
  publicCallsPerDay: number;
  defaultOc: string | undefined;
}

function numericEnv(name: string, fallback: number, min: number, max: number): number {
  const value = process.env[name];
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return parsed;
}

function flag(name: string, fallback: boolean): boolean {
  const value = process.env[name];
  if (value === undefined) return fallback;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(`${name} must be true or false`);
}

function httpUrl(name: string, fallback: string): string {
  const parsed = new URL(process.env[name] ?? fallback);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error(`${name} must be HTTP(S)`);
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error(`${name} must not embed credentials, query parameters, or fragments`);
  }
  return parsed.toString();
}

export function loadConfig(): GatewayConfig {
  const host = process.env.HOST || '127.0.0.1';
  const allowedHosts = (process.env.ALLOWED_HOSTS ?? 'localhost,127.0.0.1,[::1]')
    .split(',').map(hostname => hostname.trim()).filter(Boolean);
  if (allowedHosts.length === 0) {
    throw new Error('ALLOWED_HOSTS must contain at least one hostname');
  }
  return {
    officialUrl: httpUrl('OPEN_LAW_URL', 'https://www.law.go.kr/lawmcp'),
    communityUrl: httpUrl('KOREAN_LAW_URL', 'https://mcp.gomdori.app/law'),
    host,
    port: numericEnv('PORT', 8080, 1, 65535),
    allowedHosts,
    allowedOrigins: process.env.ALLOWED_ORIGINS?.split(',').map(value => value.trim()).filter(Boolean) ?? allowedHosts,
    timeoutMs: numericEnv('UPSTREAM_TIMEOUT_MS', 12000, 1000, 60000),
    requestsPerMinute: numericEnv('MCP_REQUESTS_PER_MINUTE', 600, 1, 1000000),
    maxConcurrentRequests: numericEnv('MCP_MAX_CONCURRENT_REQUESTS', 16, 1, 1000),
    toolCacheTtlMs: numericEnv('TOOL_CACHE_TTL_MS', 1800000, 1000, 86400000),
    allowOcQuery: flag('ALLOW_OC_QUERY', false),
    allowPublicCommunity: flag('ALLOW_PUBLIC_KLAW', false),
    publicCallsPerMinute: numericEnv('PUBLIC_KLAW_CALLS_PER_MINUTE', 6, 1, 120),
    publicCallsPerDay: numericEnv('PUBLIC_KLAW_CALLS_PER_DAY', 100, 1, 10000),
    defaultOc: process.env.DEFAULT_LAW_OC || process.env.LAW_OC || undefined,
  };
}
