import { useRef } from 'react';
import { RotateCw } from 'lucide-react';
import { useTimelineStore } from '../store/useTimelineStore';
import type { MaskConfig, TimelineClipState } from '../types/editor';
import { AudioMedia, VisualMedia } from './preview/MediaLayer';
import { isMediaSource } from '../utils/media';
import { evaluateKeyframes } from '../types/timeline';
import { buildPreviewEffectStyle, effectsOf, sampleEffectTracks } from '../utils/effects';
import { EffectOverlays } from './preview/EffectOverlays';
import { incoming } from '../utils/transitions';
import { MaskGizmoOverlay } from './preview/MaskGizmoOverlay';
import { CaptionText } from './preview/CaptionText';
import { SafeZone } from './preview/SafeZone';

type Gesture = { id: string; mode: 'move' | 'resize' | 'rotate'; sx: number; sy: number; x: number; y: number; scale: number; rotation: number };

const FILTER_CSS: Record<string, string> = {
  none: '',
  Cinematic: 'sepia(.18) contrast(1.12) saturate(1.12)',
  'Khmer Cinema': 'sepia(.22) contrast(1.18) saturate(1.22) brightness(1.03)',
  'Warm Film': 'sepia(.35) saturate(1.35)',
  'Teal & Orange': 'hue-rotate(18deg) saturate(1.35)',
  'Cyber Neon': 'hue-rotate(-25deg) contrast(1.25) saturate(1.65)',
  'B&W': 'grayscale(1)',
  Vintage: 'sepia(.55) contrast(.92)',
  Noir: 'grayscale(1) contrast(1.35)',
  Cool: 'hue-rotate(-12deg) saturate(1.1) brightness(1.03)',
  Sunset: 'sepia(.4) saturate(1.6) hue-rotate(-12deg)',
};

function buildMaskClipPath(mask?: MaskConfig): string {
  if (!mask || mask.shape === 'none') return 'none';
  const cx = Math.max(0, Math.min(100, 50 + (mask.x ?? 0) / 10));
  const cy = Math.max(0, Math.min(100, 50 + (mask.y ?? 0) / 10));
  const sc = Math.max(0.1, Math.min(3, mask.scale ?? 1));
  switch (mask.shape) {
    case 'circle':
      return `circle(${(42 * sc).toFixed(1)}% at ${cx.toFixed(1)}% ${cy.toFixed(1)}%)`;
    case 'rectangle': {
      const rx = Math.min(48, 38 * sc);
      const ry = Math.min(48, 36 * sc);
      const top = Math.max(0, cy - ry);
      const bottom = Math.max(0, 100 - (cy + ry));
      const left = Math.max(0, cx - rx);
      const right = Math.max(0, 100 - (cx + rx));
      return `inset(${top.toFixed(1)}% ${right.toFixed(1)}% ${bottom.toFixed(1)}% ${left.toFixed(1)}% round 6px)`;
    }
    case 'linear': {
      const cut = Math.max(5, Math.min(95, cy));
      return mask.invert ? `inset(${cut.toFixed(1)}% 0 0 0)` : `inset(0 0 ${(100 - cut).toFixed(1)}% 0)`;
    }
    case 'mirror': {
      const half = Math.max(5, Math.min(48, 25 * sc));
      return `inset(${Math.max(0, cy - half).toFixed(1)}% 0 ${Math.max(0, 100 - cy - half).toFixed(1)}% 0)`;
    }
    case 'heart':
      return 'path("M 50 90 C 5 60 5 25 25 15 C 38 9 48 19 50 28 C 52 19 62 9 75 15 C 95 25 95 60 50 90")';
    default:
      return 'none';
  }
}

export function PreviewCanvas({
  currentTime,
  playing,
  ratio,
  masterMuted = false,
  playbackSpeed = 1,
}: {
  currentTime: number;
  playing: boolean;
  ratio: string;
  masterMuted?: boolean;
  playbackSpeed?: number;
}) {
  const clips = useTimelineStore((s) => s.clips);
  const selected = useTimelineStore((s) => s.selectedClipId);
  const select = useTimelineStore((s) => s.selectClip);
  const update = useTimelineStore((s) => s.updateTransform);
  const g = useRef<Gesture | null>(null);
  const tracks = useTimelineStore((s) => s.tracks);
  const track = (id: string) => tracks.find((t) => t.id === id);

  const current = clips.filter((c) => currentTime >= c.startTime && currentTime < c.startTime + c.duration);
  const currentIds = new Set(current.map((c) => c.id));
  const layer = (c: TimelineClipState) => (c.type === 'text' ? 2 : c.type === 'overlay' ? 1 : 0);
  const visible = current.filter((c) => c.type !== 'audio' && c.type !== 'effect' && !track(c.trackId)?.hidden);

  const adjust = sampleEffectTracks(clips, tracks, currentTime);
  const overall = adjust && {
    transform: `translate(${adjust.x / 10.8}cqmin,${adjust.y / 10.8}cqmin) scale(${adjust.scale})`,
    filter: adjust.filter || undefined,
  };

  const heldIds = new Set(
    visible.flatMap((c) => {
      const t = incoming(clips, c);
      return t && t.transition.type !== 'Fade' && currentTime < c.startTime + t.seconds ? [t.from.id] : [];
    })
  );

  // Keep all visual media clips mounted (hidden when outside playhead) so <video> NEVER reloads on scrub/replay
  const visualClips = clips
    .filter((c) => c.type !== 'audio' && c.type !== 'effect' && !track(c.trackId)?.hidden)
    .sort((a, b) => layer(a) - layer(b) || a.startTime - b.startTime);

  const audioClips = clips.filter((c) => c.type === 'audio' && isMediaSource(c.src));

  const transitionState = (c: TimelineClipState) => {
    let opacity = 1;
    let slide = 0;
    let zoomScale = 1;
    let wipeClip: string | undefined;
    let flashBoost = 1;

    const into = incoming(clips, c);
    if (into && currentTime < c.startTime + into.seconds) {
      const p = Math.max(0, Math.min(1, (currentTime - c.startTime) / into.seconds));
      if (into.transition.type === 'Fade') opacity = Math.min(1, p * 2);
      if (into.transition.type === 'Dissolve') opacity = p;
      if (into.transition.type === 'Slide') slide = (1 - p) * 100;
      if (into.transition.type === 'Zoom') {
        opacity = Math.min(1, p * 1.6);
        zoomScale = 0.65 + 0.35 * p;
      }
      if (into.transition.type === 'Wipe Left') wipeClip = `inset(0 0 0 ${((1 - p) * 100).toFixed(1)}%)`;
      if (into.transition.type === 'Wipe Right') wipeClip = `inset(0 ${((1 - p) * 100).toFixed(1)}% 0 0)`;
      if (into.transition.type === 'Flash') {
        opacity = p;
        flashBoost = 1 + (1 - p) * 2.2;
      }
    }

    for (const next of clips) {
      const out = incoming(clips, next);
      if (out?.from.id === c.id && out.transition.type === 'Fade') {
        const left = c.startTime + c.duration - currentTime;
        if (left < out.seconds / 2) opacity *= Math.max(0, left / (out.seconds / 2));
      }
    }
    return { opacity: Math.min(1, opacity), slide, zoomScale, wipeClip, flashBoost };
  };

  const begin = (e: React.PointerEvent, c: TimelineClipState, mode: Gesture['mode']) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    select(c.id);
    g.current = { id: c.id, mode, sx: e.clientX, sy: e.clientY, x: c.transform.x, y: c.transform.y, scale: c.transform.scale, rotation: c.transform.rotation };
  };

  const move = (e: React.PointerEvent) => {
    const a = g.current;
    if (!a) return;
    const box = e.currentTarget.getBoundingClientRect();
    const unit = 1080 / Math.min(box.width, box.height);
    const dx = e.clientX - a.sx;
    const dy = e.clientY - a.sy;
    if (a.mode === 'move') update(a.id, { x: Math.round(a.x + dx * unit), y: Math.round(a.y + dy * unit) });
    if (a.mode === 'resize') update(a.id, { scale: Math.max(0.15, Math.min(4, a.scale + dy / 160 - dx / 320)) });
    if (a.mode === 'rotate') update(a.id, { rotation: a.rotation + dx / 2 });
  };

  const renderLayer = (c: TimelineClipState) => {
    const isMedia = isMediaSource(c.src);
    const isActive = currentIds.has(c.id) || heldIds.has(c.id);
    if (!isMedia && !isActive) return null;

    const animate = (p: 'x' | 'y' | 'scale' | 'rotation' | 'opacity') =>
      c.transform.keyframes?.some((f) => f.property === p)
        ? evaluateKeyframes(c.transform.keyframes.filter((f) => f.property === p), currentTime - c.startTime, c.transform[p])
        : undefined;
    const x = animate('x') ?? c.transform.x;
    const y = animate('y') ?? c.transform.y;
    const scale = animate('scale') ?? c.transform.scale;
    const rotation = animate('rotation') ?? c.transform.rotation;
    const opacity = animate('opacity') ?? c.transform.opacity;
    const key = c.chromaKey;
    const a = {
      temperature: 0,
      tint: 0,
      saturation: 0,
      exposure: 0,
      contrast: 0,
      highlights: 0,
      shadows: 0,
      vignette: 0,
      sharpen: 0,
      filter: 'none',
      ...c.adjustments,
    };
    const fx = buildPreviewEffectStyle(effectsOf(c), currentTime - c.startTime);
    const tr = transitionState(c);
    const maskPath = tr.wipeClip ?? buildMaskClipPath(c.mask);
    const brightnessTotal = Math.max(0.1, (1 + a.exposure / 100 + (a.highlights + a.shadows) / 400) * tr.flashBoost);

    // Only apply CSS filter when actually non-default (prevents macOS GPU frame copy glitches)
    const filterParts: string[] = [];
    if (fx.filter) filterParts.push(fx.filter);
    if (c.blur) filterParts.push(`blur(${c.blur / 50}cqmin)`);
    if (FILTER_CSS[a.filter]) filterParts.push(FILTER_CSS[a.filter]);
    if (a.saturation !== 0) filterParts.push(`saturate(${1 + a.saturation / 100})`);
    if (a.contrast !== 0) filterParts.push(`contrast(${1 + a.contrast / 100})`);
    if (Math.abs(brightnessTotal - 1) > 0.005) filterParts.push(`brightness(${brightnessTotal})`);
    if (key?.enabled) {
      filterParts.push(`contrast(${1 + (key.similarity ?? 0.5) * 0.25}) brightness(${1 - (key.spillSuppression ?? 0) * 0.2})`);
    }
    const filterStr = filterParts.length ? filterParts.join(' ') : undefined;

    return (
      <div
        key={c.id}
        className={`canvas-layer ${isMedia ? 'media-layer' : ''} ${selected === c.id && isActive ? 'layer-selected' : ''}`}
        onPointerDown={(e) => isActive && begin(e, c, 'move')}
        style={{
          visibility: isActive ? 'visible' : 'hidden',
          pointerEvents: isActive ? 'auto' : 'none',
          transform: `translateX(${tr.slide}cqw) translate(calc(-50% + ${(x + fx.x) / 10.8}cqmin),calc(-50% + ${(y + fx.y) / 10.8}cqmin)) scale(${scale * fx.scale * tr.zoomScale}) rotate(${rotation}deg)`,
          opacity: isActive ? opacity * tr.opacity : 0,
          clipPath: maskPath !== 'none' ? maskPath : undefined,
          filter: filterStr,
        }}
      >
        {isMedia ? (
          <div className="media-fx" style={{ transform: c.mirror ? 'scaleX(-1)' : undefined }}>
            <VisualMedia
              clip={c}
              time={Math.max(c.startTime, Math.min(currentTime, c.startTime + c.duration - 0.03))}
              playing={playing}
              active={isActive}
              muted={masterMuted || !!track(c.trackId)?.muted}
              playbackSpeed={playbackSpeed}
            />
            {!!c.adjustments?.vignette && <i className="vignette" style={{ opacity: c.adjustments.vignette / 100 }} />}
            <EffectOverlays overlays={fx.overlays} />
          </div>
        ) : (
          <CaptionText clip={c} time={currentTime} />
        )}
        {selected === c.id && isActive && (
          <>
            <i className="resize-handle-box" onPointerDown={(e) => begin(e, c, 'resize')} />
            <i className="rotate-handle" onPointerDown={(e) => begin(e, c, 'rotate')}>
              <RotateCw size={12} />
            </i>
          </>
        )}
      </div>
    );
  };

  return (
    <div
      className="preview-canvas"
      style={{
        aspectRatio: ratio.replace(':', '/'),
        width: `min(92cqw, calc(88cqh * ${ratio.replace(':', '/')}), 782px)`,
      }}
      onPointerMove={move}
      onPointerUp={() => (g.current = null)}
      onPointerCancel={() => (g.current = null)}
    >
      <div className={`canvas-backdrop ${clips.length > 0 ? 'has-clips' : ''}`}>
        {clips.length === 0 && (
          <div className="preview-copy">
            Your story
            <br />
            <em>starts here.</em>
          </div>
        )}
      </div>
      <div className={`composite ${adjust ? 'has-effects' : ''}`} style={overall}>
        {visualClips.map(renderLayer)}
        {adjust && <EffectOverlays overlays={adjust.overlays} />}
      </div>
      {audioClips.map((c) => (
        <AudioMedia
          key={c.id}
          clip={c}
          time={currentTime}
          playing={playing}
          active={currentIds.has(c.id)}
          muted={masterMuted || !!track(c.trackId)?.muted}
          playbackSpeed={playbackSpeed}
        />
      ))}
      <div className="watermark">KdmvStudio</div>
      <SafeZone ratio={ratio} />
      {selected && <MaskGizmoOverlay clipId={selected} />}
    </div>
  );
}
