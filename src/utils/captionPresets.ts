import type { TimelineClipState } from '../types/editor';
import type { CaptionPreset } from '../types/timeline';
import { evenWords } from './captionEdit';

const base = { dropShadow: true, backgroundPill: false, animationIn: 'Fade', animationOut: 'Fade', animationLoop: 'Fade', animationDuration: 0.2, karaoke: false, karaokeHighlight: false } as const;

export const captionPresets: CaptionPreset[] = [
  { name: 'Classroom Clean', y: 380, style: { ...base, fontFamily: 'Kantumruy Pro', fontSize: 58, color: '#F4F4F6', secondaryColor: '#00C4CC', stroke: 3 } },
  { name: 'Karaoke Cyan', y: 300, style: { ...base, fontFamily: 'Kantumruy Pro', fontSize: 68, color: '#F4F4F6', secondaryColor: '#8E8E98', stroke: 4, karaoke: true, karaokeHighlight: true } },
  { name: 'Lower Third', y: 340, style: { ...base, fontFamily: 'Kantumruy Pro', fontSize: 44, color: '#F4F4F6', secondaryColor: '#00C4CC', stroke: 0, dropShadow: false, backgroundPill: true } },
];

/** Restyles a caption. A caption with a speaker keeps the speaker's color. */
export function applyPreset(clip: TimelineClipState, preset: CaptionPreset): TimelineClipState {
  const color = clip.speakerId ? clip.textStyle?.color ?? preset.style.color : preset.style.color;
  return {
    ...clip,
    transform: { ...clip.transform, x: 0, y: preset.y },
    textStyle: { ...preset.style, color },
    // karaoke export needs a timing for every word
    captionWords: preset.style.karaokeHighlight && !clip.captionWords?.length ? evenWords(clip.name, clip.startTime, clip.duration) : clip.captionWords,
  };
}
