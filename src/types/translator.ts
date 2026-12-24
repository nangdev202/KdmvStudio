import type { DetectedGender, DetectedSpeakerInfo } from './audioGen';
import type { ProfileChanges, VoiceSlot } from '../utils/voiceProfiles';

export interface TranslatorVideoMeta {
  filePath: string;
  fileName: string;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  videoCodec: string;
  audioCodec: string | null;
  hasAudio: boolean;
  fileSizeMb: number;
}

export type TranslatorSegmentStatus =
  | 'Pending'
  | 'Transcribed'
  | 'Imported'
  | 'Translated'
  | 'Edited'
  | 'OK'
  | 'overflow'
  | 'error';

export interface CharacterOverride {
  label?: string;
  gender?: DetectedGender;
  slot?: VoiceSlot;
}

export interface TranslatorSegment {
  /** A voice profile was picked for this line by hand, so it is used instead of the character's copied voice. */
  voiceOverride?: boolean;
  /** A built voice model picked for this line. */
  voiceModelId?: string;
  /** A song: its sound is never used to copy a voice. */
  singing?: boolean;
  index: number;
  startSec: number;
  endSec: number;
  originalText: string;
  khmerText: string;
  status: TranslatorSegmentStatus | string;
  audioPath?: string | null;
  audioDurationSec?: number;
  appliedSpeed?: number;
  /** Voice profile that speaks this line; unset lines use the chosen voice. */
  speaker?: VoiceSlot;
  /** Clustered speaker / character identifier (e.g. SPEAKER_01, SPEAKER_02). */
  speakerId?: string;
  /** Estimated or user-overridden voice gender. */
  gender?: DetectedGender;
  /** Confidence score (0..1) of automatic gender/pitch detection. */
  genderConfidence?: number;
  /** Median voiced fundamental frequency in Hz, when measurable. */
  pitchHz?: number | null;
  /** True when the user manually overrode gender/character/profile on this line. */
  speakerOverride?: boolean;
}

export interface TranslatorSettings {
  sourceLanguage: string;
  /** Use the subtitles shown in the video, when it has them. */
  readScreenText?: boolean;
  /** Zero-Skip / High-Recall transcription mode. */
  highRecall?: boolean;
  /** Pre-STT vocal isolation mode ('off' | 'auto' | 'always'). */
  vocalIsolation?: 'off' | 'auto' | 'always';
  asrModel: 'tiny' | 'base' | 'small' | 'medium' | 'large-v3-turbo' | 'large-v3';
  geminiModel: string;
  batchSize: number;
  ttsProvider: 'edge_tts' | 'gtts' | 'voxcpm2' | 'voxcpm2_remote';
  khmerVoice: string;
  speechSpeed: number;
  bgAudioVolume: number;
  /** Remove only the voices from the original sound, keeping its music and effects. */
  keepBackground?: boolean;
  /** Level of that music and effects track, 0 to 1 (100%). */
  musicVolume?: number;
  /** A recording to clone for a voice profile, instead of the built-in one. */
  voiceRefs?: Partial<Record<VoiceSlot, string>>;
  /** The user's own name and sound for a voice profile. */
  voiceProfiles?: ProfileChanges;
  /** Manual overrides per detected character ID (e.g. SPEAKER_01 -> female / custom label / slot). */
  characterOverrides?: Record<string, CharacterOverride>;
  muteOriginalAudio: boolean;
  burnSubtitles: boolean;
  voxcpmModelPath: string;
  voxcpmDevice: 'auto' | 'mps' | 'cuda' | 'cpu';
  voxcpmRefWav: string;
  voxcpmStylePrompt: string;
  voxcpmSteps: number;
  voxcpmPythonPath: string;
}

export type TranslatorLogLevel = 'INFO' | 'SUCCESS' | 'WARN' | 'ERROR';

export interface TranslatorLogEntry {
  id: string;
  time: string;
  level: TranslatorLogLevel;
  message: string;
}

export interface SpeakerDetectionUpdate {
  index: number;
  speaker?: VoiceSlot | null;
  speakerId?: string | null;
  gender?: DetectedGender;
  genderConfidence?: number;
  pitchHz?: number | null;
}

export type TranslatorWorkerEvent =
  | { action: string; type: 'progress'; percent: number; message: string }
  | { action: string; type: 'log'; level: TranslatorLogLevel; message: string }
  | { action: string; type: 'segment'; segment: TranslatorSegment }
  | { action: string; type: 'batch'; updates: Array<{ index: number; khmerText: string }> }
  | {
      action: string;
      type: 'speakers_detected';
      speakers: SpeakerDetectionUpdate[];
      characters?: DetectedSpeakerInfo[];
    }
  | {
      action: string;
      type: 'segment_dubbed';
      index: number;
      status: string;
      audioPath: string;
      audioDurationSec: number;
      appliedSpeed: number;
    };
