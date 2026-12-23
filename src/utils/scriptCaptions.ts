import type { TimelineClipState } from '../types/editor';
import type { TimeRange } from '../types/timeline';
import { splitTtsCaptions } from './audioGenCaptions';
import { hasKhmer } from './captionEdit';
import { speedOf } from './trim';

/** Where someone is talking: the stretches louder than a share of the loud parts. */
export function speechRanges(audio: Float32Array, rate = 16000): TimeRange[] {
  const size = Math.round(rate * 0.03);
  const levels: number[] = [];
  for (let from = 0; from + size <= audio.length; from += size) {
    let sum = 0;
    for (let i = from; i < from + size; i++) sum += audio[i] * audio[i];
    levels.push(Math.sqrt(sum / size));
  }
  const loud = [...levels].sort((a, b) => a - b)[Math.floor(levels.length * 0.95)] ?? 0;
  const threshold = Math.max(0.01, loud * 0.12);
  const ranges: TimeRange[] = [];
  levels.forEach((level, i) => {
    if (level < threshold) return;
    const start = (i * size) / rate;
    const end = ((i + 1) * size) / rate;
    const last = ranges.at(-1);
    // a breath between words is not a pause
    if (last && start - last.end < 0.3) last.end = end;
    else ranges.push({ start, end });
  });
  return ranges.filter(r => r.end - r.start >= 0.12);
}

/**
 * Times the lines of a script against the speech in a clip. Each line gets a share of
 * the talking time by its length, and a change of line moves to a pause if one is near.
 * `speech` is in seconds from the start of the clip on the timeline.
 */
export function scriptCaptions(clip: TimelineClipState, script: string, speech: TimeRange[], newId: () => string = () => crypto.randomUUID()): TimelineClipState[] {
  const talk = speech.length ? speech : [{ start: 0, end: clip.duration }];
  const lengths = talk.map(r => r.end - r.start);
  const talking = lengths.reduce((a, b) => a + b, 0);
  // a new line in the script always starts a new caption
  const lines = script.split(/\n+/).flatMap(part => splitTtsCaptions(part, 1).map(c => c.text));
  const letters = lines.reduce((sum, line) => sum + line.length, 0);
  if (!letters) return [];

  /** How far into the talking time each pause falls. */
  const pauses = talk.slice(1).map((next, i) => ({ at: lengths.slice(0, i + 1).reduce((a, b) => a + b, 0), end: talk[i].end, start: next.start }));
  const real = (spoken: number) => {
    let left = spoken;
    for (let i = 0; i < talk.length; i++) {
      if (left <= lengths[i] || i === talk.length - 1) return talk[i].start + Math.min(left, lengths[i]);
      left -= lengths[i];
    }
    return talk[0].start;
  };

  const used = new Set<number>();
  let written = 0;
  let from = talk[0].start;
  return lines.map((line, n) => {
    written += line.length;
    const spoken = (talking * written) / letters;
    let end = n === lines.length - 1 ? talk.at(-1)!.end : real(spoken);
    let next = end;
    const near = pauses.map((p, i) => ({ ...p, i, away: Math.abs(p.at - spoken) })).filter(p => !used.has(p.i) && p.away < 1 && p.end > from).sort((a, b) => a.away - b.away)[0];
    if (near && n < lines.length - 1) { used.add(near.i); end = near.end; next = near.start; }
    const startTime = clip.startTime + from;
    const duration = Math.max(0.3, end - from);
    from = Math.max(next, from + 0.3);
    return {
      id: newId(), trackId: 'text-1', type: 'text' as const, src: '', name: line, startTime, duration, inPoint: 0, outPoint: duration,
      transform: { x: 0, y: 380, scale: 1, rotation: 0, opacity: 1 }, color: '#B85D19', captionLanguage: hasKhmer(line) ? 'km' as const : 'en' as const,
    };
  });
}

/** Speech found in the source file, moved to the clip's own time. */
export const clipSpeech = (clip: TimelineClipState, sourceRanges: TimeRange[]) =>
  sourceRanges.map(r => ({ start: r.start / speedOf(clip), end: Math.min(clip.duration, r.end / speedOf(clip)) })).filter(r => r.end > r.start);
