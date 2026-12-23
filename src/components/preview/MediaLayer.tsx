import { useEffect, useRef } from 'react';
import type { TimelineClipState } from '../../types/editor';
import { mediaKind, mediaUrl } from '../../utils/media';

/** Keeps a <video> or <audio> element in step with the timeline playhead. */
function useSync(clip: TimelineClipState, time: number, playing: boolean, muted: boolean) {
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const speed = Math.max(0.1, Math.min(10, clip.speed ?? 1));
    const local = Math.max(0, time - clip.startTime) * speed;
    const target = clip.freeze ? clip.inPoint : clip.inPoint + (clip.reversed ? Math.max(0, clip.duration * speed - local) : local);
    element.muted = muted || !!clip.reversed || !!clip.freeze;
    element.volume = Math.max(0, Math.min(1, clip.volume ?? 1));
    element.playbackRate = speed;
    const run = playing && !clip.reversed && !clip.freeze;
    if (!element.seeking && Math.abs(element.currentTime - target) > (run ? 0.3 : 0.04)) element.currentTime = target;
    if (run && element.paused) element.play().catch(() => {});
    if (!run && !element.paused) element.pause();
  });
  return ref;
}

export function VisualMedia({ clip, time, playing, muted }: { clip: TimelineClipState; time: number; playing: boolean; muted: boolean }) {
  const ref = useSync(clip, time, playing, muted);
  return mediaKind(clip.src) === 'image'
    ? <img className="layer-media" src={mediaUrl(clip.src)} alt="" draggable={false} />
    : <video className="layer-media" ref={ref} src={mediaUrl(clip.src)} preload="auto" playsInline />;
}

export function AudioMedia({ clip, time, playing, muted }: { clip: TimelineClipState; time: number; playing: boolean; muted: boolean }) {
  const ref = useSync(clip, time, playing, muted);
  return <audio ref={ref} src={mediaUrl(clip.src)} preload="auto" />;
}
