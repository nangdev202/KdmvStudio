import type { DetectedGender } from '../types/audioGen';
import type { ProjectState } from '../types/projectFile';
import type { TimelineClipState, CaptionWord } from '../types/editor';
import { fontForLine, wordLines } from './captionEdit';
import { khmerSafeLineBreaks } from './khmerCaptions';
import { buildAssAnimationTags } from './textAnimations';
import { boxColor, DEFAULT_BOX_PADDING, DEFAULT_HIGHLIGHT_COLOR, DEFAULT_OUTLINE_COLOR } from './captionLayout';

export const hexToAssColor = (hex: string) => {
  const h = hex.replace('#', '');
  const r = h.slice(0, 2),
    g = h.slice(2, 4),
    b = h.slice(4, 6);
  return `&H00${b}${g}${r}&`.toUpperCase();
};

const assText = (value: string) =>
  value
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/\r?\n/g, '\\N');

export const formatAssTime = (seconds: number) => {
  const cs = Math.max(0, Math.round(seconds * 100));
  return `${Math.floor(cs / 360000)}:${String(Math.floor(cs / 6000) % 60).padStart(2, '0')}:${String(
    Math.floor(cs / 100) % 60
  ).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
};

const isKhmer = (value: string) => /[\u1780-\u17FF]/.test(value);

// Guarantees Khmer primary text always uses Kantumruy Pro (or chosen Khmer font), never falling back to Latin-only Inter
const fontFor = (clip: TimelineClipState) =>
  isKhmer(clip.name) || clip.secondaryText
    ? fontForLine(clip.name, clip.textStyle?.fontFamily)
    : clip.textStyle?.fontFamily ?? 'Kantumruy Pro';

const secondLine = (c: TimelineClipState) => {
  if (!c.secondaryText || (c as any).bilingual?.enabled === false) return '';
  const color = hexToAssColor((c as any).bilingual?.color ?? c.textStyle?.secondaryColor ?? '#00C4CC');
  const ratio = (c as any).bilingual?.scaleRatio ?? 0.8;
  const font = isKhmer(c.secondaryText) ? fontForLine(c.secondaryText, c.textStyle?.fontFamily) : 'Inter';
  return `\\N{\\k0\\fn${font}\\fs${Math.round((c.textStyle?.fontSize ?? 42) * 1.25 * ratio)}\\1c${color}\\2c${color}}${assText(
    c.secondaryText
  )}`;
};

/** Sanitizes speaker/character ID for the standard ASS `Name` (Actor) field without commas or newlines. */
function assActorField(clip: TimelineClipState): string {
  return (clip.speakerId ?? '').replace(/[,\r\n]/g, ' ').trim();
}

/** Encodes non-rendered speaker gender/confidence metadata in the ASS `Effect` column (ignored by libass drawing). */
function assMetadataEffect(clip: TimelineClipState): string {
  const gender = clip.detectedGender ?? ((clip as any).gender as DetectedGender | undefined);
  const parts: string[] = [];
  if (gender) parts.push(`gender=${String(gender).replace(/[,;\r\n]/g, '')}`);
  if (typeof clip.genderConfidence === 'number' && Number.isFinite(clip.genderConfidence)) {
    parts.push(`conf=${clip.genderConfidence.toFixed(2)}`);
  }
  return parts.join(';');
}

function buildSpeakerInfoComments(clips: TimelineClipState[]): string {
  const bySpeaker = new Map<string, { gender?: string; confidence?: number }>();
  for (const c of clips) {
    const sp = assActorField(c);
    if (!sp || bySpeaker.has(sp)) continue;
    bySpeaker.set(sp, {
      gender: c.detectedGender ?? ((c as any).gender as string | undefined),
      confidence: c.genderConfidence,
    });
  }
  if (!bySpeaker.size) return '';
  const lines = [...bySpeaker.entries()].map(([sp, meta]) => {
    const g = meta.gender ? ` gender=${meta.gender}` : '';
    const cf = typeof meta.confidence === 'number' ? ` confidence=${meta.confidence.toFixed(2)}` : '';
    return `; KdmvSpeaker: ${sp}${g}${cf}`;
  });
  return `\n${lines.join('\n')}`;
}

/** Words that are read together: ended by punctuation, a pause, or four words. */
function phrases(words: CaptionWord[]): CaptionWord[] {
  const out: CaptionWord[] = [];
  let count = 0;
  for (const word of words) {
    const last = out.at(-1);
    if (last && count < 4 && word.start - last.end <= 0.25 && !/[។៕៖.!?…,]$/.test(last.word.trim())) {
      const space = isKhmer(last.word.slice(-1)) && isKhmer(word.word[0] ?? '') ? '' : ' ';
      Object.assign(last, { word: last.word + space + word.word, end: word.end });
      count++;
    } else {
      out.push({ ...word });
      count = 1;
    }
  }
  return out;
}

/** \kf tags for the timed words of one caption, keeping pauses so the highlight does not run ahead. */
function karaokeBody(text: string, words: CaptionWord[], start: number, end: number) {
  // timings from outside the caption are stale, and their gaps would mean nothing
  const timed = words.every((w) => w.start >= start - 0.05 && w.end <= end + 0.05);
  let at = start;
  let read = 0;
  return wordLines(text, words)
    .map((line) =>
      line.reduce((out, w, i) => {
        const found = text.indexOf(w.word, read);
        const between = found < 0 ? ' ' : text.slice(read, found);
        if (found >= 0) read = found + w.word.length;
        const joined = !/\s/.test(between) && isKhmer(w.word[0] ?? '') && isKhmer(line[i - 1]?.word.slice(-1) ?? '');
        const gap = timed ? Math.round((w.start - at) * 100) : 0;
        at = w.end;
        const pause = gap > 0 ? `{\\k${gap}}` : '';
        return `${out}${i && !joined ? ' ' : ''}${pause}{\\kf${Math.max(1, Math.round((w.end - w.start) * 100))}}${assText(w.word)}`;
      }, '')
    )
    .join('\\N');
}

/**
 * libass wraps at spaces, and Khmer has few, so a long Khmer line would run off the frame. Lines that would not fit
 * are broken between words first. Lines that fit, and text without Khmer, are left as written.
 */
function fitted(text: string, fontSize: number, width: number) {
  const max = Math.max(8, Math.floor((width - 80) / (fontSize * 1.25 * 0.6)));
  return text
    .split('\n')
    .map((line) => (isKhmer(line) && [...line].length > max ? khmerSafeLineBreaks(line, max) : line))
    .join('\n');
}

/** \\3c is the outline of plain text, and the whole box of a boxed caption. */
function edgeColor(style: TimelineClipState['textStyle']) {
  if (!style?.backgroundPill) return `\\3c${hexToAssColor(style?.strokeColor ?? DEFAULT_OUTLINE_COLOR)}`;
  const box = boxColor(style);
  const clear = Math.round((1 - box.opacity) * 255).toString(16).padStart(2, '0').toUpperCase();
  return `\\3c${hexToAssColor(box.hex)}\\3a&H${clear}&`;
}

export function buildAssSubtitles(project: ProjectState) {
  const resolution = (project as any).resolution ?? { width: 1920, height: 1080 };
  const clips = project.clips.filter((c) => c.type === 'text');
  const speakerComments = buildSpeakerInfoComments(clips);
  const header = `[Script Info]\nScriptType: v4.00+\nPlayResX: ${resolution.width}\nPlayResY: ${resolution.height}\nScaledBorderAndShadow: yes${speakerComments}\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Kantumruy Pro,42,${hexToAssColor('#F4F4F6')},${hexToAssColor('#00C4CC')},${hexToAssColor('#0F0F12')},${hexToAssColor('#222228')},0,0,0,0,100,100,0,0,1,2,1,2,30,30,30,1\nStyle: Pill,Kantumruy Pro,42,${hexToAssColor('#F4F4F6')},${hexToAssColor('#00C4CC')},${hexToAssColor('#222228')},${hexToAssColor('#222228')},0,0,0,0,100,100,0,0,3,10,0,2,30,30,30,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`;
  const events = clips
    .map((c) => {
      const style = c.textStyle;
      const words = ((c as any).words ?? c.captionWords ?? []) as CaptionWord[];
      const start = c.startTime;
      const end = c.startTime + c.duration;
      const text = fitted(c.name, style?.fontSize ?? 42, resolution.width);
      let body = assText(text);
      if ((c as any).highlightMode === 'segment' && style?.karaokeHighlight) {
        body = `{\\kf${Math.max(1, Math.round(c.duration * 100))}}${assText(text)}`;
      } else if (style?.karaokeHighlight && words.length) {
        body = karaokeBody(text, (c as any).highlightMode === 'phrase' ? phrases(words) : words, start, end);
      }
      const look = `\\an5\\fs${Math.round((style?.fontSize ?? 42) * 1.25)}\\fn${fontFor(c)}${
        style?.karaokeHighlight
          ? `\\c${hexToAssColor((c as any).highlightColor ?? style.highlightColor ?? DEFAULT_HIGHLIGHT_COLOR)}\\2c${hexToAssColor(style.color ?? '#F4F4F6')}`
          : style?.color
          ? `\\c${hexToAssColor(style.color)}`
          : ''
      }${style?.bold ? '\\b1' : ''}${style?.italic ? '\\i1' : ''}${edgeColor(style)}\\bord${
        style?.backgroundPill ? style.boxPadding ?? DEFAULT_BOX_PADDING : style?.stroke ?? 2
      }\\shad${
        style?.backgroundPill || style?.dropShadow === false ? 0 : 2
      }`;
      const posX = Math.round(resolution.width / 2 + c.transform.x);
      const posY = Math.round(resolution.height / 2 + c.transform.y);
      const anim = buildAssAnimationTags(style, c.duration, posX, posY);
      const actor = assActorField(c);
      const effectMeta = assMetadataEffect(c);
      return `Dialogue: 0,${formatAssTime(start)},${formatAssTime(end)},${
        style?.backgroundPill ? 'Pill' : 'Default'
      },${actor},0,0,0,${effectMeta},{${look}${anim}}${body}${secondLine(c)}`;
    })
    .join('\n');
  return `${header}\n${events}\n`;
}

export interface ParsedAssSpeakerEvent {
  start: string;
  end: string;
  style: string;
  speakerId?: string;
  gender?: DetectedGender;
  confidence?: number;
  rawText: string;
}

/** Extracts speaker/character metadata (`Name` actor + `Effect` gender/conf tags) from ASS `Dialogue:` events. */
export function parseAssSpeakerEvents(assContent: string): ParsedAssSpeakerEvent[] {
  const out: ParsedAssSpeakerEvent[] = [];
  for (const line of assContent.split(/\r?\n/)) {
    if (!line.startsWith('Dialogue:')) continue;
    // Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
    const rest = line.slice('Dialogue:'.length).trimStart();
    const parts: string[] = [];
    let cursor = 0;
    for (let field = 0; field < 9; field++) {
      const comma = rest.indexOf(',', cursor);
      if (comma === -1) break;
      parts.push(rest.slice(cursor, comma));
      cursor = comma + 1;
    }
    if (parts.length < 9) continue;
    const rawText = rest.slice(cursor);
    const speakerId = parts[4].trim() || undefined;
    const effect = parts[8].trim();
    let gender: DetectedGender | undefined;
    let confidence: number | undefined;
    for (const kv of effect.split(';')) {
      const [k, v] = kv.split('=').map((s) => s?.trim());
      if (k === 'gender' && (v === 'male' || v === 'female' || v === 'child' || v === 'unknown')) {
        gender = v;
      } else if (k === 'conf' && v && !Number.isNaN(Number(v))) {
        confidence = Number(v);
      }
    }
    out.push({
      start: parts[1],
      end: parts[2],
      style: parts[3],
      ...(speakerId ? { speakerId } : {}),
      ...(gender ? { gender } : {}),
      ...(confidence !== undefined ? { confidence } : {}),
      rawText,
    });
  }
  return out;
}

export function buildAssFilterArg(assFilePath: string, fontsDir?: string) {
  const esc = (p: string) => p.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");
  return `ass='${esc(assFilePath)}'${fontsDir ? `:fontsdir='${esc(fontsDir)}'` : ''}`;
}

export function generateAssSubtitles(
  project: any,
  options: {
    defaultFontName?: string;
    karaokeHighlight?: boolean;
    highlightMode?: 'word' | 'phrase' | 'segment' | 'none';
    highlightColor?: string;
  } = {}
) {
  return buildAssSubtitles({
    ...project,
    clips: project.clips
      .filter((c: any) => c.type === 'text')
      .map((c: any) => ({
        ...c,
        textStyle: {
          ...c.textStyle,
          fontFamily: options.defaultFontName ?? c.textStyle?.fontFamily,
          karaokeHighlight: options.highlightMode
            ? options.highlightMode !== 'none'
            : options.karaokeHighlight ?? c.textStyle?.karaokeHighlight,
        },
        highlightMode: options.highlightMode,
        highlightColor: options.highlightColor,
      })),
  });
}
