// Where a moment of a source video is on the timeline, after its clips were moved, trimmed, split or re-timed.
import type { TimelineClipState } from '../types/editor';
import { speedOf } from './trim';

/** The timeline's pieces of one video file, in playing order. Freeze frames and reversed pieces carry no speech. */
export const videoPieces = (clips: TimelineClipState[], src: string) =>
  clips.filter((c) => c.type === 'video' && c.src === src && !c.freeze && !c.reversed).sort((a, b) => a.startTime - b.startTime);

/**
 * Where [start, end] of the source file plays. Unchanged when the file is not on the timeline; null when that part
 * was cut away.
 */
export function onTimeline(pieces: TimelineClipState[], start: number, end: number): { startTime: number; duration: number } | null {
  if (!pieces.length) return { startTime: start, duration: end - start };
  let best: { startTime: number; duration: number } | null = null;
  for (const piece of pieces) {
    const speed = speedOf(piece);
    const from = Math.max(start, piece.inPoint);
    const to = Math.min(end, piece.inPoint + piece.duration * speed);
    const duration = (to - from) / speed;
    if (duration > 0.05 && duration > (best?.duration ?? 0)) {
      best = { startTime: piece.startTime + (from - piece.inPoint) / speed, duration };
    }
  }
  return best;
}

/** How a sound file as long as the source (the dub, the music) is laid out so it follows the video's pieces. */
export function followPieces(pieces: TimelineClipState[], sourceDuration: number) {
  if (!pieces.length) return [{ startTime: 0, duration: sourceDuration, inPoint: 0, outPoint: sourceDuration, speed: 1 }];
  return pieces.flatMap((piece) => {
    const speed = speedOf(piece);
    const outPoint = Math.min(sourceDuration, piece.inPoint + piece.duration * speed);
    if (outPoint - piece.inPoint <= 0.05) return [];
    return [{ startTime: piece.startTime, duration: (outPoint - piece.inPoint) / speed, inPoint: piece.inPoint, outPoint, speed }];
  });
}
