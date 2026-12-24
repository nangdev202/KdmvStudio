import type { CloneProvider, DetectedGender } from './audioGen';

export interface ReferenceClip {
  path: string;
  durationSec: number;
  /** Estimated from the clip itself: its loud parts over its quiet parts. */
  snrDb: number;
  startSec?: number;
}

/**
 * 'ready': a server or a trained file holds this character's model.
 * 'fallback-ref-only': no model was made; the voice is copied straight from the reference clips each time.
 */
export type VoiceModelStatus = 'ready' | 'training' | 'failed' | 'fallback-ref-only';

export interface VoiceModelRecord {
  id: string;
  characterId: string;
  name: string;
  detectedGender: DetectedGender;
  provider: CloneProvider;
  /** The server's voice id, a trained model file, or the joined reference recording. */
  modelOrRefId: string;
  referenceClips: ReferenceClip[];
  /** The clips joined into the one recording that is copied. Empty when building failed. */
  referenceAudioPath: string;
  sampleRate: number;
  createdAt: string;
  status: VoiceModelStatus;
  note?: string;
  sourceVideo?: string;
}
