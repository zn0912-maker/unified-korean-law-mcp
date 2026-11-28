import type { GatewayConfig } from './config.js';

export function extractOc(request: Request | undefined, config: Pick<GatewayConfig, 'allowOcQuery'>, stdio = false, defaultOc?: string): string | undefined {
  if (!request) return stdio ? defaultOc : undefined;
  for (const name of ['apikey', 'law-oc', 'x-law-oc', 'x-api-key']) {
    const value = request.headers.get(name)?.trim();
    if (value) return value;
  }
  if (config.allowOcQuery) {
    const value = new URL(request.url).searchParams.get('oc')?.trim();
    if (value) return value;
  }
  // Authorization bearer tokens are reserved for authenticating to the gateway.
  return undefined;
}

/** Do not log original request URLs or untrusted upstream messages without sanitization. */
export function redactSecrets(message: string, oc?: string): string {
  let cleaned = message.replace(/([?&]oc=)[^&#\s]+/gi, '$1[REDACTED]')
    .replace(/(apikey|law-oc|x-law-oc|x-api-key)\s*[:=]\s*[^\s,]+/gi, '$1=[REDACTED]');
  if (oc) cleaned = cleaned.split(oc).join('[REDACTED]');
  return cleaned;
}
