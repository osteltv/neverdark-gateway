const SECRET_PATTERNS = [
  /\b(sk|rk|pk)-[A-Za-z0-9_-]{16,}/g,
  /\bnd_[A-Za-z0-9_-]{20,}/g,
  /\b(gsk|xai|csk|nvapi|AIza)[-_]?[A-Za-z0-9_-]{20,}/g,
  /\b(ghp|gho|github_pat)_[A-Za-z0-9_]{20,}/g,
  /(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi,
  /("?(?:api[_-]?key|authorization|x-api-key|password|secret)"?\s*[:=]\s*"?)[^\s",}]{6,}/gi,
];

/** Removes credential-looking strings from anything that is logged or returned in diagnostics. */
export function redactSecrets(text: string, known: string[] = []): string {
  let out = text;
  for (const secret of known) if (secret && secret.length >= 6) out = out.replaceAll(secret, '[redacted]');
  for (const re of SECRET_PATTERNS) out = out.replace(re, (_m, prefix) => (typeof prefix === 'string' && /[\s:="]$/.test(prefix) ? `${prefix}[redacted]` : '[redacted]'));
  return out;
}

const PII: [RegExp, string][] = [
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]'],
  [/\b(?:\d[ -]?){13,19}\b/g, '[card]'],
  [/\b\d{3}-\d{2}-\d{4}\b/g, '[ssn]'],
  [/\+\d[\d ().-]{7,}\d/g, '[phone]'],
];

// Keys whose string values carry user or tool content in the supported protocols.
const CONTENT_KEYS = new Set(['content', 'text', 'system', 'instructions', 'input', 'output', 'arguments']);

/** Optional pattern-based PII redaction of outbound request content. Best effort, not a guarantee. */
export function redactPii<T>(body: T): { body: T; count: number } {
  let count = 0;
  const walk = (value: any, inContent: boolean): any => {
    if (typeof value === 'string') {
      if (!inContent) return value;
      let out = value;
      for (const [re, label] of PII) out = out.replace(re, () => (count++, label));
      return out;
    }
    if (Array.isArray(value)) return value.map((v) => walk(v, inContent));
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, CONTENT_KEYS.has(k) || (inContent && k !== 'type' && k !== 'id'))]));
    }
    return value;
  };
  return { body: walk(body, false), count };
}

export function toolAllowed(name: string, rules: { allow?: string[]; deny?: string[] }): boolean {
  const match = (pattern: string) => (pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : pattern === name);
  if (rules.deny?.some(match)) return false;
  return !rules.allow?.length || rules.allow.some(match);
}
