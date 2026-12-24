import type { TranslatorSegment } from '../types/translator';

const join = (a: string, b: string) => [a.trim(), b.trim()].filter(Boolean).join(' ');

/** Lines that have Khmer text but no usable voice. */
export const needsAudio = (s: TranslatorSegment) => Boolean(s.khmerText.trim()) && (!s.audioPath || s.status.toLowerCase() === 'error');

/** Joins a line with the one after it. The voice is dropped, since the words changed. */
export function mergeWithNext(segments: TranslatorSegment[], index: number): TranslatorSegment[] {
  const at = segments.findIndex((s) => s.index === index);
  const first = segments[at];
  const second = segments[at + 1];
  if (!first || !second) return segments;
  const khmerText = join(first.khmerText, second.khmerText);
  const merged: TranslatorSegment = {
    ...first,
    endSec: Math.max(first.endSec, second.endSec),
    originalText: join(first.originalText, second.originalText),
    khmerText,
    status: khmerText ? 'Edited' : 'Transcribed',
    audioPath: null,
    audioDurationSec: 0,
    appliedSpeed: 1,
  };
  return [...segments.slice(0, at), merged, ...segments.slice(at + 2)].map((s, i) => ({ ...s, index: i + 1 }));
}

/** Replaces text in every Khmer line; changed lines lose their voice. */
export function replaceKhmer(segments: TranslatorSegment[], find: string, replace: string) {
  let changed = 0;
  if (!find) return { segments, changed };
  const next = segments.map((s) => {
    if (!s.khmerText.includes(find)) return s;
    changed += 1;
    return { ...s, khmerText: s.khmerText.split(find).join(replace), status: 'Edited', audioPath: null };
  });
  return { segments: changed ? next : segments, changed };
}
