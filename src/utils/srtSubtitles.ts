import type { DetectedGender } from '../types/audioGen';
import { hasKhmer } from './captionEdit';

const stamp = (seconds: number) => {
  const ms = Math.max(0, Math.round(seconds * 1000));
  return `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}:${String(
    Math.floor(ms / 1000) % 60
  ).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
};

export interface SrtExportClip {
  startTime: number;
  duration: number;
  name: string;
  secondaryText?: string;
  speakerId?: string;
  detectedGender?: DetectedGender;
  gender?: DetectedGender;
}

export interface SrtExportOptions {
  /** Include `[SPEAKER_XX]` / `[SPEAKER_XX:gender]` prefix when `speakerId` is present. Default: true. */
  includeSpeakers?: boolean;
}

// a blank line would end the cue early
const cueLines = (c: { name: string; secondaryText?: string }) =>
  [c.name, c.secondaryText ?? ''].join('\n').split(/\r?\n/).filter((line) => line.trim());

function formatSpeakerPrefix(c: SrtExportClip, includeSpeakers: boolean): string {
  if (!includeSpeakers) return '';
  const speaker = (c.speakerId ?? '').replace(/[\[\]\r\n]/g, '').trim();
  if (!speaker) return '';
  const gender = c.detectedGender ?? c.gender;
  const tag = gender && gender !== 'unknown' ? `[${speaker}:${gender}]` : `[${speaker}]`;
  // Trailing ASCII space isolates the ASCII bracket from Khmer consonant/vowel clusters for Kantumruy Pro shaping
  return `${tag} `;
}

export function generateSrtSubtitles(clips: SrtExportClip[], options: SrtExportOptions = {}): string {
  const includeSpeakers = options.includeSpeakers !== false;
  return clips
    .filter((c) => cueLines(c).length > 0)
    .sort((a, b) => a.startTime - b.startTime)
    .map((c, i) => {
      const lines = cueLines(c);
      const prefix = formatSpeakerPrefix(c, includeSpeakers);
      const first = `${prefix}${lines[0]}`;
      const body = [first, ...lines.slice(1)].join('\n');
      return `${i + 1}\n${stamp(c.startTime)} --> ${stamp(c.startTime + c.duration)}\n${body}\n`;
    })
    .join('\n');
}

export interface SrtCue {
  start: number;
  end: number;
  text: string;
  secondaryText?: string;
  speakerId?: string;
  gender?: DetectedGender;
}

const TIMING = /(\d+):(\d{1,2}):(\d{1,2})[,.](\d{1,3})\s*-->\s*(\d+):(\d{1,2}):(\d{1,2})[,.](\d{1,3})/;
const seconds = (h: string, m: string, s: string, ms: string) => +h * 3600 + +m * 60 + +s + +ms.padEnd(3, '0') / 1000;

const SPEAKER_PREFIX_RE =
  /^\[(?:((?:SPEAKER|Speaker|SPK|CHAR)[_\- ]?[A-Za-z0-9]+)(?:\s*:\s*(male|female|child|unknown))?|([A-Za-z0-9_\- ]{1,28})\s*:\s*(male|female|child|unknown))\]\s*(.*)$/;

function extractSpeakerTag(body: string[]): {
  cleanedBody: string[];
  speakerId?: string;
  gender?: DetectedGender;
} {
  if (!body.length) return { cleanedBody: body };
  const match = body[0].match(SPEAKER_PREFIX_RE);
  if (!match) return { cleanedBody: body };
  const speakerId = (match[1] || match[3] || '').trim() || undefined;
  const rawGender = (match[2] || match[4] || '').toLowerCase();
  const gender =
    rawGender === 'male' || rawGender === 'female' || rawGender === 'child' || rawGender === 'unknown'
      ? (rawGender as DetectedGender)
      : undefined;
  const restFirst = (match[5] ?? '').trim();
  const cleanedBody = restFirst ? [restFirst, ...body.slice(1)] : body.slice(1);
  return { cleanedBody, speakerId, gender };
}

/** Reads .srt text. A cue with Khmer lines and other lines becomes one bilingual cue, preserving any `[SPEAKER_XX]` metadata. */
export function parseSrt(content: string): SrtCue[] {
  const lines = content.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  const at = lines.flatMap((line, i) => (TIMING.test(line) ? [i] : []));
  return at.flatMap((index, n) => {
    const time = lines[index].match(TIMING)!;
    let body = lines.slice(index + 1, at[n + 1] ?? lines.length);
    // the next cue's number belongs to it, not to this text
    if (n + 1 < at.length && /^\s*\d+\s*$/.test(body[body.length - 1] ?? '')) body = body.slice(0, -1);
    body = body.map((line) => line.replace(/<\/?[a-z][^>]*>|\{\\[^}]*\}/gi, '').trim()).filter(Boolean);
    const start = seconds(time[1], time[2], time[3], time[4]);
    const end = seconds(time[5], time[6], time[7], time[8]);
    const { cleanedBody, speakerId, gender } = extractSpeakerTag(body);
    if (!cleanedBody.length || end <= start) return [];

    const meta: Partial<SrtCue> = {
      ...(speakerId ? { speakerId } : {}),
      ...(gender ? { gender } : {}),
    };

    const khmer = cleanedBody.filter(hasKhmer);
    const other = cleanedBody.filter((line) => !hasKhmer(line));
    // only a block of one script followed by a block of the other counts as two languages
    const flips = cleanedBody.filter((line, i) => i && hasKhmer(line) !== hasKhmer(cleanedBody[i - 1])).length;
    if (flips !== 1 || !other.some((line) => /\p{L}/u.test(line))) {
      return [{ start, end, text: cleanedBody.join('\n'), ...meta }];
    }
    const first = hasKhmer(cleanedBody[0]) ? khmer : other;
    return [
      {
        start,
        end,
        text: first.join('\n'),
        secondaryText: (first === khmer ? other : khmer).join('\n'),
        ...meta,
      },
    ];
  });
}

/** Decodes an .srt file as UTF-8, or UTF-16 when it says so with a byte order mark. */
export function decodeSrt(bytes: ArrayBuffer) {
  const [a, b] = new Uint8Array(bytes);
  const encoding = a === 0xff && b === 0xfe ? 'utf-16le' : a === 0xfe && b === 0xff ? 'utf-16be' : 'utf-8';
  return new TextDecoder(encoding, { fatal: true }).decode(bytes);
}
