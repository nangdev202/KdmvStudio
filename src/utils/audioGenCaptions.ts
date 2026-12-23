import type { CaptionWord } from '../types/editor';

export interface GeneratedCaption { text: string; start: number; duration: number; words: CaptionWord[]; }

const MAX_CHARS = 42;
const SENTENCE_END = /[.!?។៕]\s*$/;

/** Breaks between words, also in Khmer, which has no spaces between them. */
function toLines(input: string): string[] {
  const lines: string[] = [];
  let line = '';
  const flush = () => { if (line.trim()) lines.push(line.trim()); line = ''; };
  for (const { segment, isWordLike } of new Intl.Segmenter('km', { granularity: 'word' }).segment(input.trim())) {
    // punctuation stays with the word before it
    if (isWordLike && (line + segment).length > MAX_CHARS) flush();
    line += segment;
    if (SENTENCE_END.test(line)) flush();
  }
  flush();
  return lines;
}

/** The voice gives no timings, so each line gets a share of the audio by its length. */
export function splitTtsCaptions(input: string, duration: number): GeneratedCaption[] {
  const lines = toLines(input);
  const total = lines.reduce((sum, line) => sum + line.length, 0) || 1;
  let at = 0;
  return lines.map(text => {
    const length = duration * text.length / total;
    const words = text.split(/\s+/);
    const made = { text, start: at, duration: length, words: words.map((word, i) => ({ word, start: at + length * i / words.length, end: at + length * (i + 1) / words.length })) };
    at += length;
    return made;
  });
}
