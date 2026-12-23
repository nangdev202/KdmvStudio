import type { ProjectState } from '../types/projectFile';
import type { TimelineClipState, CaptionWord } from '../types/editor';
import { fontForLine, wordLines } from './captionEdit';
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
      let body = assText(c.name);
      if (style?.karaokeHighlight && words.length) {
        body = wordLines(c.name, words)
          .map((line) =>
            line.map((w) => `{\\kf${Math.max(1, Math.round((w.end - w.start) * 100))}}${assText(w.word)}`).join(' ')
          )
          .join('\\N');
      }
      const look = `\\an5\\fs${Math.round((style?.fontSize ?? 42) * 1.25)}\\fn${fontFor(c)}${
        style?.karaokeHighlight
          ? `\\c${hexToAssColor('#00C4CC')}\\2c${hexToAssColor(style.color ?? '#F4F4F6')}`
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
  options: { defaultFontName?: string; karaokeHighlight?: boolean } = {}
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
          karaokeHighlight: options.karaokeHighlight ?? c.textStyle?.karaokeHighlight,
        },
      })),
  });
}
