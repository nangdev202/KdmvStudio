/** Keyboard editing on the timeline: jumping between cuts, trimming to the playhead and nudging. */
import type { TimelineClipState } from '../types/editor';
import { shiftClip, shiftClips } from './captionEdit';
import { MIN_CLIP, trimClip, type Edge } from './trim';

const EPS = 0.001;
const endOf = (c: TimelineClipState) => c.startTime + c.duration;

/** The times worth stopping at: the start, every clip edge and every marker. */
export function editPoints(clips: TimelineClipState[], markers: number[] = []): number[] {
  return [...new Set([0, ...clips.flatMap((c) => [c.startTime, endOf(c)]), ...markers])].sort((a, b) => a - b);
}

/** The next point before or after `time`; `time` itself when there is none. */
export function jumpPoint(points: number[], time: number, direction: -1 | 1): number {
  // half a frame, so that standing on a cut moves on to the next one
  const step = 1 / 60;
  const found = direction === 1 ? points.find((p) => p > time + step) : [...points].reverse().find((p) => p < time - step);
  return found ?? time;
}

/** Cuts one side of a clip off at `time`. With `ripple`, the clip and the ones after it close the gap. */
export function trimToPlayhead(clips: TimelineClipState[], id: string, edge: Edge, time: number, ripple: boolean): TimelineClipState[] {
  const clip = clips.find((c) => c.id === id);
  if (!clip || clip.compound || time <= clip.startTime + MIN_CLIP || time >= endOf(clip) - MIN_CLIP) return clips;
  // a huge length, not Infinity, which would mean "no source" and leave the in-point where it was
  const trimmed = trimClip(clip, edge, time, { sourceLength: Number.MAX_SAFE_INTEGER });
  if (!ripple) return clips.map((c) => (c.id === id ? trimmed : c));
  const removed = clip.duration - trimmed.duration;
  return clips.map((c) => {
    if (c.id === id) return edge === 'start' ? shiftClip(trimmed, -removed) : trimmed;
    return c.trackId === clip.trackId && c.startTime >= endOf(clip) - EPS ? shiftClip(c, -removed) : c;
  });
}

/** Moves clips together by `delta` seconds, stopping where one would run into a neighbour or time zero. */
export function nudge(clips: TimelineClipState[], ids: ReadonlySet<string>, delta: number): TimelineClipState[] {
  const moving = clips.filter((c) => ids.has(c.id));
  let by = delta;
  for (const clip of moving) {
    for (const other of clips) {
      if (ids.has(other.id) || other.trackId !== clip.trackId) continue;
      if (delta < 0 && endOf(other) <= clip.startTime + EPS) by = Math.max(by, endOf(other) - clip.startTime);
      if (delta > 0 && other.startTime >= endOf(clip) - EPS) by = Math.min(by, other.startTime - endOf(clip));
    }
  }
  if (Math.abs(by) < EPS || Math.sign(by) !== Math.sign(delta)) return clips;
  return shiftClips(clips, ids, by);
}
