import type {
  TranslateSubtitlesRequest,
  TranslateSubtitlesResult,
} from '../src/types/audioGen';

async function translateLine(
  text: string,
  sourceLang: string,
  targetLang: string,
  fetchImpl: typeof fetch = fetch,
  gemini?: { apiKey?: string; model?: string }
): Promise<string> {
  const clean = text.trim();
  if (!clean) return '';
  if (gemini?.apiKey?.trim()) {
    const model = gemini.model?.trim() || 'gemini-2.5-flash';
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(gemini.apiKey.trim())}`;
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: 'Translate the subtitle into natural conversational Khmer. Return only the translated text, with no quotes or explanation.' }] },
        contents: [{ parts: [{ text: `Source language: ${sourceLang || 'auto'}\nTarget language: ${targetLang}\nSubtitle: ${clean}` }] }],
        generationConfig: { temperature: 0.2 },
      }),
    });
    if (response.ok) {
      const data = (await response.json()) as any;
      const result = data?.candidates?.[0]?.content?.parts?.map((p: any) => p?.text || '').join('').trim();
      if (result) return result.replace(/^['"“”]|['"“”]$/g, '').trim();
    }
    // Fall through to the public endpoint when Gemini is unavailable.
  }
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(
    sourceLang || 'auto'
  )}&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(clean)}`;
  let res: Response;
  try {
    res = await fetchImpl(url, { headers: { 'User-Agent': 'KdmvStudio/1.0' } });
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

  const out: Array<{ id: string; translated: string }> = new Array(req.items.length);
  // Google Translate throttles concurrent requests aggressively. Two workers
  // are fast enough for captions while avoiding intermittent 429/empty replies.
  const concurrency = 2;
  let cursor = 0;
  let firstError: string | undefined;

  const worker = async () => {
    while (cursor < req.items.length) {
      const idx = cursor++;
      const item = req.items[idx];
      try {
        const translated = await translateLine(item.text, req.sourceLang, req.targetLang, fetchImpl, {
          apiKey: req.geminiApiKey,
          model: req.geminiModel,
        });
        out[idx] = { id: item.id, translated };
      } catch (err) {
        if (!firstError) firstError = err instanceof Error ? err.message : String(err);
        out[idx] = { id: item.id, translated: item.text };
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, req.items.length) }, () => worker()));
  const failed = out.filter((o, i) => !o || o.translated === req.items[i].text).length;
  if (firstError && failed === out.length) {
    return { ok: false, items: [], error: `Could not translate subtitles. ${firstError}` };
  }
  return {
    ok: true,
    items: out,
    ...(failed ? { error: `${failed} subtitle${failed === 1 ? '' : 's'} could not be translated.` } : {}),
  };
}

