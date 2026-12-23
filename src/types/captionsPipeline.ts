import type { CaptionWord } from './timeline';

export interface StemSeparationResult {
  clipId: string;
  vocalsPath: string;
  accompanimentPath: string;
  sampleRate: number;
}

export interface KhmerCaptionSegment {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
  words: CaptionWord[];
  speakerId?: string;
  confidence?: number;
}

export type WhisperModelSize = 'tiny' | 'base' | 'small' | 'medium' | 'large-v3-turbo' | 'large-v3';
export type AsrLanguageCode = 'km' | 'en' | 'th' | 'vi' | 'zh' | 'ja' | 'ko' | 'fr' | 'auto';

export interface TranscribeKeepMixRequest {
  requestId?: string;
  clipId: string;
  sourcePath: string;
  language: AsrLanguageCode;
  /** Whisper model; default is large-v3-turbo or large-v3 */
  model?: WhisperModelSize;
  /** Keep original audio clip untouched on timeline */
  preserveOriginalAudio: boolean;
  /** Optional: also separate & add BGM/SFX accompaniment stem as a separate audio track */
  createAccompanimentTrack?: boolean;
  /** Optional: duck BGM volume slightly during speech on export */
  duckMusicDb?: number;
  /** Label who is speaking. Needs pyannote.audio and an HF_TOKEN; without them segments come back unlabelled with a warning. */
  speakerLabels?: boolean;
  /** Pull segment edges in to the audible speech. */
  trimSilence?: boolean;
}

export interface TranscribeKeepMixResponse {
  cancelled?: boolean;
  ok: boolean;
  segments: KhmerCaptionSegment[];
  detectedLanguage?: string;
  stems?: StemSeparationResult;
  /** Things that were asked for but could not be done. */
  warnings?: string[];
  error?: string;
}
