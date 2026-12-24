import type { DetectedGender, DetectedSpeakerInfo } from './audioGen';
import type { CaptionWord } from './timeline';
import type { VoiceSlot } from '../utils/voiceProfiles';

export interface StemSeparationResult {
  clipId: string;
  vocalsPath: string;
  accompanimentPath: string;
  sampleRate: number;
}

export interface KhmerCaptionSegment {
  reference?: { score?: number; reject?: string; startFrame?: number; endFrame?: number };
  id: string;
  startSec: number;
  endSec: number;
  text: string;
  words: CaptionWord[];
  speakerId?: string;
  speaker?: VoiceSlot;
  gender?: DetectedGender;
  genderConfidence?: number;
  pitchHz?: number | null;
  confidence?: number;
  noSpeechProb?: number;
  compressionRatio?: number;
  lowConfidence?: boolean;
}

export type WhisperModelSize = 'tiny' | 'base' | 'small' | 'medium' | 'large-v3-turbo' | 'large-v3';
export type AsrLanguageCode = 'km' | 'en' | 'th' | 'vi' | 'zh' | 'ja' | 'ko' | 'fr' | 'auto';
export type VocalIsolationMode = 'off' | 'auto' | 'always';

export interface VadSensitivityConfig {
  /** Silero VAD speech probability threshold (0..1). Safe defaults: 0.30 standard, 0.20 high-recall. */
  vadThreshold?: number;
  /** Minimum silence duration in ms before splitting speech. Safe defaults: 400 standard, 550 high-recall. */
  minSilenceDurationMs?: number;
  /** Minimum speech duration in ms so brief Khmer particles/syllables are preserved. Default: 80. */
  minSpeechDurationMs?: number;
  /** Padding in ms around each VAD speech region to preserve soft consonant onsets/codas. Default: 280 (360 high-recall). */
  speechPadMs?: number;
  /** RMS threshold (0..1) for optional post-ASR silence edge trimming. Default: 0.008 (0.004 high-recall). */
  silenceRmsThreshold?: number;
  /** Padding in seconds around sound energy windows when trimming. Default: 0.20. */
  silencePadSec?: number;
}

export interface ChunkingConfig {
  /** Maximum chunk length in seconds (<= 30s Whisper encoder window). Default: 20. */
  chunkLengthSec?: number;
  /** Overlap in seconds between split chunks for boundary stitching. Default: 2.0 in high-recall. */
  chunkOverlapSec?: number;
}

export type TranscribeQcReason =
  | 'vad-unvoiced-gap-with-energy'
  | 'whisper-empty-region'
  | 'low-confidence'
  | 'high-no-speech-prob'
  | 'high-compression-ratio'
  | 'overlap-deduplicated'
  | 'bgm-detected';

export interface TranscribeQcInterval {
  startSec: number;
  endSec: number;
  reason: TranscribeQcReason;
  detail: string;
  confidence?: number;
  noSpeechProb?: number;
  compressionRatio?: number;
  rmsDb?: number;
  segmentId?: string;
  text?: string;
}

export interface TranscribeQcReport {
  mode: 'standard' | 'high-recall';
  audioDurationSec: number;
  speechCoverageSec: number;
  bgmDetected: boolean;
  bgmRatio?: number;
  snrDb?: number;
  vocalIsolationApplied: boolean;
  vocalIsolationMethod?: 'demucs' | 'ffmpeg-bandpass' | 'none';
  chunksProcessed: number;
  overlapMerges: number;
  rescueDecodedChunks?: number;
  lowConfidenceCount: number;
  flaggedIntervals: TranscribeQcInterval[];
}

export interface TranscribeKeepMixRequest {
  characterReferences?: boolean;
  existingStems?: { source: string; vocals: string; music: string };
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
  /** Use the subtitles shown in the video instead of listening, when it has them. */
  readScreenText?: boolean;
  /** Pull segment edges in to the audible speech. */
  trimSilence?: boolean;
  /** Enable Zero-Skip / High-Recall mode (sensitive VAD, overlapping chunks + stitching, auto vocal isolation on BGM, rescue decoding, QC output). */
  highRecall?: boolean;
  /** Pre-STT vocal isolation policy: 'off', 'auto' (isolate when BGM/SFX detected), or 'always'. */
  vocalIsolation?: VocalIsolationMode;
  /** Configurable VAD & silence trimming sensitivity overrides. */
  vadConfig?: VadSensitivityConfig;
  /** Configurable chunk length & overlap overrides. */
  chunkConfig?: ChunkingConfig;
  /** Confidence threshold (0..1) below which segments are flagged in QC output (never dropped). Default: 0.45. */
  lowConfidenceThreshold?: number;
}

export interface TranscribeKeepMixResponse {
  referenceJob?: string;
  cancelled?: boolean;
  ok: boolean;
  segments: KhmerCaptionSegment[];
  characters?: DetectedSpeakerInfo[];
  detectedLanguage?: string;
  stems?: StemSeparationResult;
  /** Debug/QC report detailing low-confidence, unvoiced energy, BGM isolation, and overlap stitching. */
  qcReport?: TranscribeQcReport;
  /** Things that were asked for but could not be done. */
  warnings?: string[];
  error?: string;
}
