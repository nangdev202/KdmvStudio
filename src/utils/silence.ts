interface Timed { startSec: number; endSec: number }

/**
 * Pulls each segment's edges in to the sound inside it, so captions do not hang over silence.
 * A segment with no sound found under it is left as it was.
 */
export function trimToSound<T extends Timed & { words?: unknown }>(segments: T[], sound: [number, number][]): T[] {
  return segments.map((segment) => {
    const inside = sound.filter(([a, b]) => b > segment.startSec && a < segment.endSec);
    if (!inside.length) return segment;
    const startSec = Math.max(segment.startSec, inside[0][0]);
    const endSec = Math.min(segment.endSec, inside[inside.length - 1][1]);
    const clamp = (t: number) => Math.max(startSec, Math.min(endSec, t));
    const words = Array.isArray(segment.words)
      ? (segment.words as Timed[]).map((w) => ({ ...w, startSec: clamp(w.startSec), endSec: clamp(w.endSec) }))
      : segment.words;
    return { ...segment, startSec, endSec, words };
  });
}

/** The parts of a recording worth keeping, in seconds: everything louder than `threshold`, with a little room around it. */
export function findSound(samples: Float32Array, rate: number, { threshold = 0.02, minSilence = 0.5, pad = 0.12 } = {}): [number, number][] {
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
