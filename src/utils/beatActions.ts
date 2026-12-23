import type { TimelineMarker } from '../types/editor';

export const BEAT_MARKER_COLOR = '#FFB020';

/** Timeline markers for the beats that do not have one yet. */
export function markersFromBeats(
  beats: number[],
  existing: TimelineMarker[],
  newId: () => string = () => crypto.randomUUID()
): TimelineMarker[] {
  return beats
    .filter((time) => !existing.some((m) => Math.abs(m.time - time) < 0.1))
    .map((time) => ({ id: newId(), time, note: 'Beat', color: BEAT_MARKER_COLOR }));
}

/**
 * Where to cut a clip so its pieces change on the beat: every `every`th beat inside it.
 * A cut that would leave a piece shorter than `minPiece` seconds is left out.
 */
export function beatCutPoints(
  clip: { startTime: number; duration: number },
  beats: number[],
  every = 1,
  minPiece = 0.2
): number[] {
  const end = clip.startTime + clip.duration;
  const points: number[] = [];
  let last = clip.startTime;
  beats
    .filter((t) => t > clip.startTime && t < end)
    .sort((a, b) => a - b)
    .forEach((t, i) => {
      if (i % Math.max(1, every)) return;
      if (t - last < minPiece || end - t < minPiece) return;
      points.push(t);
      last = t;
    });
  return points;
}
