import type { TimelineClip } from '../types/timeline';
import type { TimelineTrack } from '../store/useTimelineStore';

export type AudioRole = 'dialogue' | 'music' | 'sfx';

export interface AudioRoleBadgeMeta {
  role: AudioRole;
  label: 'Dialogue' | 'Music' | 'SFX';
  shortLabel: 'VO' | 'BGM' | 'SFX';
  borderHex: string;
  bgHex: string;
  textHex: string;
}

export function classifyAudioRole(
  track: TimelineTrack,
  clip: TimelineClip
): AudioRole {
  const explicitRole = (clip as TimelineClip & { audioRole?: AudioRole }).audioRole;
  if (explicitRole) return explicitRole;
  if (clip.id?.startsWith('vo-') || ('cueId' in clip && clip.cueId)) return 'dialogue';

  const haystack = `${track.name ?? ''} ${clip.name ?? ''}`.toLowerCase();
  if (
    haystack.includes('bgm') ||
    haystack.includes('music') ||
    haystack.includes('accompaniment') ||
    haystack.includes('instrumental')
  ) {
    return 'music';
  }
  if (
    haystack.includes('sfx') ||
    haystack.includes('effect') ||
    haystack.includes('foley')
  ) {
    return 'sfx';
  }
  if (
    track.type === 'video' ||
    haystack.includes('voice') ||
    haystack.includes('vocal')
  ) {
    return 'dialogue';
  }
  return 'sfx';
}

export function getAudioRoleBadgeMeta(
  track: TimelineTrack,
  clip: TimelineClip
): AudioRoleBadgeMeta {
  const role = classifyAudioRole(track, clip);

  switch (role) {
    case 'dialogue':
      return {
        role,
        label: 'Dialogue',
        shortLabel: 'VO',
        borderHex: '#00C4CC',
        bgHex: '#00C4CC26',
        textHex: '#F4F4F6',
      };
    case 'music':
      return {
        role,
        label: 'Music',
        shortLabel: 'BGM',
        borderHex: '#2F6F4E',
        bgHex: '#2F6F4E33',
        textHex: '#F4F4F6',
      };
    case 'sfx':
    default:
      return {
        role: 'sfx',
        label: 'SFX',
        shortLabel: 'SFX',
        borderHex: '#B85D19',
        bgHex: '#B85D1933',
        textHex: '#F4F4F6',
      };
  }
}