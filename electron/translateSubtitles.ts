import type {
  TranslateSubtitlesRequest,
  TranslateSubtitlesResult,
} from '../src/types/audioGen';
import { joinPieces, lockTerms, needsTranslation, restoreTerms, splitByTerms, type Term } from './glossary.ts';
import { runCapabilityRoute } from '../src/utils/aiRouterService.ts';

const languageName = (code: string) => {
  if (!code || code === 'auto') return 'the source language';
  try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code; } catch { return code; }
};

const REGISTER = { natural: 'natural conversational', formal: 'formal and polite', casual: 'casual spoken' } as const;

/** What every AI translator is told. */
const instruction = (sourceLang: string, targetLang: string, style?: TranslateSubtitlesRequest['translation']) =>
  [
    `Translate the subtitle from ${languageName(sourceLang)} into ${REGISTER[style?.tone ?? 'natural']} ${languageName(targetLang)}.`,
    style?.instructions?.trim() ?? '',
    'Keep codes such as ZXQLOCK0QXZ exactly as they are. Return only the translated text, with no quotes or explanation.',
  ].filter(Boolean).join(' ');

async function translateLine(
  text: string,
  sourceLang: string,
  targetLang: string,
  fetchImpl: typeof fetch = fetch,
  gemini?: { apiKey?: string; model?: string },
  provider?: TranslateSubtitlesRequest['provider'],
  glossary: Term[] = [],
  route?: TranslateSubtitlesRequest['route'],
  credentials: Record<string,string> = {},
  overrides: TranslateSubtitlesRequest['providerOverrides'] = {},
  signal?:AbortSignal,
  style?: TranslateSubtitlesRequest['translation']
): Promise<string> {
  const clean = text.trim();
  if (!clean) return '';
  const pieces = splitByTerms(clean, glossary);
  // Nothing but fixed terms and punctuation: there is nothing to send.
  if (!pieces.some(needsTranslation)) return joinPieces(pieces.map((p) => p.text), targetLang);
  const plain = async (value: string) => {
    if (!route) {
      if (provider && provider !== 'gemini' && provider !== 'google') throw new Error(`No route for ${provider}.`);
      return requestTranslation(value, sourceLang, targetLang, fetchImpl, gemini, provider);
    }
    const selected = provider ? { ...route, primaryProvider: provider, fallbackOrder: [] } : route;
    const handlers:Record<string,(signal:AbortSignal)=>Promise<string>>={
      google: async(signal)=>requestTranslation(value,sourceLang,targetLang,fetchImpl,undefined,'google',signal),
      gemini: async(signal)=>requestTranslation(value,sourceLang,targetLang,fetchImpl,{apiKey:credentials.gemini||gemini?.apiKey,model:overrides?.gemini?.model||gemini?.model},'gemini',signal,style),
    };
    for(const name of ['openai','anthropic','openrouter']) handlers[name]=async(signal)=>{
      const key=credentials[name]; if(!key) throw new Error(`No ${name} API key saved.`);
      const override=overrides?.[name]||{}; const endpoint=override.endpoint||({openai:'https://api.openai.com/v1/chat/completions',openrouter:'https://openrouter.ai/api/v1/chat/completions',anthropic:'https://api.anthropic.com/v1/messages'} as Record<string,string>)[name];
      const model=override.model||(name==='anthropic'?'claude-haiku-5-5':name==='openrouter'?'openai/gpt-4o-mini':'gpt-4o-mini');
      const system=instruction(sourceLang,targetLang,style);
      const anthropic=name==='anthropic'; const response=await fetchImpl(endpoint,{method:'POST',signal,headers:{'Content-Type':'application/json',...(anthropic?{'x-api-key':key,'anthropic-version':'2023-06-01'}:{Authorization:`Bearer ${key}`})},body:JSON.stringify(anthropic
        // Low effort suits one short line; an older model chosen in Settings may not accept the field.
        ?{model,max_tokens:4096,system,messages:[{role:'user',content:value}],...(override.model?{}:{output_config:{effort:'low'}})}
        :{model,messages:[{role:'system',content:system},{role:'user',content:value}]})});
      if(!response.ok)throw new Error(`${name} returned HTTP ${response.status}.`);const data=await response.json() as any;if(data?.stop_reason==='refusal'||data?.stop_reason==='max_tokens')throw new Error(`${name} did not finish the translation (${data.stop_reason}).`);const text=anthropic?data?.content?.map((x:any)=>x.text||'').join(''):data?.choices?.[0]?.message?.content;if(!text?.trim())throw new Error(`${name} returned no text.`);return text.trim();
    };
    return (await runCapabilityRoute('translate',selected,handlers,{signal})).value;
  };
  const { text: protectedText, locked } = lockTerms(pieces);
  const restored = restoreTerms(await plain(protectedText), locked);
  if (restored !== null) return restored;
  // A token did not survive, so translate around the terms instead.
  const parts: string[] = [];
  for (const piece of pieces) parts.push(needsTranslation(piece) ? await plain(piece.text.trim()) : piece.text);
  return joinPieces(parts, targetLang);
}

async function requestTranslation(
  protectedText: string,
  sourceLang: string,
  targetLang: string,
  fetchImpl: typeof fetch,
  gemini?: { apiKey?: string; model?: string },
  provider?: TranslateSubtitlesRequest['provider'],
  signal?:AbortSignal,
  style?: TranslateSubtitlesRequest['translation']
): Promise<string> {
  if (provider === 'gemini' && !gemini?.apiKey?.trim()) throw new Error('No Gemini API key saved.');
  if (provider !== 'google' && gemini?.apiKey?.trim()) {
    const model = gemini.model?.trim() || 'gemini-3.5-flash-lite';
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': gemini.apiKey.trim() },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: instruction(sourceLang, targetLang, style) }] },
        contents: [{ parts: [{ text: `Source language: ${sourceLang || 'auto'}\nTarget language: ${targetLang}\nSubtitle: ${protectedText}` }] }],
        generationConfig: { temperature: 0.2 },
      }),
    });
    if (response.ok) {
      const data = (await response.json()) as any;
      const result = data?.candidates?.[0]?.content?.parts?.map((p: any) => p?.text || '').join('').trim();
      if (result) return result.replace(/^['"“”]|['"“”]$/g, '').trim();
    }
    // With a chosen provider the caller decides what to try next.
    if (provider === 'gemini') throw new Error(response.ok ? 'Gemini returned no text.' : `Gemini returned HTTP ${response.status}.`);
    // Otherwise fall through to the public endpoint.
  }
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(
    sourceLang || 'auto'
  )}&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(protectedText)}`;
  let res: Response;
  try {
    res = await fetchImpl(url, { headers: { 'User-Agent': 'KdmvStudio/1.0' },signal });
  } catch (error) {
    throw new Error(`Could not reach the translation service: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!res.ok) throw new Error(`Translation service returned HTTP ${res.status}.`);
  let data: unknown[];
  try {
    data = (await res.json()) as unknown[];
  } catch {
    throw new Error('Translation service returned invalid JSON.');
  }
  const chunks = Array.isArray(data?.[0]) ? (data[0] as unknown[]) : [];
  const joined = chunks
    .map((part) => (Array.isArray(part) && typeof part[0] === 'string' ? part[0] : ''))
    .join('')
    .trim();
  if (!joined) throw new Error('Translation service returned an empty translation.');
  return joined;
}

/** Translates a batch of subtitles (e.g., Khmer ↔ English) with bounded concurrency. */
export async function translateSubtitlesBatch(
  req: TranslateSubtitlesRequest,
  fetchImpl: typeof fetch = fetch
): Promise<TranslateSubtitlesResult> {
  if (!req.items.length) return { ok: false, items: [], error: 'No subtitles to translate.' };
  if (!req.targetLang) return { ok: false, items: [], error: 'Choose a target language.' };
  // With no AI key only Google can answer. Say so now, so lines go in groups instead of failing over one by one.
  const onlyGoogle = !req.provider && !req.geminiApiKey?.trim() && !Object.values(req.providerCredentials ?? {}).some(Boolean)
    && !!req.route && [req.route.primaryProvider, ...req.route.fallbackOrder].includes('google');
  const provider = onlyGoogle ? 'google' : req.provider;

  const out: Array<{ id: string; translated: string }> = new Array(req.items.length);
  // Google Translate throttles concurrent requests aggressively, so it gets two
  // workers and several lines per request. AI providers can take more at once.
  const concurrency = provider === 'google' || !provider ? 2 : 4;
  let cursor = 0;
  let firstError: string | undefined;
  /** Set once the service refuses us: asking again for every other line only makes it worse. */
  let refused: string | undefined;
  const failedIds: string[] = [];

  const translate = (text: string, glossary: Term[]) =>
    translateLine(text, req.sourceLang, req.targetLang, fetchImpl, {
      apiKey: req.geminiApiKey,
      model: req.geminiModel,
    }, provider, glossary, req.route, req.providerCredentials, req.providerOverrides, req.signal, req.translation);

  const fail = (idx: number, reason: string) => {
    firstError ??= reason;
    out[idx] = { id: req.items[idx].id, translated: req.items[idx].text };
    failedIds.push(req.items[idx].id);
  };

  const noteRefusal = (reason: string) => {
    if (/HTTP (401|403|404|429)\b/.test(reason)) {
      refused = provider === 'google' && /HTTP 429/.test(reason)
        ? 'Google Translate is blocking this computer for now (too many requests, HTTP 429). Use Gemini or another AI key, or try again later.'
        : reason;
      firstError = refused;
    }
  };

  const single = async (idx: number) => {
    if (refused) return fail(idx, refused);
    try {
      out[idx] = { id: req.items[idx].id, translated: await translate(req.items[idx].text, req.glossary ?? []) };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      noteRefusal(reason);
      fail(idx, refused ?? reason);
    }
  };

  /** One request for several lines. False means the lines have to be sent one by one. */
  const grouped = async (indexes: number[]) => {
    if (refused) {
      indexes.forEach((idx) => fail(idx, refused!));
      return true;
    }
    const lines = indexes.map((idx) => lockTerms(splitByTerms(req.items[idx].text.trim(), req.glossary ?? [])));
    try {
      const translated = (await translate(lines.map((line) => line.text).join('\n'), [])).split('\n');
      if (translated.length !== indexes.length) return false;
      const restored = translated.map((text, n) => restoreTerms(text.trim(), lines[n].locked));
      if (restored.some((text) => !text)) return false;
      indexes.forEach((idx, n) => { out[idx] = { id: req.items[idx].id, translated: restored[n]! }; });
      return true;
    } catch (err) {
      noteRefusal(err instanceof Error ? err.message : String(err));
      if (!refused) return false;
      indexes.forEach((idx) => fail(idx, refused!));
      return true;
    }
  };

  // Google takes many lines at once; the size limit keeps the address short enough.
  const groups: number[][] = [];
  let size = 0;
  req.items.forEach((item, idx) => {
    const text = item.text.trim();
    const length = encodeURIComponent(text).length;
    const groupable = provider === 'google' && text !== '' && !text.includes('\n') && needsTranslation({ text, locked: false });
    const last = groups[groups.length - 1];
    if (groupable && size && last.length < 20 && size + length <= 4000) {
      last.push(idx);
      size += length;
    } else {
      groups.push([idx]);
      size = groupable ? length : 0;
    }
  });

  const worker = async () => {
    while (cursor < groups.length) {
      const indexes = groups[cursor++];
      if (indexes.length > 1 && (await grouped(indexes))) continue;
      for (const idx of indexes) await single(idx);
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, groups.length) }, () => worker()));
  // A line that is only locked terms may come back unchanged, so count real failures.
  const failed = failedIds.length;
  if (firstError && failed === out.length) {
    return { ok: false, items: [], error: `Could not translate subtitles. ${firstError}` };
  }
  return {
    ok: true,
    items: out,
    failedIds,
    ...(failed ? { error: `${failed} subtitle${failed === 1 ? '' : 's'} could not be translated.` } : {}),
  };
}

