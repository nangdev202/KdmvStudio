import type {
  CaptionFontFamily,
  CaptionStylePreset,
} from './captionPresets';
import type { TimelineClipState, VideoEffectConfig } from './editor';
import type { TextStyleConfig } from './timeline';
import type { VoiceProfile } from './audioGen';
export interface GlossaryTerm { source: string; translation: string; }
export interface ProjectState { tracks:any[]; clips:TimelineClipState[]; title?:string; media?:import('../store/useMediaStore').MediaItem[]; aspectRatio?:import('./editor').AspectRatio; beatMarkers?:number[]; speakerVoiceProfiles?: Record<string, VoiceProfile>; glossary?: GlossaryTerm[]; markers?: import('./editor').TimelineMarker[]; sequences?: import('./editor').SavedSequence[]; voiceModels?: Record<string, import('./voiceModel').VoiceModelRecord>; }
export interface CustomEffectPreset { id:string; name:string; effects:Omit<VideoEffectConfig,'id'>[]; }

export type CaptionPresetApplyTarget = 'selected' | 'all-subtitles';

export interface CustomCaptionPreset {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  badgeHex: string;
  yOffsetPx?: number;
  karaokeHighlightColor?: string;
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
  bilingual?: {
    enabled: boolean;
    fontFamily: CaptionFontFamily;
    color: string;
    scaleRatio: number;
  };
}

export interface MediaManifestEntry {
  clipId: string;
  fileName: string;
  absolutePath: string;
  relativePath?: string;
  fileSize?: number;
  mtimeMs?: number;
  mediaType: 'video' | 'audio' | 'image';
}

export interface CapProjFile {
  schemaVersion: 1;
  savedAt: string;
  appVersion: string;
  project: ProjectState;
  mediaManifest: MediaManifestEntry[];
  /** Optional custom caption presets saved with the project */
  customCaptionPresets?: CustomCaptionPreset[];
  customEffectPresets?: CustomEffectPreset[];
  /** Optional built-in preset override reference */
  activePresetId?: CaptionStylePreset['id'] | string;
}
