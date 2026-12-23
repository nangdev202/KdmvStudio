/** Ripple and roll trims. Both work from the clips as they were when the drag began. */
import type { TimelineClipState } from '../types/editor';
import { neighbours, trimClip, type Edge } from './trim';

export type TrimMode = 'normal' | 'ripple' | 'roll';

/**
 * Ripple: the clip gets longer or shorter and everything after it on its track moves along, so no gap opens.
 * Trimming the start changes what the clip shows from, while its place on the timeline stays.
 */
export function rippleTrim(base: TimelineClipState[], original: TimelineClipState, edge: Edge, time: number, sourceLength: number): TimelineClipState[] {
  const end = original.startTime + original.duration;
  // neighbours do not limit a ripple: they move out of the way
  let next = trimClip(original, edge, time, { sourceLength });
  if (edge === 'start') next = { ...next, startTime: original.startTime };
  const by = next.duration - original.duration;
  return base.map((c) => {
    if (c.id === original.id) return next;
    return c.trackId === original.trackId && c.startTime >= end - 0.001 ? { ...c, startTime: c.startTime + by } : c;
  });
}

/**
 * Roll: moves the cut between two touching clips; one gets longer as the other gets shorter, and nothing else moves.
 * Without a touching neighbour on that side it is an ordinary trim.
 */
export function rollTrim(
  base: TimelineClipState[],
  original: TimelineClipState,
  edge: Edge,
  time: number,
  lengthOf: (clip: TimelineClipState) => number
): TimelineClipState[] {
  const cut = edge === 'start' ? original.startTime : original.startTime + original.duration;
  const other = base.find(
    (c) => c.id !== original.id && c.trackId === original.trackId && Math.abs((edge === 'start' ? c.startTime + c.duration : c.startTime) - cut) < 0.05
  );
  if (!other) {
    const next = trimClip(original, edge, time, { sourceLength: lengthOf(original), ...neighbours(base, original) });
    return base.map((c) => (c.id === original.id ? next : c));
  }
  const [left, right] = edge === 'end' ? [original, other] : [other, original];
  // each side says how far the cut may go; the tighter one wins
  const byLeft = trimClip(left, 'end', time, { sourceLength: lengthOf(left) });
  const at = trimClip(right, 'start', byLeft.startTime + byLeft.duration, { sourceLength: lengthOf(right) }).startTime;
  const nextLeft = trimClip(left, 'end', at, { sourceLength: lengthOf(left) });
  const nextRight = trimClip(right, 'start', at, { sourceLength: lengthOf(right) });
  return base.map((c) => (c.id === left.id ? nextLeft : c.id === right.id ? nextRight : c));
}
