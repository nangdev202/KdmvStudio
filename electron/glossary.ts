/** Project term locks, shared by the renderer (NLLB) and the main process (Gemini, Google). No imports. */
export interface Term { source: string; translation: string; }
export interface TermPiece { text: string; locked: boolean; }

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const latin = /[A-Za-z0-9]/;
/** A Latin term must not match inside a longer word; Khmer has no spaces, so it matches anywhere. */
const patternFor = (source: string) =>
  `${latin.test(source[0]) ? '(?<![A-Za-z0-9])' : ''}${escape(source)}${latin.test(source.at(-1)!) ? '(?![A-Za-z0-9])' : ''}`;

/** Cuts `text` into the parts to translate and the locked terms, which already hold their fixed translation. */
export function splitByTerms(text: string, glossary: Term[] = []): TermPiece[] {
  const terms = glossary
    .map((t) => ({ source: t.source?.trim() ?? '', translation: t.translation?.trim() ?? '' }))
    .filter((t) => t.source && t.translation)
    .sort((a, b) => b.source.length - a.source.length);
  if (!terms.length) return [{ text, locked: false }];
  const pattern = new RegExp(terms.map((t) => `(${patternFor(t.source)})`).join('|'), 'gi');
  const pieces: TermPiece[] = [];
  let from = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > from) pieces.push({ text: text.slice(from, match.index), locked: false });
    pieces.push({ text: terms[match.slice(1).findIndex((group) => group !== undefined)].translation, locked: true });
    from = match.index + match[0].length;
  }
  if (from < text.length) pieces.push({ text: text.slice(from), locked: false });
  return pieces;
}

/** Whether a piece has words for a translator, as opposed to only spaces and punctuation. */
export const needsTranslation = (piece: TermPiece) => !piece.locked && /[\p{L}]/u.test(piece.text);

/** Puts translated pieces back together. Khmer is written without spaces between words. */
export function joinPieces(texts: string[], targetLang: string): string {
  return texts
    .map((t) => t.trim())
    .filter(Boolean)
    .reduce((out, part) => {
      const space = out && !targetLang.startsWith('km') && !/^[\p{P}]/u.test(part) ? ' ' : '';
      return out + space + part;
    }, '');
}

const tokenFor = (index: number) => `ZXQLOCK${index}QXZ`;

/** Stands a token in for each term, so the translator still sees the whole sentence. */
export function lockTerms(pieces: TermPiece[]) {
  const locked: string[] = [];
  const text = pieces.map((p) => (p.locked ? tokenFor(locked.push(p.text) - 1) : p.text)).join('');
  return { text, locked };
}

/** Null when the translator lost or changed a token, so the term would be missing. */
export function restoreTerms(translated: string, locked: string[]): string | null {
  let out = translated;
  for (let i = 0; i < locked.length; i++) {
    const loose = new RegExp([...tokenFor(i)].join('\\s*'), 'gi');
    if (!loose.test(out)) return null;
    out = out.replace(loose, () => locked[i]);
  }
  return out;
}
