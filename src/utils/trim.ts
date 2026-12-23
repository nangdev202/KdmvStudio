import type { TimelineClipState } from '../types/editor';

export type Edge = 'start' | 'end';
export const MIN_CLIP = 0.1;
export const speedOf = (c: TimelineClipState) => Math.max(0.1, Math.min(10, c.speed ?? c.speedConfig?.speed ?? 1));

interface Limits {
  /** Length of the source file in seconds; Infinity for images and text. */
  sourceLength?: number;
  /** Earliest start and latest end the clip may reach (its neighbours on the track). */
  from?: number;
  to?: number;
}

/** Moves one edge of a clip to `time` on the timeline, staying inside the source file and the gap around it. */
export function trimClip(clip: TimelineClipState, edge: Edge, time: number, { sourceLength = Infinity, from = 0, to = Infinity }: Limits = {}): TimelineClipState {
  const speed = speedOf(clip);
  const end = clip.startTime + clip.duration;
  const endless = !!clip.freeze || !Number.isFinite(sourceLength);
  // Unused source on each side of the clip, in timeline seconds. A reversed clip shows the end of its source first.
  const before = endless ? Infinity : clip.inPoint / speed;
  const after = endless ? Infinity : Math.max(0, sourceLength - clip.inPoint - clip.duration * speed) / speed;
  const head = clip.reversed ? after : before;
  const tail = clip.reversed ? before : after;

  let startTime = clip.startTime;
  let duration = clip.duration;
  let inPoint = clip.inPoint;
  let transform = clip.transform;

  if (edge === 'start') {
    startTime = Math.min(end - MIN_CLIP, Math.max(time, from, clip.startTime - head, 0));
    const delta = startTime - clip.startTime;
    duration = end - startTime;
    if (!endless && !clip.reversed) inPoint += delta * speed;
    if (transform.keyframes) transform = { ...transform, keyframes: transform.keyframes.map(k => ({ ...k, time: k.time - delta })) };
  } else {
    const newEnd = Math.max(clip.startTime + MIN_CLIP, Math.min(time, to, end + tail));
    duration = newEnd - clip.startTime;
    if (!endless && clip.reversed) inPoint -= (newEnd - end) * speed;
  }
  inPoint = Math.max(0, inPoint);
  return { ...clip, startTime, duration, inPoint, outPoint: inPoint + duration * speed, transform };
}

/** The free space around a clip on its own track. */
export function neighbours(clips: TimelineClipState[], clip: TimelineClipState) {
  const others = clips.filter(c => c.trackId === clip.trackId && c.id !== clip.id);
  const end = clip.startTime + clip.duration;
  return {
    from: Math.max(0, ...others.map(c => c.startTime + c.duration).filter(t => t <= clip.startTime + 0.001)),
    to: Math.min(Infinity, ...others.map(c => c.startTime).filter(t => t >= end - 0.001)),
  };
}
