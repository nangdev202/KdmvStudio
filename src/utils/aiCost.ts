/**
 * Rough token and cost figures for Gemini translation.
 * Prices are USD per million tokens from Google's pricing page, read 2026-12-23.
 */
export const GEMINI_MODELS = [
  { id: 'gemini-3.5-flash-lite', label: '3.5 Flash-Lite (cheapest)', input: 0.3, output: 2.5 },
  { id: 'gemini-3.8-flash', label: '3.8 Flash', input: 0.75, output: 3.75, from2027: { input: 1.5, output: 7.5 } },
  { id: 'gemini-3.1-pro-preview', label: '3.1 Pro (preview)', input: 2, output: 12 },
] as const;

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

/** Saved choices that Google has shut down, and what takes their place. */
export function currentGeminiModel(saved: string | undefined): string {
  if (saved === 'gemini-2.5-pro') return 'gemini-3.8-flash';
  if (!saved || saved === 'gemini-2.5-flash' || saved === 'gemini-2.0-flash') return DEFAULT_GEMINI_MODEL;
  return saved;
}

/** About 4 Latin characters, or 1.5 characters of Khmer, Thai or CJK, to a token. */
export function estimateTokens(text: string): number {
  const dense = text.match(/[\u0e00-\u0e7f\u1780-\u17ff\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/g)?.length ?? 0;
  return Math.ceil(dense / 1.5 + (text.length - dense) / 4);
}

export function estimateTranslation(texts: string[], model: string, batchSize = 25, now = new Date()) {
  const known = GEMINI_MODELS.find((m) => m.id === currentGeminiModel(model));
  const lines = texts.filter((t) => t.trim());
  const source = lines.reduce((sum, t) => sum + estimateTokens(t), 0);
  const calls = Math.ceil(lines.length / Math.max(1, batchSize));
  // each call repeats the instructions; each line carries its id and timing
  const inputTokens = source + calls * 400 + lines.length * 20;
  const outputTokens = Math.ceil(source * 2.5) + lines.length * 10;
  const price = known && 'from2027' in known && now.getFullYear() >= 2027 ? known.from2027 : known;
  const usd = price ? (inputTokens * price.input + outputTokens * price.output) / 1e6 : null;
  return { inputTokens: lines.length ? inputTokens : 0, outputTokens, usd: lines.length ? usd : 0 };
}

export function formatEstimate({ inputTokens, outputTokens, usd }: ReturnType<typeof estimateTranslation>): string {
  const tokens = `≈ ${(inputTokens + outputTokens).toLocaleString('en-US')} tokens`;
  if (usd === null) return `${tokens} (no price known for this model)`;
  return `${tokens}, ${usd < 0.01 ? 'under $0.01' : `≈ $${usd.toFixed(2)}`}`;
}
