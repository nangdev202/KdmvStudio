import {
  CAPTION_FONTS,
  CAPTION_STYLE_PRESETS,
  type CaptionStylePreset,
} from '../types/captionPresets';
import type { TextStyleConfig } from '../types/timeline';
import type { TimelineClipState } from '../types/editor';

export function getFontCssStack(fontFamily: string | undefined): string {
  const match = CAPTION_FONTS.find((f) => f.family === fontFamily);
  return match ? match.fallbackCss : '"Kantumruy Pro", "Inter", sans-serif';
}

export function applyCaptionPresetToClip(
  clip: TimelineClipState,
  presetId: string
): TimelineClipState {
  const preset: CaptionStylePreset | undefined = CAPTION_STYLE_PRESETS.find(
    (p) => p.id === presetId
  );
  if (!preset || clip.type !== 'text') return clip;

  const currentText: TextStyleConfig = {
    content: clip.name,
    fontFamily: 'Kantumruy Pro',
    fontSize: 40,
    color: '#F4F4F6',
    strokeColor: '#0F0F12',
    strokeWidth: 2,
    inAnim: 'none',
    outAnim: 'none',
    loopAnim: 'none',
    animDurationSec: 0.2,
    karaokeHighlight: false,
  };

  return {
    ...clip,
    transform: {
      ...clip.transform,
      y: preset.yOffsetPx ?? clip.transform.y,
    },
    textStyle: {
      ...currentText,
      ...preset.style,
      content: currentText.content,
    } as any,
  } as TimelineClipState;
}
