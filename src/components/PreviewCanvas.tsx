import { previewMusicGain, previewRole } from '../utils/audioDucking';
import { useEffect, useRef, useState } from 'react';
import { RotateCw } from 'lucide-react';
import { useTimelineStore } from '../store/useTimelineStore';
import type { TimelineClipState } from '../types/editor';
import { hasMask } from '../../electron/compositing';
import { AudioMedia, VisualMedia } from './preview/MediaLayer';
import { isMediaSource } from '../utils/media';
import { evaluateKeyframes } from '../types/timeline';
import { buildPreviewEffectStyle, effectsOf, sampleEffectTracks } from '../utils/effects';
import { EffectOverlays } from './preview/EffectOverlays';
import { incoming } from '../utils/transitions';
import { MaskGizmoOverlay } from './preview/MaskGizmoOverlay';
import { CaptionText } from './preview/CaptionText';
import { useCaptionScope } from '../store/useCaptionScope';
import { placeClips, scopeIds, SNAP_DISTANCE } from '../utils/captionLayout';
import { SafeZone } from './preview/SafeZone';
import { LutOverlay } from './preview/LutOverlay';
import { PreviewScopes } from './preview/PreviewScopes';
import { loadLut } from '../utils/lutCache';
import { mixLut, sampleLut } from '../utils/cubeLut';

type Gesture = { id: string; mode: 'move' | 'resize' | 'rotate'; sx: number; sy: number; x: number; y: number; scale: number; rotation: number; base: ReturnType<typeof useTimelineStore.getState> };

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
  const commitPreview = useTimelineStore((s) => s.commitPreview);
  const [guide, setGuide] = useState({ x: false, y: false });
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

  // adjustment layers grade every picture under them, and the black behind it
  const layerLuts = current
    .filter((c) => c.type === 'effect' && c.lut && !track(c.trackId)?.hidden)
    .sort((a, b) => a.startTime - b.startTime)
    .map((c) => c.lut!);
  const layerLutKey = JSON.stringify(layerLuts.map((l) => [l.path, l.intensity]));
  const [backdrop, setBackdrop] = useState('#000');
  useEffect(() => {
    let stale = false;
    void (async () => {
      let rgb: [number, number, number] = [0, 0, 0];
      for (const [path, intensity] of JSON.parse(layerLutKey) as Array<[string, number]>) {
        rgb = sampleLut(mixLut(await loadLut(path), intensity), rgb);
      }
      if (!stale) setBackdrop(`rgb(${rgb.map((v) => Math.round(v * 255)).join(',')})`);
    })().catch(() => !stale && setBackdrop('#000'));
    return () => {
      stale = true;
    };
  }, [layerLutKey]);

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

  const ducking = useTimelineStore(s => s.autoDucking);
  const gain = previewMusicGain(clips, tracks, currentTime, ducking);
  const previewClip = (c: TimelineClipState) => gain < 1 && previewRole(c, tracks) === 'music'
    ? { ...c, volume: (c.volume ?? 1) * gain } : c;
  const audioClips = clips.flatMap((c): TimelineClipState[] => {
    if (c.dialogueMuted) {
      if (c.dialogueStems?.source !== c.src || c.freeze || (c.type !== 'audio' && track(c.trackId)?.hidden)) return [];
      return [{ ...c, type: 'audio', src: c.dialogueStems.music, audioRole: 'music' }];
    }
    return c.type === 'audio' && isMediaSource(c.src) ? [c] : [];
  });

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
    g.current = { id: c.id, mode, sx: e.clientX, sy: e.clientY, x: c.transform.x, y: c.transform.y, scale: c.transform.scale, rotation: c.transform.rotation, base: useTimelineStore.getState() };
  };

  const finish = () => {
    // the whole drag is one undo step
    if (g.current) commitPreview(g.current.base);
    g.current = null;
    setGuide({ x: false, y: false });
  };

  const move = (e: React.PointerEvent) => {
    const a = g.current;
    if (!a) return;
    const box = e.currentTarget.getBoundingClientRect();
    const unit = 1080 / Math.min(box.width, box.height);
    const dx = e.clientX - a.sx;
    const dy = e.clientY - a.sy;
    const show = (clips: TimelineClipState[]) => useTimelineStore.setState({ clips });
    const change = (patch: Partial<TimelineClipState['transform']>) =>
      show(a.base.clips.map((c) => (c.id === a.id ? { ...c, transform: { ...c.transform, ...patch } } : c)));
    if (a.mode === 'move') {
      if (!dx && !dy) return;
      let x = Math.round(a.x + dx * unit);
      let y = Math.round(a.y + dy * unit);
      const onX = Math.abs(x) <= SNAP_DISTANCE;
      const onY = Math.abs(y) <= SNAP_DISTANCE;
      if (onX) x = 0;
      if (onY) y = 0;
      setGuide({ x: onX, y: onY });
      const locked = new Set(a.base.tracks.filter((t) => t.locked).map((t) => t.id));
      show(placeClips(a.base.clips, scopeIds(a.base.clips, a.id, useCaptionScope.getState().all, locked), { x, y }));
    }
    if (a.mode === 'resize') change({ scale: Math.max(0.15, Math.min(4, a.scale + dy / 160 - dx / 320)) });
    if (a.mode === 'rotate') change({ rotation: a.rotation + dx / 2 });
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
    // masks and keys are drawn on the picture itself; only the wipe transition clips the layer
    const maskPath = tr.wipeClip ?? 'none';
    const mask = hasMask(c.mask) ? c.mask : undefined;
    const brightnessTotal = Math.max(0.1, (1 + a.exposure / 100 + (a.highlights + a.shadows) / 400) * tr.flashBoost);

    // Only apply CSS filter when actually non-default (prevents macOS GPU frame copy glitches)
    const filterParts: string[] = [];
    if (fx.filter) filterParts.push(fx.filter);
    if (c.blur) filterParts.push(`blur(${c.blur / 50}cqmin)`);
    if (FILTER_CSS[a.filter]) filterParts.push(FILTER_CSS[a.filter]);
    if (a.saturation !== 0) filterParts.push(`saturate(${1 + a.saturation / 100})`);
    if (a.contrast !== 0) filterParts.push(`contrast(${1 + a.contrast / 100})`);
    if (Math.abs(brightnessTotal - 1) > 0.005) filterParts.push(`brightness(${brightnessTotal})`);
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
              clip={previewClip(c)}
              time={Math.max(c.startTime, Math.min(currentTime, c.startTime + c.duration - 0.03))}
              playing={playing}
              active={isActive}
              muted={!!c.dialogueMuted || masterMuted || !!track(c.trackId)?.muted}
              playbackSpeed={playbackSpeed}
            />
            {(c.lut || layerLuts.length > 0 || key?.enabled || mask) && (
              <LutOverlay luts={[...(c.lut ? [c.lut] : []), ...layerLuts]} background={backdrop} active={isActive} cutout={{ key: key?.enabled ? key : undefined, mask, mirrored: c.mirror }} />
            )}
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
      onPointerUp={finish}
      onPointerCancel={finish}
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
      <div className={`composite ${adjust ? 'has-effects' : ''}`} style={{ ...overall, background: layerLuts.length ? backdrop : undefined }}>
        {visualClips.map(renderLayer)}
        {adjust && <EffectOverlays overlays={adjust.overlays} />}
      </div>
      {audioClips.map((c) => (
        <AudioMedia
          key={c.id}
          clip={previewClip(c)}
          time={currentTime}
          playing={playing}
          active={currentIds.has(c.id)}
          muted={masterMuted || !!track(c.trackId)?.muted}
          playbackSpeed={playbackSpeed}
        />
      ))}
      {guide.x && <i className="snap-guide snap-guide-x" />}
      {guide.y && <i className="snap-guide snap-guide-y" />}
      <div className="watermark">Kdmv Studio</div>
      <SafeZone ratio={ratio} />
      <PreviewScopes />
      {selected && <MaskGizmoOverlay clipId={selected} />}
    </div>
  );
}
