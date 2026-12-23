import type { TextStyle, TimelineClipState } from '../types/editor';

const style = (next: Partial<TextStyle>): TextStyle => ({
  fontFamily: 'Inter', fontSize: 64, color: '#F4F4F6', stroke: 0, dropShadow: true, backgroundPill: false,
  animationIn: 'Fade', animationOut: 'Fade', animationLoop: 'Fade', animationDuration: 0.4, karaoke: false, karaokeHighlight: false, ...next,
});

export const textPresets = {
  Title: { text: 'Your title', x: 0, y: 0, style: style({ fontSize: 110 }) },
  Subtitle: { text: 'Your subtitle', x: 0, y: 360, style: style({ fontSize: 52 }) },
  'Lower third': { text: 'Name · Role', x: -460, y: 340, style: style({ fontSize: 48, backgroundPill: true }) },
  'Khmer title': { text: 'សួស្តី', x: 0, y: 0, style: style({ fontFamily: 'Kantumruy Pro', fontSize: 120, color: '#00C4CC' }) },
};
export type TextPresetName = keyof typeof textPresets;

export function textClip(name: TextPresetName, startTime: number, duration = 4, override: { text?: string; y?: number } = {}): Omit<TimelineClipState, 'id'> {
  const preset = textPresets[name];
  return {
    trackId: 'text-1', type: 'text', src: '', startTime, duration, inPoint: 0, outPoint: duration, name: override.text ?? preset.text,
    transform: { x: preset.x, y: override.y ?? preset.y, scale: 1, rotation: 0, opacity: 1 }, textStyle: preset.style, color: '#B85D19',
  };
}
