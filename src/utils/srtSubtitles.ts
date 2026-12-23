import { hasKhmer } from './captionEdit';

const stamp=(seconds:number)=>{const ms=Math.max(0,Math.round(seconds*1000));return `${String(Math.floor(ms/3600000)).padStart(2,'0')}:${String(Math.floor(ms/60000)%60).padStart(2,'0')}:${String(Math.floor(ms/1000)%60).padStart(2,'0')},${String(ms%1000).padStart(3,'0')}`};
// a blank line would end the cue early
const cueText=(c:{name:string;secondaryText?:string})=>[c.name,c.secondaryText??''].join('\n').split(/\r?\n/).filter(line=>line.trim()).join('\n');
export function generateSrtSubtitles(clips:Array<{startTime:number;duration:number;name:string;secondaryText?:string}>){return clips.filter(c=>cueText(c)).sort((a,b)=>a.startTime-b.startTime).map((c,i)=>`${i+1}\n${stamp(c.startTime)} --> ${stamp(c.startTime+c.duration)}\n${cueText(c)}\n`).join('\n')}

export interface SrtCue { start: number; end: number; text: string; secondaryText?: string; }
const TIMING = /(\d+):(\d{1,2}):(\d{1,2})[,.](\d{1,3})\s*-->\s*(\d+):(\d{1,2}):(\d{1,2})[,.](\d{1,3})/;
const seconds = (h: string, m: string, s: string, ms: string) => +h * 3600 + +m * 60 + +s + +ms.padEnd(3, '0') / 1000;

/** Reads .srt text. A cue with Khmer lines and other lines becomes one bilingual cue. */
export function parseSrt(content: string): SrtCue[] {
  const lines = content.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  const at = lines.flatMap((line, i) => (TIMING.test(line) ? [i] : []));
  return at.flatMap((index, n) => {
    const time = lines[index].match(TIMING)!;
    let body = lines.slice(index + 1, at[n + 1] ?? lines.length);
    // the next cue's number belongs to it, not to this text
    if (n + 1 < at.length && /^\s*\d+\s*$/.test(body[body.length - 1] ?? '')) body = body.slice(0, -1);
    body = body.map(line => line.replace(/<\/?[a-z][^>]*>|\{\\[^}]*\}/gi, '').trim()).filter(Boolean);
    const start = seconds(time[1], time[2], time[3], time[4]);
    const end = seconds(time[5], time[6], time[7], time[8]);
    if (!body.length || end <= start) return [];
    const khmer = body.filter(hasKhmer);
    const other = body.filter(line => !hasKhmer(line));
    // only a block of one script followed by a block of the other counts as two languages
    const flips = body.filter((line, i) => i && hasKhmer(line) !== hasKhmer(body[i - 1])).length;
    if (flips !== 1 || !other.some(line => /\p{L}/u.test(line))) return [{ start, end, text: body.join('\n') }];
    const first = hasKhmer(body[0]) ? khmer : other;
    return [{ start, end, text: first.join('\n'), secondaryText: (first === khmer ? other : khmer).join('\n') }];
  });
}

/** Decodes an .srt file as UTF-8, or UTF-16 when it says so with a byte order mark. */
export function decodeSrt(bytes: ArrayBuffer) {
  const [a, b] = new Uint8Array(bytes);
  const encoding = a === 0xff && b === 0xfe ? 'utf-16le' : a === 0xfe && b === 0xff ? 'utf-16be' : 'utf-8';
  return new TextDecoder(encoding, { fatal: true }).decode(bytes);
}
