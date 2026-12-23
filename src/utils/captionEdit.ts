import type { CaptionWord, TimelineClipState } from '../types/editor';
import type { CaptionLayout, TimeRange } from '../types/timeline';
import { speedOf, trimClip } from './trim';

export const PAUSE_SEC = 0.8;
export const isCaption = (c: TimelineClipState) => c.type === 'text' && !!c.captionLanguage;
export const hasKhmer = (text: string) => /[\u1780-\u17FF]/.test(text);

/** The font for one line of a bilingual caption: a Khmer face for Khmer, Inter for everything else. */
export const fontForLine = (text: string, chosen?: string) =>
  hasKhmer(text) ? (chosen && chosen !== 'Inter' ? chosen : 'Kantumruy Pro') : 'Inter';

// Khmer writes words without spaces, and one visible character can be several code points.
const graphemes = new Intl.Segmenter('km', { granularity: 'grapheme' });
const segments = new Intl.Segmenter('km', { granularity: 'word' });
export const textLength = (text: string) => [...graphemes.segment(text)].length;

/** The pieces a line may break between: spaced words, and dictionary words inside Khmer runs. */
function tokens(text: string) {
  return text.split(/\s+/).filter(Boolean).flatMap(word => {
    if (!hasKhmer(word)) return [{ text: word, space: true }];
    const parts: string[] = [];
    for (const s of segments.segment(word)) {
      // punctuation stays with the word before it
      if (parts.length && !s.isWordLike) parts[parts.length - 1] += s.segment;
      else parts.push(s.segment);
    }
    return parts.map((part, i) => ({ text: part, space: i === 0 }));
  });
}

export function wrapText(text: string, maxChars: number): string[] {
  const lines: string[] = [];
  for (const token of tokens(text)) {
    const last = lines.length - 1;
    const joined = last < 0 ? '' : lines[last] + (token.space ? ' ' : '') + token.text;
    if (last >= 0 && textLength(joined) <= maxChars) lines[last] = joined;
    else lines.push(token.text);
  }
  return lines;
}

const bare = (text: string) => text.replace(/\s+/g, '');

/** Groups timed words into the lines written in `text`. */
export function wordLines<T extends { word: string }>(text: string, words: T[]): T[][] {
  const lines = text.split('\n');
  const out: T[][] = [[]];
  let room = bare(lines[0]).length;
  for (const word of words) {
    if (room <= 0 && out.length < lines.length) {
      room = bare(lines[out.length]).length;
      out.push([]);
    }
    out[out.length - 1].push(word);
    room -= bare(word.word).length;
  }
  return out;
}

/** Word timings spread over the caption by length, for captions that have none. */
export function evenWords(text: string, start: number, duration: number): CaptionWord[] {
  const words = text.split(/\s+/).filter(Boolean);
  const total = words.reduce((sum, w) => sum + textLength(w), 0);
  let at = start;
  return words.map(word => {
    const from = at;
    at += (duration * textLength(word)) / total;
    return { word, start: from, end: at };
  });
}

/** New text for a caption. Word timings survive when the number of words does not change. */
export function retext(clip: TimelineClipState, name: string): TimelineClipState {
  if (name === clip.name) return clip;
  const words = name.split(/\s+/).filter(Boolean);
  const captionWords = clip.captionWords?.length === words.length ? clip.captionWords.map((w, i) => ({ ...w, word: words[i] })) : undefined;
  return { ...clip, name, captionWords };
}

/** `items` in `count` groups of about equal size. */
const share = <T,>(items: T[], count: number) =>
  Array.from({ length: count }, (_, i) => items.slice(Math.round((i * items.length) / count), Math.round(((i + 1) * items.length) / count)));

/** Wraps a caption to the layout, and cuts it into several captions when it needs too many lines. */
export function splitCaption(clip: TimelineClipState, { maxCharsPerLine, maxLines }: CaptionLayout, newId: () => string = () => crypto.randomUUID()): TimelineClipState[] {
  const lines = wrapText(clip.name, maxCharsPerLine);
  const second = wrapText(clip.secondaryText ?? '', maxCharsPerLine);
  const count = Math.max(1, Math.ceil(lines.length / maxLines), Math.min(lines.length, Math.ceil(second.length / maxLines)));
  const texts = share(lines, count).map(group => group.join('\n'));
  const seconds = share(second, count).map(group => group.join('\n') || undefined);
  if (count === 1) {
    const name = texts[0] ?? clip.name;
    const secondaryText = seconds[0];
    return name === clip.name && secondaryText === (clip.secondaryText || undefined) ? [clip] : [{ ...clip, name, secondaryText }];
  }

  const end = clip.startTime + clip.duration;
  // use the spoken word timings when they still line up with the text
  const timed = clip.captionWords?.length && bare(clip.captionWords.map(w => w.word).join('')) === bare(clip.name) ? wordLines(texts.join('\n'), clip.captionWords) : undefined;
  const weights = texts.map(textLength);
  const total = weights.reduce((a, b) => a + b, 0);
  const starts = weights.map((_, i) => clip.startTime + (clip.duration * weights.slice(0, i).reduce((a, b) => a + b, 0)) / total);
  if (timed?.every(group => group.length)) timed.forEach((group, i) => { if (i) starts[i] = Math.min(end, Math.max(clip.startTime, group[0].start)); });

  return texts.map((name, i) => {
    const startTime = starts[i];
    const duration = (starts[i + 1] ?? end) - startTime;
    return { ...clip, id: i ? newId() : clip.id, name, secondaryText: seconds[i], startTime, duration, outPoint: clip.inPoint + duration, captionWords: timed?.[i], transitions: undefined };
  });
}

const moveWords = (words: CaptionWord[] | undefined, by: number) => words?.map(w => ({ ...w, start: w.start + by, end: w.end + by }));
export const shiftClip = (clip: TimelineClipState, by: number): TimelineClipState =>
  by ? { ...clip, startTime: clip.startTime + by, captionWords: moveWords(clip.captionWords, by) } : clip;

/** Moves the chosen clips together. None of them may start before zero, so their spacing is kept. */
export function shiftClips(clips: TimelineClipState[], ids: ReadonlySet<string>, offset: number) {
  const starts = clips.filter(c => ids.has(c.id)).map(c => c.startTime);
  if (!starts.length) return clips;
  const by = Math.max(offset, -Math.min(...starts));
  return by ? clips.map(c => (ids.has(c.id) ? shiftClip(c, by) : c)) : clips;
}

/** Replaces text in both languages of the chosen captions, ignoring case. */
export function replaceText(clips: TimelineClipState[], ids: ReadonlySet<string>, find: string, replacement: string) {
  let count = 0;
  if (!find) return { clips, count };
  const pattern = new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  const swap = (text: string) => text.replace(pattern, () => { count++; return replacement; });
  const next = clips.map(c => {
    if (!ids.has(c.id)) return c;
    const name = swap(c.name);
    const secondaryText = c.secondaryText && swap(c.secondaryText);
    if (name === c.name && secondaryText === c.secondaryText) return c;
    return { ...retext(c, name), secondaryText: secondaryText || undefined };
  }).filter(c => !ids.has(c.id) || c.name.trim() || c.secondaryText);
  return { clips: next, count };
}

/** Stretches with no caption, longer than `min`, between one caption and the next. */
export function findPauses(clips: TimelineClipState[], min = PAUSE_SEC): TimeRange[] {
  const pauses: TimeRange[] = [];
  let covered: number | undefined;
  for (const c of clips.filter(isCaption).sort((a, b) => a.startTime - b.startTime)) {
    if (covered !== undefined && c.startTime - covered > min) pauses.push({ start: covered, end: c.startTime });
    covered = Math.max(covered ?? 0, c.startTime + c.duration);
  }
  return pauses;
}

// only sounds that are never real words
const FILLERS = new Set(['um', 'umm', 'uh', 'uhh', 'uhm', 'erm', 'er', 'hmm', 'mm', 'អឺ', 'អឺម', 'ហ៊ឹម']);
const isFiller = (word: string) => FILLERS.has(word.toLowerCase().replace(/[^\p{L}\p{M}]/gu, ''));

function withoutFillers(text: string) {
  return text.split('\n').map(line => tokens(line).filter(t => !isFiller(t.text)).reduce((out, t) => out + (out && t.space ? ' ' : '') + t.text, '')).filter(Boolean).join('\n');
}
export const countFillers = (text: string) => tokens(text).filter(t => isFiller(t.text)).length;

/** Takes filler words out of the caption text; a caption with nothing else left is removed. The audio is not touched. */
export function removeFillers(clips: TimelineClipState[], ids: ReadonlySet<string>) {
  return clips.flatMap(c => {
    if (!ids.has(c.id) || !(countFillers(c.name) + countFillers(c.secondaryText ?? ''))) return [c];
    const name = withoutFillers(c.name);
    const secondaryText = withoutFillers(c.secondaryText ?? '') || undefined;
    if (!name && !secondaryText) return [];
    const captionWords = c.captionWords?.filter(w => !isFiller(w.word));
    return [{ ...c, name, secondaryText, captionWords }];
  });
}

/** Removes stretches of time from every track and closes the gaps. */
export function cutRanges(clips: TimelineClipState[], ranges: TimeRange[], newId: () => string = () => crypto.randomUUID()) {
  let next = clips;
  // latest first, so the earlier ranges keep their times
  for (const { start, end } of [...ranges].sort((a, b) => b.start - a.start)) {
    const length = end - start;
    next = next.flatMap(c => {
      const stop = c.startTime + c.duration;
      if (stop <= start + 0.001) return [c];
      if (c.startTime >= end - 0.001) return [shiftClip(c, -length)];
      const limits = { sourceLength: c.type === 'text' ? Infinity : c.inPoint + c.duration * speedOf(c) };
      const within = (from: number, to: number) => c.captionWords?.filter(w => w.start < to && w.end > from);
      const pieces: TimelineClipState[] = [];
      if (start - c.startTime >= 0.1) pieces.push({ ...trimClip(c, 'end', start, limits), transitions: undefined, captionWords: within(c.startTime, start) });
      if (stop - end >= 0.1) {
        const right = trimClip(c, 'start', end, limits);
        pieces.push({ ...shiftClip({ ...right, captionWords: within(end, stop) }, -length), id: pieces.length ? newId() : c.id, transitions: undefined });
      }
      return pieces;
    });
  }
  return next;
}
