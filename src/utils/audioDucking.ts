import { classifyAudioRole } from './audioRoleBadge';
import type { TimelineClipState } from '../types/editor';
import type { TimelineTrack } from '../store/useTimelineStore';

export interface DuckingConfig { amount:number; attackMs:number; releaseMs:number; }
export const DEFAULT_DUCKING: DuckingConfig = { amount: 60, attackMs: 20, releaseMs: 300 };
export function sidechainDuckingFilter(config: Partial<DuckingConfig> = {}) { const c={...DEFAULT_DUCKING,...config}; return `sidechaincompress=threshold=${Math.max(.01,Math.min(1,1-c.amount/100)).toFixed(3)}:ratio=10:attack=${Math.max(1,c.attackMs)/1000}:release=${Math.max(1,c.releaseMs)/1000}:makeup=1`; }

/**
 * The timeline's ducking settings for "lower the music by `amount` percent".
 * The export takes decibels, and holds them between 1 and 15.
 */
export function duckingForTimeline(config: Partial<DuckingConfig> = {}) {
  const c = { ...DEFAULT_DUCKING, ...config };
  const left = Math.max(0.01, 1 - c.amount / 100);
  const duckDb = Math.max(1, Math.min(15, -20 * Math.log10(left)));
  return { enabled: true, duckDb: Number(duckDb.toFixed(1)), attackMs: c.attackMs, releaseMs: c.releaseMs };
}

/**
 * Audio on a music or BGM track that was never given a role. The export only ducks clips
 * marked as music, so these need marking before sidechain ducking reaches them.
 */
export function unmarkedMusicIds(tracks: TimelineTrack[], clips: TimelineClipState[]): string[] {
  return clips
    .filter((clip) => {
      if (clip.type !== 'audio' || clip.audioRole || clip.id.startsWith('vo-')) return false;
      const track = tracks.find((t) => t.id === clip.trackId);
      return Boolean(track) && classifyAudioRole(track!, clip as unknown as Parameters<typeof classifyAudioRole>[1]) === 'music';
    })
    .map((clip) => clip.id);
}

export function previewRole(c: TimelineClipState, tracks: TimelineTrack[]) {
  if (c.dialogueMuted) return 'music';
  if (c.audioRole) return c.audioRole;
  const track = tracks.find(t => t.id === c.trackId);
  return track && classifyAudioRole(track, c as unknown as Parameters<typeof classifyAudioRole>[1]);
}

// Preview estimates speech activity from clip boundaries. FFmpeg uses the actual signal.
export function previewMusicGain(clips: TimelineClipState[], tracks: TimelineTrack[], time: number,
  settings: { enabled: boolean; duckDb: number; attackMs: number; releaseMs: number }) {
  if (!settings.enabled) return 1;
  let level = 0;
  for (const c of clips) {
    const local = time - c.startTime;
    if (local < 0 || local > c.duration + settings.releaseMs / 1000 || c.freeze || c.reversed ||
        c.volume === 0 || c.type === 'text' || c.type === 'effect' || previewRole(c, tracks) !== 'dialogue') continue;
    const track = tracks.find(t => t.id === c.trackId);
    if (track?.muted || (c.type !== 'audio' && track?.hidden)) continue;
    const attack = Math.min(1, Math.min(local, c.duration) * 1000 / Math.max(1, settings.attackMs));
    const release = Math.max(0, local - c.duration) * 1000 / Math.max(1, settings.releaseMs);
    level = Math.max(level, attack * (1 - release));
  }
  return 10 ** (-Math.min(15, Math.abs(settings.duckDb)) * level / 20);
}
