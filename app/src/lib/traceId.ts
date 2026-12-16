const REDACTED = '[REDACTED]';

const SENSITIVE_KEY_PATTERN =
  '(?:FLOW_ROUTER_API_KEY|TAMI_API_KEY|x-api-key|authorization|api_key|apiKey|token)';

const QUOTED_KV_REGEX = new RegExp(
  `((?:["']?)${SENSITIVE_KEY_PATTERN}(?:["']?)\\s*[:=]\\s*)(["'])((?:\\\\.|(?!\\2).)*)\\2`,
  'gi',
);

const UNQUOTED_HEADER_KV_REGEX = new RegExp(
  `((?:^|[\\s,{;])${SENSITIVE_KEY_PATTERN}\\s*:\\s*)(?!null\\b|true\\b|false\\b|Bearer\\b|["'{\\[]|(?:Basic|Token)\\s+\\[REDACTED\\](?:[\\s,;}\\]]|$))((?:Basic|Token)\\s+[^\\s,;}\\]]+|[^\\s,;}\\]]+)`,
  'gim',
);

const UNQUOTED_ASSIGN_KV_REGEX = new RegExp(
  `((?:^|[\\s?&;])${SENSITIVE_KEY_PATTERN}\\s*=\\s*)(?!["']|\\[REDACTED\\](?:[&#\\s,;\\)\\]}]|$))([^&#\\s,;\\)\\]}]+)`,
  'gi',
);

function randomBase36(length: number): string {
  const alphabet = '0123456789abcdefghijklmnopqrstuvwxyz';
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const bytes = new Uint8Array(length);
    cryptoObj.getRandomValues(bytes);
    let out = '';
    for (let i = 0; i < bytes.length; i += 1) {
      out += alphabet[bytes[i]! % 36];
    }
    return out;
  }
  let out = '';
  while (out.length < length) {
    out += Math.random().toString(36).slice(2);
  }
  return out.slice(0, length);
}

/**
 * Generates a short correlation ID (`<prefix>-<base36>-<rand6>`) safe for
 * `ProxyHttpRequest.traceId` (`[A-Za-z0-9._-]`, <= 64 chars).
 */
export function createTraceId(prefix = 'ugs'): string {
  const cleanPrefix =
    prefix
      .trim()
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 16) || 'ugs';
  const timestamp = Date.now().toString(36);
  const rand = randomBase36(6);
  return `${cleanPrefix}-${timestamp}-${rand}`.slice(0, 64);
}

/**
 * Redacts `tami_sk_*`, `Bearer <token>`, sensitive key/value pairs, and any
 * explicit secret strings before logging or surfacing errors.
 */
export function redactLogSecrets(
  input: string,
  extraSecrets: ReadonlyArray<string | undefined | null> = [],
): string {
  let out = input
    .replace(/tami_sk_[A-Za-z0-9._-]+/g, REDACTED)
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, `$1${REDACTED}`)
    .replace(
      QUOTED_KV_REGEX,
      (_match, head: string, quote: string, value: string) =>
        value.length > 0 ? `${head}${quote}${REDACTED}${quote}` : `${head}${quote}${quote}`,
    )
    .replace(
      UNQUOTED_HEADER_KV_REGEX,
      (_match, head: string, value: string) =>
        value.trim().length > 0 ? `${head}${REDACTED}` : `${head}${value}`,
    )
    .replace(UNQUOTED_ASSIGN_KV_REGEX, `$1${REDACTED}`);

  const normalizedExtras = extraSecrets
    .map((raw) => raw?.trim() ?? '')
    .filter((secret) => secret.length > 0)
    .sort((a, b) => b.length - a.length);

  for (const secret of normalizedExtras) {
    out = out.split(secret).join(REDACTED);
  }
  return out;
}
