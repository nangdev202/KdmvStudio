// Removes API keys from anything that is logged or sent back to the interface.
const known = new Set();

/** Remembers a key so it is removed even when it matches none of the patterns. */
function registerSecret(secret) {
  if (typeof secret === 'string' && secret.trim().length >= 6) known.add(secret.trim());
}

const PATTERNS = [
  [/AIza[0-9A-Za-z_-]{10,}/g, '[redacted]'],
  [/\bsk-[A-Za-z0-9_-]{8,}/g, '[redacted]'],
  [/(\bBearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[redacted]'],
  [/([?&](?:key|api_key|apikey|token)=)[^&\s"']+/gi, '$1[redacted]'],
  [/((?:x-goog-api-key|api[_-]?key|authorization)["']?\s*[:=]\s*["']?)(?!Bearer\b|\[redacted\])[^\s"',}&]+/gi, '$1[redacted]'],
];

function redact(value) {
  let text = value instanceof Error ? value.stack || value.message : typeof value === 'string' ? value : safeJson(value);
  for (const secret of known) text = text.split(secret).join('[redacted]');
  for (const [pattern, replacement] of PATTERNS) text = text.replace(pattern, replacement);
  return text;
}

function safeJson(value) {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/** Recursively removes secrets from report-shaped data before it is serialized or exported. */
function redactObject(value, seen = new WeakSet()) {
  if (typeof value === 'string') return redact(value);
  if (value instanceof Error) return { name: value.name, message: redact(value.message) };
  if (!value || typeof value !== 'object') return value;
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  if (Array.isArray(value)) return value.map(item => redactObject(item, seen));
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
    /(?:api.?key|secret|token|authorization|password|credential)/i.test(key) && item ? '[redacted]' : redactObject(item, seen),
  ]));
}

const recent = [];
/** The last lines logged, already redacted; used by the diagnostics report. */
const recentLogs = () => [...recent];

/** Makes every console method of `target` redact its arguments. */
function installLogRedaction(target = console) {
  for (const method of ['log', 'info', 'warn', 'error', 'debug']) {
    const original = target[method]?.bind(target);
    if (original) target[method] = (...args) => {
      const safe = args.map(redact);
      recent.push(`${new Date().toISOString()} ${method} ${safe.join(' ').slice(0, 2000)}`);
      if (recent.length > 300) recent.shift();
      original(...safe);
    };
  }
}

module.exports = { redact, redactObject, registerSecret, installLogRedaction, recentLogs };
