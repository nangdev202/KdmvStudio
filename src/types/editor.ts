export type AssetTab = 'Media' | 'Audio' | 'Text' | 'Captions' | 'Translate' | 'Stickers' | 'Effects' | 'Transitions';
export type AspectRatio = '16:9' | '9:16' | '1:1' | '4:3';
export type TrackKind = 'video' | 'overlay' | 'audio' | 'text' | 'effect';
export type EffectCategory = 'Camera' | 'Retro' | 'Glow' | 'Distortion';
export interface EffectPreset { id:string; name:string; category:EffectCategory; intensity:number; speed:number; animated:boolean; trending?:boolean; color?:string; }
export interface VideoEffectConfig { id:string; presetId:string; enabled:boolean; intensity:number; speed:number; color?:string; }
export type ClipEffectInstance = VideoEffectConfig;
export interface Asset { id: string; name: string; type: AssetTab; color: string; duration?: string; }
export interface TimelineClip { id: string; name: string; track: TrackKind; start: number; width: number; color: string; effects?: VideoEffectConfig[]; }
import type { TransformKeyframe } from './timeline';
export interface Transform { x: number; y: number; scale: number; rotation: number; opacity: number; keyframes?: TransformKeyframe[]; }
export interface ClipProperties { transform: Transform; brightness: number; contrast: number; saturation: number; speed: number; volume: number; fadeIn: number; fadeOut: number; }
export type KeyframeProperty = keyof ClipProperties | keyof Transform;
export interface ClipKeyframe { id: string; time: number; property: KeyframeProperty; value: number; }
export type SpeedCurvePreset = 'Montage' | 'Hero' | 'Bullet' | 'Jump Cut';
export interface SpeedCurve { preset: SpeedCurvePreset; points: [{x:number;y:number},{x:number;y:number},{x:number;y:number},{x:number;y:number}]; }
export type MaskShape = 'none'|'linear'|'mirror'|'circle'|'rectangle'|'heart';
export interface ChromaKeyConfig { enabled:boolean; color:string; similarity:number; smoothness:number; spillSuppression:number; }
export interface MaskConfig { shape:MaskShape; feather:number; invert:boolean; x:number; y:number; scale:number; rotation:number; }
export type ChromaKey=ChromaKeyConfig; export type Mask=MaskConfig;
export type TextAnimationPreset = 'none'|'Fade'|'Pop'|'Typewriter'|'Slide Up'|'Slide Down'|'Zoom In'|'Bounce'|'Pulse'|'Float'|'Glow'|'Jitter';
export type FilterPreset = 'none'|'Cinematic'|'Warm Film'|'Teal & Orange'|'B&W'|'Vintage'|'Noir'|'Cool'|'Sunset'|'Cyber Neon'|'Khmer Cinema';
export type ClipEffect = 'none'|'shake'|'glitch'|'grain'|'invert';
export type VoiceEffectPreset = 'none'|'deep'|'chipmunk'|'robot'|'echo'|'megaphone'|'studio';
export interface BeatMarker { id:string; time:number; }
export interface AudioData { peaks:number[]; }
export interface CaptionWord { word:string; start:number; end:number; }
export type TransitionType='none'|'Fade'|'Dissolve'|'Slide'|'Zoom'|'Wipe Left'|'Wipe Right'|'Flash'; export interface TransitionMeta { type:TransitionType; durationSec:number; clipAId:string; clipBId:string; }
export interface Adjustments { temperature:number; tint:number; saturation:number; exposure:number; contrast:number; highlights:number; shadows:number; vignette:number; sharpen:number; filter:FilterPreset; }
export interface TextStyle { fontFamily: 'Inter'|'Kantumruy Pro'|'Khmer OS Siemreap'|'Khmer OS Muol Light'|'Noto Sans Khmer'|'Battambang'|'Montserrat'|'Bebas Neue'; stroke: number; dropShadow: boolean; backgroundPill: boolean; animationIn: TextAnimationPreset; animationOut: TextAnimationPreset; animationLoop: TextAnimationPreset; animationDuration: number; karaoke: boolean; karaokeHighlight: boolean; color?: string; secondaryColor?: string; fontSize?: number; strokeColor?: string; backgroundColor?: string; backgroundOpacity?: number; boxPadding?: number; highlightColor?: string; bold?: boolean; italic?: boolean; }
import type { SpeedCurveConfig } from './timeline';
export interface ClipLut { path: string; name: string; /** 0..1 */ intensity: number; }
export interface TimelineClipState {
  dialogueStems?: { source: string; vocals: string; music: string };
  dialogueMuted?: boolean;
  /** On a pipeline voiceover: the caption it speaks. */ cueId?: string; /** On a voiceover clip: the choices it was made with, to re-align or compare it later. */ voiceRecipe?: import('../utils/cueTiming').VoiceRecipe; /** On a transcribed caption: how sure the recogniser was, 0..1. */ asrConfidence?: number; /** On a voiceover clip: what it was spoken from, to tell when the cue has changed since. */ voiceSignature?: string; /** Compound clips this one is inside, innermost first. */ compound?: Array<{ id: string; name: string }>; lut?: ClipLut; blur?: number; effect?: ClipEffect; effects?: VideoEffectConfig[]; mirror?: boolean; freeze?: boolean; adjustments?: Adjustments; captionWords?: CaptionWord[]; secondaryText?: string; speakerId?: string; detectedGender?: import('./audioGen').DetectedGender; genderConfidence?: number; speakerPitchHz?: number | null; captionLanguage?: 'km'|'en'|'auto'; id: string; trackId: string; type: TrackKind; src: string; audio?: AudioData; proxySrc?: string; proxyStatus?: 'queued'|'encoding'|'ready'|'error'; startTime: number; duration: number; inPoint: number; outPoint: number; transform: Transform; transitions?: TransitionMeta[]; speedConfig?: SpeedCurveConfig; textStyle?: TextStyle; chromaKey?: ChromaKey; mask?: Mask; waveform?: number[]; pitch?: number; denoise?: boolean; voiceEffect?: VoiceEffectPreset; normalizeAudio?: boolean; audioRole?: 'dialogue'|'music'|'sfx'; duckAmount?: number; duckAttackMs?: number; duckReleaseMs?: number; brightness?: number; contrast?: number; saturation?: number; speed?: number; speedMode?: 'normal'|'curve'; speedCurve?: SpeedCurve; reversed?: boolean; volume?: number; fadeIn?: number; fadeOut?: number; keyframes?: ClipKeyframe[]; name: string; color: string; groupId?: string; }
export interface EditorState { activeTab: AssetTab; selectedClipId: string | null; isPlaying: boolean; aspectRatio: AspectRatio; zoom: number; }

export interface TimelineMarker { id: string; time: number; note: string; color: string; }
/** A compound kept for reuse; its clips start at 0. */
export interface SavedSequence { id: string; name: string; clips: TimelineClipState[]; }
