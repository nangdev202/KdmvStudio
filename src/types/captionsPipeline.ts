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
}

export interface TranscribeKeepMixResponse {
  ok: boolean;
  segments: KhmerCaptionSegment[];
  detectedLanguage?: string;
  stems?: StemSeparationResult;
  error?: string;
}
