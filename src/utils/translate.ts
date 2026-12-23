/** Caption translation: each provider's adapter, run through the router. */
import type { TtsLanguage } from '../types/audioGen';
import { useAiStore } from '../store/useAiStore';
import { providerChain, routeItems, savedAiKeys, type ProviderId } from './aiRouter';
import { runAi } from './ai';
import { nllbCodes } from './nllb';
import { joinPieces, needsTranslation, splitByTerms } from '../../electron/glossary';

export interface TranslateJob {
  requestId?: string;
  items: Array<{ id: string; text: string }>;
  sourceLang: 'auto' | TtsLanguage;
  targetLang: TtsLanguage;
  geminiModel: string;
  /** Terms with a fixed translation. Every provider applies them. */
  glossary?: Array<{ source: string; translation: string }>;
}

async function translateWith(provider: ProviderId, job: TranslateJob, items: TranslateJob['items'], onStatus: (text: string) => void) {
  if (provider === 'nllb') {
    // NLLB cannot be told to keep a term, so it is only given the text around them.
    const split = items.map((item) => splitByTerms(item.text, job.glossary));
    const wanted = split.flatMap((pieces) => pieces.filter(needsTranslation).map((p) => p.text.trim()));
    const codes = nllbCodes(items.map((i) => i.text), job.sourceLang, job.targetLang);
    const texts = wanted.length ? await runAi<string[]>({ task: 'translate', texts: wanted, ...codes }, onStatus) : [];
    let next = 0;
    const done = new Map<string, string>();
    split.forEach((pieces, n) => {
      const parts = pieces.map((p) => (needsTranslation(p) ? texts[next++] : p.text));
      if (parts.every(Boolean)) done.set(items[n].id, joinPieces(parts, job.targetLang));
    });
    return { done };
  }
  const res = await window.kdmv!.translateSubtitles({
    items,
    sourceLang: job.sourceLang,
    targetLang: job.targetLang,
    geminiModel: job.geminiModel,
    glossary: job.glossary,
    requestId: job.requestId,
    provider: provider as 'gemini' | 'google' | 'openai' | 'anthropic' | 'openrouter',
  });
  if (!res.ok) throw new Error(res.error ?? 'Translation failed.');
  const failed = new Set(res.failedIds);
  return { done: new Map(res.items.filter((i) => !failed.has(i.id)).map((i) => [i.id, i.translated])) };
}

export async function translateCaptions(job: TranslateJob, onStatus: (text: string) => void = () => {}, only?: ProviderId[], requestId?:string) {
  await useAiStore.getState().refresh();
  const { settings, keys } = useAiStore.getState();
  const chain = only ?? providerChain('translate', {
    preferred: settings.translate,
    allowCloudFallback: settings.allowCloudFallback,
    hasGeminiKey: keys.gemini.saved,
    aiKeys: savedAiKeys(keys),
  });
  return routeItems(chain, job.items, (provider, items) => translateWith(provider, {...job,requestId:requestId??job.requestId}, items, onStatus));
}
