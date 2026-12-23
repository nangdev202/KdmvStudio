import type { TimelineClipState, TransitionMeta } from '../types/editor';

/** The transition leading into `clip`, when the two clips it joins still touch. */
export function incoming(clips: TimelineClipState[], clip: TimelineClipState): { transition: TransitionMeta; from: TimelineClipState; seconds: number } | undefined {
  for (const transition of clip.transitions ?? []) {
    if (transition.clipBId !== clip.id || transition.type === 'none') continue;
    const from = clips.find(c => c.id === transition.clipAId);
    if (from && Math.abs(from.startTime + from.duration - clip.startTime) < 0.1) {
      return { transition, from, seconds: Math.min(transition.durationSec, from.duration, clip.duration) };
    }
  }
}
