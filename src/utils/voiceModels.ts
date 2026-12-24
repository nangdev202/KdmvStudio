/** Voice model records: how they are made, and which voice a line ends up with. */
import type { DetectedGender, VoiceProfile } from '../types/audioGen';
import type { TranslatorSegment } from '../types/translator';
import type { ReferenceClip, VoiceModelRecord } from '../types/voiceModel';
import { characterRefs } from './characterVoices';

export const SNR_GOOD = 20;
export const SNR_FAIR = 12;
export const SHORT_CLIP_SECONDS = 3;

export function clipBadges(clip: ReferenceClip): { tone: 'good' | 'fair' | 'poor'; snr: string; short: boolean } {
  const tone = clip.snrDb >= SNR_GOOD ? 'good' : clip.snrDb >= SNR_FAIR ? 'fair' : 'poor';
  return { tone, snr: `SNR ${Math.round(clip.snrDb)} dB`, short: clip.durationSec < SHORT_CLIP_SECONDS };
}

export interface Registration {
  ok: boolean;
  method?: 'registered' | 'sample' | 'description';
  voiceId?: string;
  note?: string;
  error?: string;
}

const shortHash = (text: string) => [...text].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7).toString(36);

export function voiceModelRecord(info: {
  characterId: string;
  name: string;
  gender: DetectedGender;
  videoPath: string;
  referenceAudioPath: string;
  clips: ReferenceClip[];
  sampleRate?: number;
  registration?: Registration;
  now?: Date;
}): VoiceModelRecord {
  const { registration: reg } = info;
  const registered = reg?.ok && reg.method === 'registered' && reg.voiceId;
  const createdAt = (info.now ?? new Date()).toISOString();
  return {
    // the same character of the same video keeps its id when rebuilt, so lines given this voice keep it
    id: `${info.characterId}-${shortHash(info.videoPath)}`,
    characterId: info.characterId,
    name: info.name,
    detectedGender: info.gender,
    provider: registered && !/\.pth$/i.test(reg.voiceId!) ? 'voxcpm-remote' : 'local-python',
    modelOrRefId: registered ? reg.voiceId! : info.referenceAudioPath,
    referenceClips: info.clips,
    referenceAudioPath: info.referenceAudioPath,
    sampleRate: info.sampleRate ?? 44100,
    createdAt,
    // a server that could not be reached leaves the clips usable, so that is not a failure
    status: !info.referenceAudioPath ? 'failed' : registered ? 'ready' : 'fallback-ref-only',
    ...(reg?.error ?? reg?.note ? { note: reg.error ?? reg.note } : {}),
    sourceVideo: info.videoPath,
  };
}

/** A stored model as a voice the speech service can use. */
export function profileFromModel(model: VoiceModelRecord): VoiceProfile {
  return {
    provider: 'voxcpm2_local',
    mode: 'clone',
    referenceAudioPath: model.referenceAudioPath,
    label: model.name,
    gender: model.detectedGender,
    // a voice the server keeps is asked for by its id; the sample still goes along in case it was dropped there
    ...(model.provider === 'voxcpm-remote' ? { voiceId: model.modelOrRefId } : {}),
    character: {
      characterId: model.characterId,
      sourceVideo: model.sourceVideo ?? '',
      references: model.referenceClips.map((c) => c.path),
      seconds: model.referenceClips.reduce((sum, c) => sum + c.durationSec, 0),
      spans: [],
      method: 'sample',
      fineTuned: false,
    },
  };
}

export const usable = (model: VoiceModelRecord | undefined): model is VoiceModelRecord =>
  Boolean(model && model.referenceAudioPath && model.status !== 'failed' && model.status !== 'training');

/**
 * The copied voice a line is spoken with, if any: a model picked for the line, else nothing when a general voice
 * was picked for it, else its character's own.
 */
export function lineVoiceProfile(
  segment: Pick<TranslatorSegment, 'speakerId' | 'voiceOverride' | 'voiceModelId'>,
  profiles: Record<string, VoiceProfile>,
  models: Record<string, VoiceModelRecord>,
  videoPath: string | undefined
): VoiceProfile | undefined {
  const picked = segment.voiceModelId ? models[segment.voiceModelId] : undefined;
  if (usable(picked)) return profileFromModel(picked);
  if (segment.voiceOverride) return undefined;
  return characterRefs(profiles, videoPath)[segment.speakerId ?? ''] ? profiles[segment.speakerId!] : undefined;
}
