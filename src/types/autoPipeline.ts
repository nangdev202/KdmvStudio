import type { CaptionWord, TimelineClipState } from './editor';
import type { CaptionQcIssue } from '../utils/khmerCaptions';

export type PipelineCueStatus = 'pending' | 'translated' | 'voiced' | 'inserted' | 'failed';
export type PipelineStage = 'idle' | 'transcribing' | 'translating' | 'checking' | 'voicing' | 'inserting' | 'complete' | 'failed' | 'cancelled';

/** One line on its way from speech to timeline. It keeps what was already made, so a retry does not redo it. */
export interface PipelineCue {
  /** Also the id of its caption clip; the voiceover clip is `vo-<cueId>`. */
  cueId: string;
  groupId: string;
  sourceClipId?: string;
  /** Timeline seconds. */
  startSec: number;
  endSec: number;
  sourceText: string;
  khmerText: string;
  /** Preserved word-level timings mapped to timeline seconds. */
  words?: CaptionWord[];
  speakerId?: string;
  speaker?: import('../utils/voiceProfiles').VoiceSlot;
  gender?: import('./audioGen').DetectedGender;
  genderConfidence?: number;
  pitchHz?: number | null;
  asrConfidence?: number;
  lowConfidence?: boolean;
  clippedWords?: boolean;
  speakingRateCps?: number;
  speakingRateWpm?: number;
  pauseBeforeSec?: number;
  pauseAfterSec?: number;
  assignedVoiceId?: string;
  qcIssues?: CaptionQcIssue[];
  status: PipelineCueStatus;
  error?: string;
  wavPath?: string;
  durationSec?: number;
  /** What the WAV was made from; while it matches, the line is not spoken again. */
  contentHash?: string;
}

/** The services a run is made of. Each long step gets the signal that cancels it. */
export interface PipelineAdapters {
  transcribe(signal: AbortSignal): Promise<PipelineCue[]>;
  /** Khmer text by cueId. A line left out counts as failed. */
  translate(cues: PipelineCue[], signal: AbortSignal): Promise<Map<string, string>>;
  autoFix?(cues: PipelineCue[]): PipelineCue[];
  contentHash(cue: PipelineCue): string;
  voice(cue: PipelineCue, signal: AbortSignal): Promise<{ path: string; durationSec: number }>;
  /** All or nothing. Returns the cues as they were placed. */
  insert(cues: PipelineCue[]): Promise<PipelineCue[]>;
}

export interface PipelineControl {
  /** Aborting it ends the run with an `AbortError`. */
  signal: AbortSignal;
  waitWhilePaused(): Promise<void>;
  onStage(stage: PipelineStage, message: string): void;
  onCues(cues: PipelineCue[]): void;
}

export interface PipelineDucking {
  duckMusicDb: number;
  attackMs: number;
  releaseMs: number;
}

export interface PipelineBatch {
  captions: TimelineClipState[];
  voiceovers: TimelineClipState[];
}
