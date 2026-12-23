import type { TextStyle, TimelineClipState } from './editor';
export type TimelineClip = TimelineClipState & { groupId?: string };
export interface AutoDuckingSettings { enabled: boolean; duckDb: number; attackMs: number; releaseMs: number; targetRole: 'music'; }
export interface ProjectState { tracks: any[]; clips: TimelineClipState[]; autoDucking?: AutoDuckingSettings; }
export type CaptionFontFamily = 'Kantumruy Pro' | 'Khmer OS Siemreap' | 'Khmer OS Muol Light' | 'Noto Sans Khmer' | 'Battambang' | 'Inter' | 'Montserrat' | 'Bebas Neue';
export type TextAnimationName = 'none' | 'fade' | 'pop' | 'slide-up' | 'bounce';
export type TextAnimationPreset = TextAnimationName;
export interface TextStyleConfig { content: string; fontFamily: CaptionFontFamily; fontSize: number; color: string; strokeColor: string; strokeWidth: number; backgroundColor?: string; inAnim: TextAnimationName; outAnim: TextAnimationName; loopAnim: TextAnimationName; animDurationSec: number; karaokeHighlight: boolean; words?: unknown; }
export type SpeedMode = 'custom' | 'curve';
export type SpeedPreset = 'Montage' | 'Hero' | 'Bullet' | 'Jump Cut' | 'Reset';
export interface SpeedPoint { x: number; y: number; }
export interface SpeedCurveConfig { mode: SpeedMode; speed: number; reversed: boolean; preset: SpeedPreset; points: SpeedPoint[]; }
export type TransformKeyframeProperty = 'x' | 'y' | 'scale' | 'rotation' | 'opacity';
export interface TransformKeyframe { id: string; time: number; value: number; property: TransformKeyframeProperty; }
export function evaluateKeyframes(keyframes: TransformKeyframe[], localTimeSec: number, fallbackValue: number) {
  const p = [...keyframes].sort((a, b) => a.time - b.time);
  if (!p.length) return fallbackValue;
  const a = p.filter((k) => k.time <= localTimeSec).at(-1) ?? p[0];
  const b = p.find((k) => k.time >= localTimeSec) ?? a;
  if (a === b) return a.value;
  const t = (localTimeSec - a.time) / Math.max(0.0001, b.time - a.time);
  return a.value + (b.value - a.value) * Math.max(0, Math.min(1, t));
}
export interface CaptionLayout { maxCharsPerLine: number; maxLines: 1 | 2; }
export interface CaptionWord { word: string; start: number; end: number; }
export interface TimeRange { start: number; end: number; }
export interface CaptionPreset { name: 'Classroom Clean' | 'Karaoke Cyan' | 'Lower Third'; y: number; style: TextStyle; }
