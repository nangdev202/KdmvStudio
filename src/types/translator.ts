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

export interface TranslatorSegment {
  index: number;
  startSec: number;
  endSec: number;
  originalText: string;
  khmerText: string;
  status: TranslatorSegmentStatus | string;
  audioPath?: string | null;
  audioDurationSec?: number;
  appliedSpeed?: number;
}

export interface TranslatorSettings {
  sourceLanguage: string;
  asrModel: 'tiny' | 'base' | 'small' | 'medium';
  geminiModel: string;
  batchSize: number;
  ttsProvider: 'edge_tts' | 'gtts' | 'voxcpm2';
  khmerVoice: string;
  speechSpeed: number;
  bgAudioVolume: number;
  /** Remove only the voices from the original sound, keeping its music and effects. */
  keepBackground?: boolean;
  /** Level of that music and effects track, 0 to 1 (100%). */
  musicVolume?: number;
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

export type TranslatorWorkerEvent =
  | { action: string; type: 'progress'; percent: number; message: string }
  | { action: string; type: 'log'; level: TranslatorLogLevel; message: string }
  | { action: string; type: 'segment'; segment: TranslatorSegment }
  | { action: string; type: 'batch'; updates: Array<{ index: number; khmerText: string }> }
  | {
      action: string;
      type: 'segment_dubbed';
      index: number;
      status: string;
      audioPath: string;
      audioDurationSec: number;
      appliedSpeed: number;
    };
