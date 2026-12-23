import type { ClipEffectInstance, EffectCategory, EffectPreset, TimelineClipState } from '../types/editor';

const preset = (id: string, name: string, category: EffectCategory, more: Partial<EffectPreset> = {}): EffectPreset =>
  ({ id, name, category, intensity: 50, speed: 1, animated: false, ...more });

/** The export draws each of these ids in electron/ffmpegExport.cjs. */
export const EFFECT_PRESETS: EffectPreset[] = [
  preset('shake', 'Shake', 'Camera', { animated: true, trending: true }),
  preset('zoom-pulse', 'Zoom Pulse', 'Camera', { animated: true, trending: true }),
  preset('soft-blur', 'Soft Blur', 'Camera', { intensity: 30 }),
  preset('grain', 'Film Grain', 'Retro'),
  preset('old-film', 'Old Film', 'Retro', { animated: true, intensity: 70 }),
  preset('vhs', 'VHS Tape', 'Retro', { trending: true }),
  preset('soft-glow', 'Soft Glow', 'Glow', { trending: true }),
  preset('flash', 'Flash', 'Glow', { animated: true }),
  preset('tint', 'Color Tint', 'Glow', { color: '#00C4CC' }),
  preset('glitch', 'Glitch', 'Distortion', { animated: true, trending: true }),
  preset('rgb-split', 'RGB Split', 'Distortion'),
  preset('invert', 'Invert', 'Distortion', { intensity: 100 }),
];
export const presetById = (id: string) => EFFECT_PRESETS.find(p => p.id === id);

export const newEffect = (p: EffectPreset, id: string = crypto.randomUUID()): ClipEffectInstance =>
  ({ id, presetId: p.id, enabled: true, intensity: p.intensity, speed: p.speed, color: p.color });

/** A clip's effects. Projects saved earlier held a single `effect` name. */
export function effectsOf(clip: TimelineClipState): ClipEffectInstance[] {
  if (clip.effects) return clip.effects;
  const old = clip.effect && presetById(clip.effect);
  return old ? [newEffect(old, `${clip.id}-effect`)] : [];
}

export interface PreviewOverlay { kind: 'tint' | 'grain' | 'vignette' | 'scanlines'; opacity: number; color?: string; }
export interface PreviewEffectStyle { x: number; y: number; scale: number; filter: string; overlays: PreviewOverlay[]; }

/** Several effect clips at once: offsets add, scales multiply, filters and overlays stack in order. */
export function mergePreviewStyles(styles: PreviewEffectStyle[]): PreviewEffectStyle {
  return styles.reduce(
    (all, s) => ({
      x: all.x + s.x,
      y: all.y + s.y,
      scale: all.scale * s.scale,
      filter: `${all.filter} ${s.filter}`.trim(),
      overlays: [...all.overlays, ...s.overlays],
    }),
    { x: 0, y: 0, scale: 1, filter: '', overlays: [] as PreviewOverlay[] }
  );
}

/** The effect clips that are showing at `time`, merged. A hidden or muted track is left out. */
export function sampleEffectTracks(
  clips: TimelineClipState[],
  tracks: { id: string; muted?: boolean; hidden?: boolean }[],
  time: number
): PreviewEffectStyle | undefined {
  const active = clips
    .filter(
      (c) =>
        c.type === 'effect' &&
        time >= c.startTime &&
        time < c.startTime + c.duration &&
        !tracks.some((t) => t.id === c.trackId && (t.muted || t.hidden))
    )
    .sort((a, b) => a.startTime - b.startTime);
  return active.length
    ? mergePreviewStyles(active.map((c) => buildPreviewEffectStyle(effectsOf(c), time - c.startTime)))
    : undefined;
}

/** How the preview draws effects `time` seconds into a clip. Offsets are in 1080p pixels. The export uses the same timing. */
export function buildPreviewEffectStyle(effects: ClipEffectInstance[], time: number): PreviewEffectStyle {
  const out: PreviewEffectStyle = { x: 0, y: 0, scale: 1, filter: '', overlays: [] };
  const filters: string[] = [];
  const split = (px: number) => `drop-shadow(${px / 10.8}cqmin 0 0 #ff004488) drop-shadow(${-px / 10.8}cqmin 0 0 #00ccff88)`;
  for (const e of effects) {
    if (!e.enabled) continue;
    const i = Math.max(0, Math.min(1, Number.isFinite(e.intensity) ? e.intensity / 100 : 0));
    const t = time * e.speed;
    switch (e.presetId) {
      case 'shake': out.x += 24 * i * Math.sin(t * 37); out.y += 18 * i * Math.cos(t * 29); break;
      case 'zoom-pulse': out.scale *= 1 + 0.2 * i * (0.5 - 0.5 * Math.cos(t * 2 * Math.PI)); break;
      case 'soft-blur': filters.push(`blur(${(20 * i) / 10.8}cqmin)`); break;
      case 'grain': out.overlays.push({ kind: 'grain', opacity: i }); break;
      case 'old-film':
        filters.push(`sepia(${i}) brightness(${1 + 0.08 * i * Math.sin(t * 25)})`);
        out.overlays.push({ kind: 'grain', opacity: i * 0.5 }, { kind: 'vignette', opacity: i });
        break;
      case 'vhs':
        filters.push(`saturate(${1 - 0.3 * i}) ${split(8 * i)}`);
        out.overlays.push({ kind: 'grain', opacity: i * 0.6 }, { kind: 'scanlines', opacity: 0.5 * i });
        break;
      case 'soft-glow': filters.push(`brightness(${1 + 0.25 * i}) saturate(${1 + 0.2 * i})`); break;
      case 'flash': filters.push(`brightness(${1 + 1.5 * i * Math.max(0, Math.sin(t * 2 * Math.PI)) ** 8})`); break;
      case 'tint': out.overlays.push({ kind: 'tint', opacity: 0.6 * i, color: e.color ?? '#00C4CC' }); break;
      case 'glitch': if (t % 0.6 < 0.15) filters.push(split(24 * i)); break;
      case 'rgb-split': filters.push(split(20 * i)); break;
      case 'invert': filters.push(`invert(${i})`); break;
    }
  }
  out.filter = filters.join(' ');
  return out;
}
