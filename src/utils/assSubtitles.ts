import type { ProjectState } from '../types/projectFile';
import type { TimelineClipState, CaptionWord } from '../types/editor';
import { fontForLine, wordLines } from './captionEdit';
import { khmerSafeLineBreaks } from './khmerCaptions';
import { buildAssAnimationTags } from './textAnimations';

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

const fontFor = (clip: TimelineClipState) =>
  clip.secondaryText ? fontForLine(clip.name, clip.textStyle?.fontFamily) : clip.textStyle?.fontFamily ?? 'Kantumruy Pro';

const secondLine = (c: TimelineClipState) => {
  if (!c.secondaryText || (c as any).bilingual?.enabled === false) return '';
  const color = hexToAssColor((c as any).bilingual?.color ?? c.textStyle?.secondaryColor ?? '#00C4CC');
  const ratio = (c as any).bilingual?.scaleRatio ?? 0.8;
  return `\\N{\\k0\\fnInter\\fs${Math.round((c.textStyle?.fontSize ?? 42) * 1.25 * ratio)}\\1c${color}\\2c${color}}${assText(
    c.secondaryText
  )}`;
};

const isKhmer = (value: string) => /[\u1780-\u17FF]/.test(value);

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
  return text.split('\n').map((line) => (isKhmer(line) && [...line].length > max ? khmerSafeLineBreaks(line, max) : line)).join('\n');
}

export function buildAssSubtitles(project: ProjectState) {
  const resolution = (project as any).resolution ?? { width: 1920, height: 1080 };
  const clips = project.clips.filter((c) => c.type === 'text');
  const header = `[Script Info]\nScriptType: v4.00+\nPlayResX: ${resolution.width}\nPlayResY: ${resolution.height}\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Kantumruy Pro,42,${hexToAssColor('#F4F4F6')},${hexToAssColor('#00C4CC')},${hexToAssColor('#0F0F12')},${hexToAssColor('#222228')},0,0,0,0,100,100,0,0,1,2,1,2,30,30,30,1\nStyle: Pill,Kantumruy Pro,42,${hexToAssColor('#F4F4F6')},${hexToAssColor('#00C4CC')},${hexToAssColor('#222228')},${hexToAssColor('#222228')},0,0,0,0,100,100,0,0,3,10,0,2,30,30,30,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`;
  const events = clips
    .map((c) => {
      const style = c.textStyle;
      const words = ((c as any).words ?? c.captionWords ?? []) as CaptionWord[];
      const start = c.startTime;
      const end = c.startTime + c.duration;
      const text = fitted(c.name, style?.fontSize ?? 42, resolution.width);
      let body = assText(text);
      if ((c as any).highlightMode === 'segment' && style?.karaokeHighlight) {
        body = `{\\kf${Math.max(1,Math.round(c.duration*100))}}${assText(text)}`;
      } else if (style?.karaokeHighlight && words.length) {
        body = karaokeBody(text, (c as any).highlightMode === 'phrase' ? phrases(words) : words, start, end);
      }
      const look = `\\an5\\fs${Math.round((style?.fontSize ?? 42) * 1.25)}\\fn${fontFor(c)}${
        style?.karaokeHighlight
          ? `\\c${hexToAssColor((c as any).highlightColor ?? '#00C4CC')}\\2c${hexToAssColor(style.color ?? '#F4F4F6')}`
          : style?.color
          ? `\\c${hexToAssColor(style.color)}`
          : ''
      }\\bord${style?.backgroundPill ? 10 : style?.stroke ?? 2}\\shad${
        style?.backgroundPill || style?.dropShadow === false ? 0 : 2
      }`;
      const posX = Math.round(resolution.width / 2 + c.transform.x);
      const posY = Math.round(resolution.height / 2 + c.transform.y);
      const anim = buildAssAnimationTags(style, c.duration, posX, posY);
      return `Dialogue: 0,${formatAssTime(start)},${formatAssTime(end)},${
        style?.backgroundPill ? 'Pill' : 'Default'
      },,0,0,0,,{${look}${anim}}${body}${secondLine(c)}`;
    })
    .join('\n');
  return `${header}\n${events}\n`;
}

export function buildAssFilterArg(assFilePath: string, fontsDir?: string) {
  const esc = (p: string) => p.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");
  return `ass='${esc(assFilePath)}'${fontsDir ? `:fontsdir='${esc(fontsDir)}'` : ''}`;
}

export function generateAssSubtitles(
  project: any,
  options: { defaultFontName?: string; karaokeHighlight?: boolean; highlightMode?: 'word'|'phrase'|'segment'|'none'; highlightColor?: string } = {}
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
          karaokeHighlight: options.highlightMode ? options.highlightMode !== 'none' : options.karaokeHighlight ?? c.textStyle?.karaokeHighlight,
        },
        highlightMode: options.highlightMode,
        highlightColor: options.highlightColor,
      })),
  });
}
