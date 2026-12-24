import { memo, useEffect, useRef } from 'react';
import type { TimelineClipState } from '../../types/editor';
import { isLocalPath, mediaKind, mediaUrl } from '../../utils/media';

function normalizeVolume(raw?: number): number {
  if (raw == null || Number.isNaN(raw)) return 1;
  const v = raw > 1 ? raw / 100 : raw;
  return Math.max(0, Math.min(1, v));
}

/** Keeps a mounted <video> or <audio> element smoothly in sync without reload/seek loops. */
function useSync(
  clip: TimelineClipState,
  time: number,
  playing: boolean,
  active: boolean,
  muted: boolean,
  playbackSpeed: number
) {
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const lastSeekAt = useRef(0);
  const playPending = useRef(false);

  const speed = Math.max(0.1, Math.min(10, (clip.speed ?? 1) * playbackSpeed));
  const local = Math.max(0, time - clip.startTime) * (clip.speed ?? 1);
  const target = clip.freeze
    ? clip.inPoint
    : clip.inPoint + (clip.reversed ? Math.max(0, clip.duration * (clip.speed ?? 1) - local) : local);
  const shouldPlay = active && playing && !clip.reversed && !clip.freeze;

  // Ensure initial seek happens cleanly once metadata loads
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onLoaded = () => {
      if (Math.abs(el.currentTime - target) > 0.08) {
        try {
          el.currentTime = target;
        } catch {}
      }
    };
    el.addEventListener('loadedmetadata', onLoaded);
    return () => el.removeEventListener('loadedmetadata', onLoaded);
    // Only bind when clip source changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clip.src]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const nextMuted = !active || muted || !!clip.reversed || !!clip.freeze;
    if (el.muted !== nextMuted) el.muted = nextMuted;

    const nextVol = normalizeVolume(clip.volume);
    if (Math.abs(el.volume - nextVol) > 0.01) el.volume = nextVol;

    const clampedRate = Math.max(0.25, Math.min(4, speed));
    if (Math.abs(el.playbackRate - clampedRate) > 0.01) el.playbackRate = clampedRate;

    if (!active) {
      if (!el.paused) el.pause();
      return;
    }

    // Never hammer currentTime before metadata is ready or while already seeking
    if (el.readyState >= 1 && !el.seeking) {
      const drift = Math.abs(el.currentTime - target);
      const now = performance.now();
      if (shouldPlay) {
        // Only hard-resync during playback if drift is large and cooldown elapsed
        if (drift > 0.65 && now - lastSeekAt.current > 450) {
          lastSeekAt.current = now;
          try {
            el.currentTime = target;
          } catch {}
        }
      } else if (drift > 0.06 && now - lastSeekAt.current > 50) {
        lastSeekAt.current = now;
        try {
          el.currentTime = target;
        } catch {}
      }
    }

    if (shouldPlay) {
      if (el.paused && !playPending.current) {
        playPending.current = true;
        el.play()
          .catch(() => {})
          .finally(() => {
            playPending.current = false;
          });
      }
    } else if (!el.paused) {
      el.pause();
    }
  }, [clip.src, active, shouldPlay, target, speed, muted, clip.reversed, clip.freeze, clip.volume]);

  return ref;
}

export const VisualMedia = memo(function VisualMedia({
  clip,
  time,
  playing,
  active = true,
  muted,
  playbackSpeed = 1,
}: {
  clip: TimelineClipState;
  time: number;
  playing: boolean;
  active?: boolean;
  muted: boolean;
  playbackSpeed?: number;
}) {
  const ref = useSync(clip, time, playing, active, muted, playbackSpeed);
  const src = mediaUrl(clip.src);
  // lets the LUT renderer and the scopes read the pixels
  const crossOrigin = isLocalPath(clip.src) ? 'anonymous' : undefined;
  return mediaKind(clip.src) === 'image' ? (
    <img className="layer-media" crossOrigin={crossOrigin} src={src} alt="" draggable={false} />
  ) : (
    <video className="layer-media" crossOrigin={crossOrigin} ref={ref} src={src} preload="auto" playsInline />
  );
});

export const AudioMedia = memo(function AudioMedia({
  clip,
  time,
  playing,
  active = true,
  muted,
  playbackSpeed = 1,
}: {
  clip: TimelineClipState;
  time: number;
  playing: boolean;
  active?: boolean;
  muted: boolean;
  playbackSpeed?: number;
}) {
  const ref = useSync(clip, time, playing, active, muted, playbackSpeed);
  return <audio ref={ref} src={mediaUrl(clip.src)} preload="auto" />;
});
