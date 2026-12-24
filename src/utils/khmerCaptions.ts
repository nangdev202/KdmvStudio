import type { CaptionWord, TimelineClipState } from '../types/editor';
import type { KhmerCaptionSegment } from '../types/captionsPipeline';
import { speedOf } from './trim';

const KHMER_CHAR = /[\u1780-\u17FF]/;

export type CaptionQcCode =
  | 'cps-high'
  | 'duration-short'
  | 'duration-long'
  | 'overlap'
  | 'line-break'
  | 'low-confidence'
  | 'clipped-words';

export interface CaptionQcIssue {
  clipId: string;
  code: CaptionQcCode;
  message: string;
  severity: 'warning' | 'error';
  /** Set when the trouble is in the second line of a bilingual caption. */
  field?: 'secondaryText';
}

export interface CaptionQcOptions {
  minDuration?: number;
  maxDuration?: number;
  maxCps?: number;
  maxCharsPerLine?: number;
  /** Minimum ASR confidence (0..1) before flagging a low-confidence warning. Default: 0.45. */
  minConfidence?: number;
}

const COENG = '\u17D2';
/** Vowels, signs, the subscript marker and closing punctuation belong to what is before them. */
const CANNOT_START = /^[\u17B4-\u17D8\u17DD,.!?;:)\]}»”]/;
/** A Khmer syllable (base, subscripts, vowels, signs), or else one character. Intl graphemes split subscripts. */
export const KHMER_CLUSTER = /[\u1780-\u17B3](?:\u17D2[\u1780-\u17B3]|[\u17B4-\u17D1\u17D3\u17DD])*[\u17D4-\u17D8]*|[^\p{M}]\p{M}*|[\s\S]/gu;

const limits = (options: CaptionQcOptions) => ({
  min: options.minDuration ?? 1,
  max: options.maxDuration ?? 7,
  cps: options.maxCps ?? 20,
  width: options.maxCharsPerLine ?? 42,
});

const readingLength = (text: string) => {
  const joined = text.replace(/\\N|\r?\n/g, '');
  return Array.from(new Intl.Segmenter('km', { granularity: 'grapheme' }).segment(joined)).length;
};

/**
 * Finds subtitle timing and Khmer line layout issues without changing the source captions.
 * Both lines of a bilingual caption are checked, since either may be shown or spoken.
 */
export function inspectCaptionQc(captions: TimelineClipState[], options: CaptionQcOptions = {}): CaptionQcIssue[] {
  const { min, max, cps, width } = limits(options);
  const sorted = [...captions].filter((c) => c.type === 'text').sort((a, b) => a.startTime - b.startTime);
  const issues: CaptionQcIssue[] = [];
  sorted.forEach((c, i) => {
    const duration = Math.max(0, c.duration);
    const label = c.name.slice(0, 24);
    const add = (code: CaptionQcIssue['code'], message: string, severity: CaptionQcIssue['severity'], field?: CaptionQcIssue['field']) =>
      issues.push({ clipId: c.id, code, message: `${label}: ${message}`, severity, ...(field ? { field } : {}) });
    const texts: Array<[string, CaptionQcIssue['field'], string]> = [[c.name, undefined, '']];
    if (c.secondaryText?.trim()) texts.push([c.secondaryText, 'secondaryText', 'second line, ']);

    if (duration < min) add('duration-short', `${duration.toFixed(2)}s is below ${min}s.`, 'warning');
    if (duration > max) add('duration-long', `${duration.toFixed(2)}s exceeds ${max}s.`, 'warning');
    for (const [text, field, where] of texts) {
      const speed = readingLength(text) / duration;
      if (duration > 0 && speed > cps) add('cps-high', `${where}${speed.toFixed(1)} CPS exceeds ${cps}.`, 'warning', field);
    }
    const next = sorted[i + 1];
    if (next && c.startTime + c.duration > next.startTime + 0.01) add('overlap', 'overlaps the next caption.', 'error');
    for (const [text, field, where] of texts) {
      const lines = text.split(/\r?\n|\\N/);
      if (lines.slice(1).some((line) => CANNOT_START.test(line)) || lines.slice(0, -1).some((line) => line.endsWith(COENG)))
        add('line-break', `${where}a line break splits a Khmer syllable.`, 'error', field);
      else if (lines.some((line) => [...line].length > width))
        add('line-break', `${where}add a Khmer-safe line break at about ${width} characters.`, 'warning', field);
    }
    const minConf = options.minConfidence ?? 0.45;
    if (typeof c.asrConfidence === 'number' && c.asrConfidence < minConf) {
      add('low-confidence', `low transcription confidence (${Math.round(c.asrConfidence * 100)}%) — verify wording.`, 'warning');
    }
    if (c.captionWords?.length) {
      const clipEnd = c.startTime + duration;
      const outOfBounds = c.captionWords.some((w) => w.start < c.startTime - 0.02 || w.end > clipEnd + 0.02);
      const squashedEdge = [c.captionWords[0], c.captionWords[c.captionWords.length - 1]].some(
        (w) => w && readingLength(w.word.trim()) >= 2 && w.end - w.start < 0.045
      );
      if (outOfBounds || squashedEdge) {
        add('clipped-words', 'word timing is clipped at caption boundary.', 'warning');
      }
    }
  });
  return issues;
}

/**
 * Fixes what can be fixed without changing a word or moving a start time: Khmer-safe line breaks, trimming
 * a caption that runs into the next one, and lengthening a short or fast caption into the free time after it.
 * Anything that needs the text rewritten or the caption split is left for the user.
 */
export function fixCaptionQc(captions: TimelineClipState[], options: CaptionQcOptions & { ids?: ReadonlySet<string> } = {}) {
  const { min, max, cps, width } = limits(options);
  const broken = inspectCaptionQc(captions, options).filter((i) => i.code === 'line-break');
  const sorted = [...captions].filter((c) => c.type === 'text').sort((a, b) => a.startTime - b.startTime);
  const patches = new Map<string, Partial<TimelineClipState>>();
  sorted.forEach((c, i) => {
    if (options.ids && !options.ids.has(c.id)) return;
    const patch: Partial<TimelineClipState> = {};
    for (const issue of broken.filter((b) => b.clipId === c.id)) {
      const field = issue.field ?? 'name';
      const text = khmerSafeLineBreaks((c[field] ?? '').replace(/\\N/g, '\n'), width);
      if (text !== c[field]) patch[field] = text;
    }

    const nextStart = sorted[i + 1]?.startTime ?? Infinity;
    const longest = Math.max(readingLength(c.name), readingLength(c.secondaryText ?? ''));
    let duration = c.duration;
    if (c.startTime + duration > nextStart + 0.01) {
      const trimmed = nextStart - c.startTime;
      // not if it would leave the caption too short to read, or make it too fast
      if (trimmed >= min && (longest / trimmed <= cps || longest / duration > cps)) duration = trimmed;
    } else {
      const lastWordEnd = c.captionWords?.length ? Math.max(...c.captionWords.map((w) => w.end)) - c.startTime : 0;
      const wanted = Math.min(max, Math.max(min, longest / cps, lastWordEnd));
      // rounded up to the millisecond, so the lengthened caption passes the check
      if (wanted > duration) duration = Math.max(duration, Math.min(Math.ceil(wanted * 1000) / 1000, nextStart - c.startTime));
    }
    if (Math.abs(duration - c.duration) > 1e-6) {
      const end = c.startTime + duration;
      patch.duration = duration;
      patch.outPoint = c.inPoint + duration;
      if (c.captionWords) patch.captionWords = c.captionWords.map((w) => ({ ...w, start: Math.min(w.start, end), end: Math.min(w.end, end) }));
    }
    if (Object.keys(patch).length) patches.set(c.id, patch);
  });
  const fixed = captions.map((c) => (patches.has(c.id) ? { ...c, ...patches.get(c.id) } : c));
  return { captions: fixed, patches, remaining: inspectCaptionQc(fixed, options) };
}

/** Breaks text between Khmer words, never inside a syllable. A word longer than a line is cut between syllables. */
export function khmerSafeLineBreaks(text: string, maxChars = 42): string {
  // a break that is already there must not turn into a space inside Khmer text
  const clean=text.replace(/([\u1780-\u17FF])\r?\n(?=[\u1780-\u17FF])/g,'$1').replace(/\s+/g,' ').trim(); if(!clean || [...clean].length<=maxChars) return clean;
  let tokens:string[]=[];
  if(typeof Intl!=='undefined' && 'Segmenter' in Intl) tokens=Array.from(new Intl.Segmenter('km',{granularity:'word'}).segment(clean),s=>s.segment).filter(Boolean);
  if(!tokens.length) tokens=clean.match(KHMER_CLUSTER) ?? [];
  const units:string[]=[];
  for(const token of tokens){
    const last=units.length-1;
    if(last>=0 && (CANNOT_START.test(token) || units[last].endsWith(COENG))) units[last]+=token; else units.push(token);
  }
  const pieces=units.flatMap(u=>[...u].length>maxChars ? u.match(KHMER_CLUSTER) ?? [u] : [u]);
  const lines:string[]=[]; let line='';
  for(const token of pieces){ if(line && [...line+token].length>maxChars){lines.push(line.trim());line='';} line+=token; }
  if(line) lines.push(line.trim()); return lines.join('\n');
}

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
  const noSpaceScript = /[\u1780-\u17FF\u0E00-\u0E7F\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/;

  return segments
    .filter((s) => s.text.trim() && s.endSec > from + 0.01 && s.startSec < to - 0.01)
    .flatMap((s) => {
      const normalizedWords = ((s.words ?? []) as unknown as Array<{
        word?: string;
        text?: string;
        start?: number;
        end?: number;
        startSec?: number;
        endSec?: number;
      }>)
        .map((w) => ({
          word: String(w.word ?? w.text ?? '').trim(),
          startSec: Number(w.start ?? w.startSec ?? s.startSec),
          endSec: Number(w.end ?? w.endSec ?? s.endSec),
        }))
        .filter((w) => w.word && !Number.isNaN(w.startSec) && !Number.isNaN(w.endSec));

      const inRangeWords = normalizedWords.filter((w) => w.endSec > from + 0.005 && w.startSec < to - 0.005);
      // If a multi-word segment straddles clip.inPoint or clip.outPoint, keep only the words spoken inside [from, to]
      const straddlesTrim =
        normalizedWords.length > 1 &&
        inRangeWords.length < normalizedWords.length &&
        (s.startSec < from - 0.05 || s.endSec > to + 0.05);
      if (normalizedWords.length > 1 && inRangeWords.length === 0) return [];

      const effStartSec = straddlesTrim ? Math.max(from, inRangeWords[0].startSec) : s.startSec;
      const effEndSec = straddlesTrim ? Math.min(to, inRangeWords[inRangeWords.length - 1].endSec) : s.endSec;
      const startTime = at(effStartSec);
      const duration = Math.max(0.3, at(effEndSec) - startTime);

      const rawWords: CaptionWord[] = inRangeWords.map((w) => ({
        word: w.word,
        start: at(w.startSec),
        end: Math.max(at(w.startSec) + 0.02, at(w.endSec)),
      }));

      const cleanText = straddlesTrim
        ? inRangeWords
            .map((w) => w.word)
            .join(noSpaceScript.test(s.text) ? '' : ' ')
            .trim()
        : s.text.trim();
      if (!cleanText) return [];

      // If Khmer segment came back as one giant token without spaces, segment it for smooth word karaoke
      const words =
        KHMER_CHAR.test(cleanText) && rawWords.length <= 1
          ? segmentKhmerWords(cleanText, startTime, startTime + duration)
          : rawWords;

      return [
        {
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
          speakerId: s.speakerId,
          detectedGender: s.gender,
          genderConfidence: s.genderConfidence,
          speakerPitchHz: s.pitchHz,
          asrConfidence: s.confidence,
        },
      ];
    });
}
