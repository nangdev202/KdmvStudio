/** Decides which provider does a Translate, Captions or Voiceover job, and what happens when it fails. */
export type AiTask = 'translate' | 'asr' | 'voiceover';

export const PROVIDERS = {
  gemini: { task: 'translate', local: false, label: 'Gemini' },
  google: { task: 'translate', local: false, label: 'Google Translate' },
  openai: { task: 'translate', local: false, label: 'OpenAI' },
  anthropic: { task: 'translate', local: false, label: 'Claude' },
  openrouter: { task: 'translate', local: false, label: 'OpenRouter' },
  nllb: { task: 'translate', local: true, label: 'NLLB (on this computer)' },
  faster_whisper: { task: 'asr', local: true, label: 'Faster-Whisper' },
  builtin_whisper: { task: 'asr', local: true, label: 'Built-in Whisper' },
  edge_tts: { task: 'voiceover', local: false, label: 'Edge TTS' },
  voxcpm2_local: { task: 'voiceover', local: true, label: 'VoxCPM2 (local)' },
  voxcpm2_remote: { task: 'voiceover', local: false, label: 'VoxCPM2 (remote)' },
} as const;

export type ProviderId = keyof typeof PROVIDERS;

export interface RouteContext {
  preferred?: ProviderId | 'auto';
  /** Lets a job that was meant for this computer, or for your own server, go to another online service. */
  allowCloudFallback?: boolean;
  hasGeminiKey?: boolean;
  /** Other AI translators that have a saved key (see savedAiKeys). */
  aiKeys?: ProviderId[];
  /** Spoken language for captions. */
  language?: string;
  desktop?: boolean;
  fallbackOrder?: ProviderId[];
}

/** Providers to try, in order. */
export function providerChain(task: AiTask, ctx: RouteContext = {}): ProviderId[] {
  const { preferred = 'auto', allowCloudFallback = false, hasGeminiKey = false, desktop = true } = ctx;
  if (task === 'translate') {
    // AI first. Google Translate is the last resort, and the only choice when no AI key is saved.
    const ai: ProviderId[] = [...(hasGeminiKey ? ['gemini' as const] : []), ...(ctx.aiKeys ?? [])];
    const online: ProviderId[] = [...ai, 'google'];
    if (preferred === 'nllb') return allowCloudFallback ? ['nllb', ...online] : ['nllb'];
    if (preferred === 'google') return ['google'];
    if (preferred !== 'auto' && ai.includes(preferred)) return [preferred, ...online.filter((p) => p !== preferred)];
    return online;
  }
  if (task === 'asr') {
    const builtinCan = ctx.language === 'en' || ctx.language === 'km';
    if (!desktop) return builtinCan ? ['builtin_whisper'] : [];
    if (!builtinCan) return ['faster_whisper'];
    return preferred === 'builtin_whisper' ? ['builtin_whisper', 'faster_whisper'] : ['faster_whisper', 'builtin_whisper'];
  }
  const voice: ProviderId = preferred === 'voxcpm2_local' || preferred === 'voxcpm2_remote' ? preferred : 'edge_tts';
  const order=(ctx.fallbackOrder??['voxcpm2_local','voxcpm2_remote','edge_tts']).filter((p):p is ProviderId=>p==='voxcpm2_local'||p==='voxcpm2_remote'||p==='edge_tts');
  const chain=[voice,...order.filter(p=>p!==voice)];
  return allowCloudFallback ? chain : [voice];
}

export const savedAiKeys = (keys: Partial<Record<string, { saved: boolean }>>): ProviderId[] =>
  (['openai', 'anthropic', 'openrouter'] as const).filter((id) => keys[id]?.saved);

export interface Attempt {
  provider: ProviderId;
  error: string;
}

export class AiRouteError extends Error {
  constructor(public attempts: Attempt[]) {
    super(attempts.length ? attempts.map((a) => `${PROVIDERS[a.provider].label}: ${a.error}`).join(' · ') : 'No provider can do this job.');
    this.name = 'AiRouteError';
  }
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Returns the first provider's result that does not throw. */
export async function runRoute<T>(
  chain: ProviderId[],
  run: (provider: ProviderId) => Promise<T>,
  isCancelled: () => boolean = () => false
): Promise<{ value: T; provider: ProviderId; attempts: Attempt[] }> {
  const attempts: Attempt[] = [];
  for (const provider of chain) {
    try {
      return { value: await run(provider), provider, attempts };
    } catch (error) {
      if (isCancelled()) throw error;
      attempts.push({ provider, error: message(error) });
    }
  }
  throw new AiRouteError(attempts);
}

/** For jobs made of many items: whatever one provider fails to do goes to the next. */
export async function routeItems<I extends { id: string }, R>(
  chain: ProviderId[],
  items: I[],
  run: (provider: ProviderId, items: I[]) => Promise<{ done: Map<string, R>; errors?: Map<string, string> }>
): Promise<{ done: Map<string, R>; errors: Map<string, string>; used: ProviderId[] }> {
  const done = new Map<string, R>();
  const errors = new Map<string, string>(items.map((i) => [i.id, 'No provider can do this job.']));
  const used: ProviderId[] = [];
  let left = items;
  for (const provider of chain) {
    if (!left.length) break;
    try {
      const result = await run(provider, left);
      for (const item of left) {
        const value = result.done.get(item.id);
        if (value === undefined) errors.set(item.id, result.errors?.get(item.id) ?? 'No result.');
        else {
          done.set(item.id, value);
          errors.delete(item.id);
          if (!used.includes(provider)) used.push(provider);
        }
      }
    } catch (error) {
      for (const item of left) errors.set(item.id, message(error));
    }
    left = left.filter((item) => !done.has(item.id));
  }
  return { done, errors, used };
}
