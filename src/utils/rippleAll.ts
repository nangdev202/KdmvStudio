/** Ripple edits that move every unlocked track together, so captions and voiceover stay with their picture. */
import type { TimelineClipState, TimelineMarker } from '../types/editor';
import { shiftClip } from './captionEdit';
import { MIN_CLIP, trimClip, type Edge } from './trim';
import { rippleTrim } from './trimModes';

const EPS = 0.001;
const endOf = (c: TimelineClipState) => c.startTime + c.duration;
// a huge length, not Infinity, which would mean "no source" and leave the in-point where it was
const source = { sourceLength: Number.MAX_SAFE_INTEGER };

/** Trims one side and drops the caption words that fell outside. */
function cut(clip: TimelineClipState, edge: Edge, time: number): TimelineClipState {
  const next = trimClip(clip, edge, time, source);
  return next.captionWords ? { ...next, captionWords: next.captionWords.filter((w) => w.start < endOf(next) - EPS && w.end > next.startTime + EPS) } : next;
}

/** What is left of one clip once `from`–`to` is taken out of the timeline. */
function without(clip: TimelineClipState, from: number, to: number, newId: () => string): TimelineClipState[] {
  const length = to - from;
  if (endOf(clip) <= from + EPS) return [clip];
  if (clip.startTime >= to - EPS) return [shiftClip(clip, -length)];
  const pieces: TimelineClipState[] = [];
  const head = from - clip.startTime >= MIN_CLIP - EPS;
  if (head) pieces.push({ ...cut(clip, 'end', from), transitions: clip.transitions?.filter((t) => t.clipBId === clip.id) });
  if (endOf(clip) - to >= MIN_CLIP - EPS) {
    const tail = shiftClip(cut(clip, 'start', to), -length);
    // the second half of a clip cut through the middle is a new clip, linked to the other second halves
    pieces.push(head ? { ...tail, id: newId(), groupId: tail.groupId && `${tail.groupId}-after`, transitions: undefined } : tail);
  }
  return pieces;
}

export function removeRange(
  clips: TimelineClipState[],
  from: number,
  to: number,
  locked: ReadonlySet<string>,
  newId: () => string = () => crypto.randomUUID()
): TimelineClipState[] {
  if (to - from < EPS) return clips;
  return clips.flatMap((c) => (locked.has(c.trackId) ? [c] : without(c, from, to, newId)));
}

export function removeMarkerRange(markers: TimelineMarker[], from: number, to: number): TimelineMarker[] {
  return markers.filter((m) => m.time <= from + EPS || m.time >= to - EPS).map((m) => (m.time >= to - EPS ? { ...m, time: m.time - (to - from) } : m));
}

/** A ripple trim drag, seen from all tracks: shortening takes the time out everywhere, lengthening opens it everywhere. */
export function rippleTrimAll(
  base: TimelineClipState[],
  original: TimelineClipState,
  edge: Edge,
  time: number,
  sourceLength: number,
  locked: ReadonlySet<string>
): TimelineClipState[] {
  const next = rippleTrim(base, original, edge, time, sourceLength).find((c) => c.id === original.id)!;
  const by = next.duration - original.duration;
  const end = endOf(original);
  const [from, to] = edge === 'end' ? [end + by, end] : [original.startTime, original.startTime - by];
  return base.flatMap((c) => {
    if (c.id === original.id) return [next];
    if (locked.has(c.trackId)) return [c];
    if (by < 0) return without(c, from, to, () => crypto.randomUUID());
    return [c.startTime >= end - EPS ? shiftClip(c, by) : c];
  });
}

/**
 * Closes the gaps on one track and moves the other tracks by the same amounts.
 * Nothing is cut or deleted: a clip that sat inside a gap moves to where the gap was.
 */
export function closeGapsAll(clips: TimelineClipState[], trackId: string, locked: ReadonlySet<string>): TimelineClipState[] {
  const gaps: [number, number][] = [];
  let cursor = 0;
  for (const c of clips.filter((c) => c.trackId === trackId).sort((a, b) => a.startTime - b.startTime)) {
    if (c.startTime > cursor + EPS) gaps.push([cursor, c.startTime]);
    cursor = Math.max(cursor, endOf(c));
  }
  if (!gaps.length) return clips;
  return clips.map((c) => {
    if (locked.has(c.trackId)) return c;
    const by = gaps.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(c.startTime, b) - a), 0);
    return shiftClip(c, -by);
  });
}
