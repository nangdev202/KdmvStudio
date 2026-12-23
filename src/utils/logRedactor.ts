const SENSITIVE = /((?:api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|secret)\s*[=:]\s*)(?:bearer\s+)?([^\s,;"']+)/gi;

export function redactLogValue(value: unknown): unknown {
  if (typeof value === 'string') return value.replace(SENSITIVE, '$1[REDACTED]').replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]');
  if (value instanceof Error) return new Error(String(redactLogValue(value.message)));
  if (Array.isArray(value)) return value.map(redactLogValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, /(?:api.?key|token|secret|authorization)/i.test(key) && item ? '[REDACTED]' : redactLogValue(item)]));
  }
  return value;
}

let installed = false;
export function installRendererLogRedactor(): void {
  if (installed || typeof console === 'undefined') return;
  installed = true;
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    const original = console[method].bind(console);
    console[method] = (...args: unknown[]) => original(...args.map(redactLogValue));
  }
}
