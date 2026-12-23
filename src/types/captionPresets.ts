import type { TextAnimationName, TextAnimationPreset, TextStyleConfig, CaptionFontFamily } from './timeline';
export type { CaptionFontFamily } from './timeline';


export type CaptionPresetCategory =
  | 'classroom'
  | 'karaoke'
  | 'creator'
  | 'editorial'
  | 'lower-third';

export interface CaptionStylePreset {
  id: string;
  name: string;
  category: CaptionPresetCategory;
  badgeHex: string;
  style: Pick<
    TextStyleConfig,
    | 'fontFamily'
    | 'fontSize'
    | 'color'
    | 'strokeColor'
    | 'strokeWidth'
    | 'backgroundColor'
    | 'inAnim'
    | 'outAnim'
    | 'loopAnim'
    | 'animDurationSec'
    | 'karaokeHighlight'
  >;
  /** Optional karaoke active word color (defaults to #00C4CC) */
  karaokeHighlightColor?: string;
  /** Optional vertical offset in px relative to bottom safe zone */
  yOffsetPx?: number;
  /** Optional secondary/bilingual line styling */
  bilingual?: {
    enabled: boolean;
    fontFamily: CaptionFontFamily;
    color: string;
    scaleRatio: number;
  };
}

export const CAPTION_FONTS: Array<{
  family: CaptionFontFamily;
  label: string;
  script: 'khmer' | 'latin' | 'both';
  fallbackCss: string;
}> = [
  {
    family: 'Kantumruy Pro',
    label: 'Kantumruy Pro',
    script: 'both',
    fallbackCss: '"Kantumruy Pro", "Inter", sans-serif',
  },
  {
    family: 'Khmer OS Siemreap',
    label: 'Khmer OS Siemreap',
    script: 'khmer',
    fallbackCss: '"Khmer OS Siemreap", sans-serif',
  },
  {
    family: 'Khmer OS Muol Light',
    label: 'Khmer OS Muol Light',
    script: 'khmer',
    fallbackCss: '"Khmer OS Muol Light", "Kantumruy Pro", serif',
  },
  {
    family: 'Noto Sans Khmer',
    label: 'Noto Sans Khmer',
    script: 'khmer',
    fallbackCss: '"Noto Sans Khmer", "Kantumruy Pro", sans-serif',
  },
  {
    family: 'Battambang',
    label: 'Battambang',
    script: 'khmer',
    fallbackCss: '"Battambang", "Khmer OS Siemreap", sans-serif',
  },
  {
    family: 'Inter',
    label: 'Inter',
    script: 'latin',
    fallbackCss: '"Inter", "Kantumruy Pro", sans-serif',
  },
  {
    family: 'Montserrat',
    label: 'Montserrat',
    script: 'latin',
    fallbackCss: '"Montserrat", "Inter", sans-serif',
  },
  {
    family: 'Bebas Neue',
    label: 'Bebas Neue',
    script: 'latin',
    fallbackCss: '"Bebas Neue", "Inter", sans-serif',
  },
];

export const CAPTION_STYLE_PRESETS: CaptionStylePreset[] = [
  {
    id: 'classroom-clean',
    name: 'Classroom Clean',
    category: 'classroom',
    badgeHex: '#00C4CC',
    style: {
      fontFamily: 'Kantumruy Pro',
      fontSize: 40,
      color: '#F4F4F6',
      strokeColor: '#0F0F12',
      strokeWidth: 2,
      backgroundColor: '#0F0F12CC',
      inAnim: 'fade' as TextAnimationPreset,
      outAnim: 'fade' as TextAnimationPreset,
      loopAnim: 'none' as TextAnimationPreset,
      animDurationSec: 0.2,
      karaokeHighlight: false,
    },
    yOffsetPx: -48,
  },
  {
    id: 'karaoke-cyan',
    name: 'Karaoke Cyan',
    category: 'karaoke',
    badgeHex: '#00C4CC',
    style: {
      fontFamily: 'Kantumruy Pro',
      fontSize: 46,
      color: '#F4F4F6',
      strokeColor: '#0F0F12',
      strokeWidth: 3,
      inAnim: 'pop' as TextAnimationPreset,
      outAnim: 'fade' as TextAnimationPreset,
      loopAnim: 'none' as TextAnimationPreset,
      animDurationSec: 0.18,
      karaokeHighlight: true,
    },
    karaokeHighlightColor: '#00C4CC',
    yOffsetPx: -72,
  },
  {
    id: 'chapter-muol',
    name: 'Lesson Title (Muol)',
    category: 'editorial',
    badgeHex: '#B85D19',
    style: {
      fontFamily: 'Khmer OS Muol Light',
      fontSize: 52,
      color: '#F4F4F6',
      strokeColor: '#0F0F12',
      strokeWidth: 4,
      inAnim: 'slide-up' as TextAnimationPreset,
      outAnim: 'fade' as TextAnimationPreset,
      loopAnim: 'none' as TextAnimationPreset,
      animDurationSec: 0.35,
      karaokeHighlight: false,
    },
    yOffsetPx: -180,
  },
  {
    id: 'bilingual-stem',
    name: 'Bilingual KH / EN',
    category: 'classroom',
    badgeHex: '#2F6F4E',
    style: {
      fontFamily: 'Kantumruy Pro',
      fontSize: 38,
      color: '#F4F4F6',
      strokeColor: '#0F0F12',
      strokeWidth: 2,
      backgroundColor: '#18181CD9',
      inAnim: 'fade' as TextAnimationPreset,
      outAnim: 'fade' as TextAnimationPreset,
      loopAnim: 'none' as TextAnimationPreset,
      animDurationSec: 0.2,
      karaokeHighlight: false,
    },
    bilingual: {
      enabled: true,
      fontFamily: 'Inter',
      color: '#00C4CC',
      scaleRatio: 0.72,
    },
    yOffsetPx: -54,
  },
  {
    id: 'creator-neon-pop',
    name: 'Creator Pop',
    category: 'creator',
    badgeHex: '#6B3FA0',
    style: {
      fontFamily: 'Noto Sans Khmer',
      fontSize: 48,
      color: '#F4F4F6',
      strokeColor: '#6B3FA0',
      strokeWidth: 4,
      inAnim: 'bounce' as TextAnimationPreset,
      outAnim: 'fade' as TextAnimationPreset,
      loopAnim: 'none' as TextAnimationPreset,
      animDurationSec: 0.24,
      karaokeHighlight: true,
    },
    karaokeHighlightColor: '#00C4CC',
    yOffsetPx: -96,
  },
  {
    id: 'news-lower-third',
    name: 'Lower Third Bar',
    category: 'lower-third',
    badgeHex: '#1E4D6B',
    style: {
      fontFamily: 'Battambang',
      fontSize: 34,
      color: '#F4F4F6',
      strokeColor: '#0F0F12',
      strokeWidth: 1,
      backgroundColor: '#18181CF2',
      inAnim: 'slide-up' as TextAnimationPreset,
      outAnim: 'slide-up' as TextAnimationPreset,
      loopAnim: 'none' as TextAnimationPreset,
      animDurationSec: 0.3,
      karaokeHighlight: false,
    },
    yOffsetPx: -36,
  },
  {
    id: 'shorts-bold-en',
    name: 'Shorts Impact EN',
    category: 'creator',
    badgeHex: '#00C4CC',
    style: {
      fontFamily: 'Bebas Neue',
      fontSize: 58,
      color: '#F4F4F6',
      strokeColor: '#0F0F12',
      strokeWidth: 3,
      inAnim: 'pop' as TextAnimationPreset,
      outAnim: 'fade' as TextAnimationPreset,
      loopAnim: 'none' as TextAnimationPreset,
      animDurationSec: 0.16,
      karaokeHighlight: true,
    },
    karaokeHighlightColor: '#00C4CC',
    yOffsetPx: -110,
  },
  {
    id: 'film-subtitle',
    name: 'Cinema Minimal',
    category: 'editorial',
    badgeHex: '#8E8E98',
    style: {
      fontFamily: 'Montserrat',
      fontSize: 36,
      color: '#F4F4F6',
      strokeColor: '#0F0F12',
      strokeWidth: 1,
      inAnim: 'fade' as TextAnimationPreset,
      outAnim: 'fade' as TextAnimationPreset,
      loopAnim: 'none' as TextAnimationPreset,
      animDurationSec: 0.25,
      karaokeHighlight: false,
    },
    yOffsetPx: -44,
  },
];
