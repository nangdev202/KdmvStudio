interface Timed {
  startSec: number;
  endSec: number;
}

interface WordSpan {
  start?: number;
  end?: number;
  startSec?: number;
  endSec?: number;
}

export interface TrimToSoundOptions {
  /** When true (High-Recall mode), never trim inward past the outer bounds of Whisper-aligned words. */
  preserveWords?: boolean;
}

function readWordBounds(w: WordSpan): [number, number] | null {
  if (typeof w.start === 'number' && typeof w.end === 'number' && !Number.isNaN(w.start) && !Number.isNaN(w.end)) {
    return [w.start, w.end];
  }
  if (typeof w.startSec === 'number' && typeof w.endSec === 'number' && !Number.isNaN(w.startSec) && !Number.isNaN(w.endSec)) {
    return [w.startSec, w.endSec];
  }
  return null;
}

/**
 * Pulls each segment's edges in to the sound inside it, so captions do not hang over silence.
 * Supports both `{ start, end }` (`CaptionWord`) and `{ startSec, endSec }` word objects without corrupting fields.
 * A segment with no sound found under it is left as it was.
 */
export function trimToSound<T extends Timed & { words?: unknown }>(
  segments: T[],
  sound: [number, number][],
  options: TrimToSoundOptions = {}
): T[] {
  return segments.map((segment) => {
    const inside = sound.filter(([a, b]) => b > segment.startSec && a < segment.endSec);
    if (!inside.length) return segment;
    let startSec = Math.max(segment.startSec, inside[0][0]);
    let endSec = Math.min(segment.endSec, inside[inside.length - 1][1]);

    if (options.preserveWords && Array.isArray(segment.words) && segment.words.length > 0) {
      const bounds = (segment.words as WordSpan[]).map(readWordBounds).filter((b): b is [number, number] => b !== null);
      if (bounds.length > 0) {
        startSec = Math.min(startSec, Math.max(segment.startSec, bounds[0][0]));
        endSec = Math.max(endSec, Math.min(segment.endSec, bounds[bounds.length - 1][1]));
      }
    }
    if (endSec <= startSec) return segment;

    const clamp = (t: number) => Math.max(startSec, Math.min(endSec, t));
    const words = Array.isArray(segment.words)
      ? (segment.words as WordSpan[]).map((w) => {
          const hasStartEnd = typeof w.start === 'number' || typeof w.end === 'number';
          const hasStartEndSec = typeof w.startSec === 'number' || typeof w.endSec === 'number';
          if (hasStartEnd && !hasStartEndSec) {
            const s = clamp(typeof w.start === 'number' ? w.start : startSec);
            const e = Math.max(s, clamp(typeof w.end === 'number' ? w.end : endSec));
            return { ...w, start: s, end: e };
          }
          if (hasStartEndSec && !hasStartEnd) {
            const s = clamp(typeof w.startSec === 'number' ? w.startSec : startSec);
            const e = Math.max(s, clamp(typeof w.endSec === 'number' ? w.endSec : endSec));
            return { ...w, startSec: s, endSec: e };
          }
          if (hasStartEnd && hasStartEndSec) {
            const s1 = clamp(w.start!);
            const e1 = Math.max(s1, clamp(w.end!));
            const s2 = clamp(w.startSec!);
            const e2 = Math.max(s2, clamp(w.endSec!));
            return { ...w, start: s1, end: e1, startSec: s2, endSec: e2 };
          }
          return w;
        })
      : segment.words;
    return { ...segment, startSec, endSec, words };
  });
}

/** The parts of a recording worth keeping, in seconds: everything louder than `threshold`, with a little room around it. */
export function findSound(
  samples: Float32Array,
  rate: number,
  { threshold = 0.008, minSilence = 0.5, pad = 0.12 } = {}
): [number, number][] {
  if (!samples.length || rate <= 0) return [];
  const size = Math.max(1, Math.round(rate * 0.02));
  const loud: [number, number][] = [];
  for (let i = 0; i < samples.length; i += size) {
    let sum = 0;
    const end = Math.min(samples.length, i + size);
    for (let j = i; j < end; j++) sum += samples[j] * samples[j];
    if (Math.sqrt(sum / (end - i)) < threshold) continue;
    const last = loud[loud.length - 1];
    if (last && i / rate - last[1] < minSilence) last[1] = end / rate;
    else loud.push([i / rate, end / rate]);
  }
  const total = samples.length / rate;
  return loud.map(([a, b]) => [Math.max(0, a - pad), Math.min(total, b + pad)] as [number, number]);
}
