import type { CaptionWord, TimelineClipState } from '../types/editor';
import type { KhmerCaptionSegment } from '../types/captionsPipeline';
import { speedOf } from './trim';

const KHMER_CHAR = /[\u1780-\u17FF]/;

/** Splits Khmer text (which has no spaces) into word-level karaoke timings using Intl.Segmenter. */
export function segmentKhmerWords(text: string, startSec: number, endSec: number): CaptionWord[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const duration = Math.max(0.1, endSec - startSec);
  const tokens: string[] = [];
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    for (const seg of new Intl.Segmenter('km', { granularity: 'word' }).segment(trimmed)) {
      const piece = seg.segment.trim();
      if (piece) tokens.push(piece);
    }
  } else {
    tokens.push(...trimmed.split(/\s+/).filter(Boolean));
  }
  if (!tokens.length) return [];
  const totalChars = tokens.reduce((sum, t) => sum + t.length, 0) || 1;
  let cursor = startSec;
  return tokens.map((word) => {
    const share = (duration * word.length) / totalChars;
    const item: CaptionWord = { word, start: Number(cursor.toFixed(3)), end: Number((cursor + share).toFixed(3)) };
    cursor += share;
    return item;
  });
}

/** Turns speech found in a clip's source file into captions where the clip shows it. Speech outside the trim is left out. */
export function segmentsToCaptions(
  clip: TimelineClipState,
  segments: KhmerCaptionSegment[],
  newId: () => string = () => crypto.randomUUID(),
  language: 'km' | 'en' | 'auto' = 'km'
): TimelineClipState[] {
  const speed = speedOf(clip);
  const from = clip.inPoint;
  const to = clip.inPoint + clip.duration * speed;
  const at = (sourceSec: number) => clip.startTime + (Math.max(from, Math.min(to, sourceSec)) - from) / speed;
  return segments
    .filter((s) => s.text.trim() && s.endSec > from + 0.05 && s.startSec < to - 0.05)
    .map((s) => {
      const startTime = at(s.startSec);
      const duration = Math.max(0.3, at(s.endSec) - startTime);
      const rawWords = (s.words as unknown as { text: string; startSec: number; endSec: number }[])
        .filter((w) => w.endSec > from && w.startSec < to)
        .map((w) => ({ word: w.text, start: at(w.startSec), end: at(w.endSec) }));

      // If Khmer segment came back as one giant token without spaces, segment it for smooth word karaoke
      const cleanText = s.text.trim();
      const words =
        KHMER_CHAR.test(cleanText) && rawWords.length <= 1
          ? segmentKhmerWords(cleanText, startTime, startTime + duration)
          : rawWords;

      return {
        id: newId(),
        trackId: 'text-1',
        type: 'text' as const,
        src: '',
        name: cleanText,
        startTime,
        duration,
        inPoint: 0,
        outPoint: duration,
        transform: { x: 0, y: 380, scale: 1, rotation: 0, opacity: 1 },
        color: '#B85D19',
        captionLanguage: language,
        captionWords: words.length ? words : undefined,
      };
    });
}
