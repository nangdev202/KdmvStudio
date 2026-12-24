/** A voice cloned from each character in one video, used instead of the general male / female voices. */
import type { DetectedGender, VoiceProfile } from '../types/audioGen';
import type { VoxCpmSettings } from '../types/ai';
import type { TranslatorSegment, TranslatorSettings } from '../types/translator';
import { profileOf, slotForGender, slotVoices, type SlotVoice } from './voiceProfiles';

type Profiles = Record<string, VoiceProfile>;
type Line = Pick<TranslatorSegment, 'speakerId' | 'startSec' | 'endSec'>;

/** What the worker reports for one character it could make a recording of. */
export interface MadeVoice {
  speakerId: string;
  refWav: string;
  seconds: number;
  lines: number;
  references: string[];
  spans: Array<[number, number]>;
  /** The clips used, and other passing ones offered in their place. */
  clips: import('../types/voiceModel').ReferenceClip[];
  spare: import('../types/voiceModel').ReferenceClip[];
}

/** Character ids (CHAR_01…) repeat from video to video, so a copied voice only counts for the video it came from. */
export function characterRefs(profiles: Profiles, videoPath: string | undefined): Record<string, string> {
  if (!videoPath) return {};
  return Object.fromEntries(
    Object.entries(profiles).flatMap(([id, p]) =>
      p.character?.sourceVideo === videoPath && p.referenceAudioPath ? [[id, p.referenceAudioPath]] : []
    )
  );
}

/** The voice table the worker reads: the five profiles, plus one entry per character with its own recording. */
export function voicesForWorker(
  provider: string,
  settings: TranslatorSettings,
  videoPath: string | undefined,
  segments: ReadonlyArray<Pick<TranslatorSegment, 'speakerId' | 'speaker' | 'voiceModelId'>>,
  profiles: Profiles,
  models: Record<string, import('../types/voiceModel').VoiceModelRecord> = {}
): Record<string, SlotVoice> {
  const slots = slotVoices(provider, settings.voiceRefs, settings.voiceProfiles);
  const voices: Record<string, SlotVoice> = { ...slots };
  if (provider !== 'voxcpm2') return voices;
  for (const [speakerId, refWav] of Object.entries(characterRefs(profiles, videoPath))) {
    const slot = segments.find((s) => s.speakerId === speakerId && s.speaker)?.speaker ?? 'male';
    voices[speakerId] = { ...slots[slot], refWav };
  }
  for (const s of segments) {
    const model = s.voiceModelId ? models[s.voiceModelId] : undefined;
    if (model?.referenceAudioPath) voices[`model:${model.id}`] = { ...slots[s.speaker ?? 'male'], refWav: model.referenceAudioPath };
  }
  return voices;
}

/**
 * How a backend can use a character's recording. VoxCPM2 copies a voice straight from a sample, so nothing is
 * ever trained; vLLM-Omni takes no sample at all and speaks from the description instead.
 */
export function cloneSupport(provider: string, remoteType?: VoxCpmSettings['remoteType']): 'sample' | 'description' {
  return provider === 'voxcpm2_remote' && remoteType === 'openai' ? 'description' : 'sample';
}

/** The reusable voice profile registered for one character. */
export function characterProfile(
  made: MadeVoice,
  info: { videoPath: string; label: string; gender: DetectedGender; provider: string; remoteType?: VoxCpmSettings['remoteType']; settings: TranslatorSettings }
): VoiceProfile {
  const provider = info.provider === 'voxcpm2_remote' ? 'voxcpm2_remote' : 'voxcpm2_local';
  return {
    provider,
    mode: 'clone',
    referenceAudioPath: made.refWav,
    label: info.label,
    gender: info.gender,
    designPrompt: profileOf(slotForGender(info.gender) ?? 'male', info.settings.voiceProfiles).style,
    character: {
      characterId: made.speakerId,
      sourceVideo: info.videoPath,
      references: made.references,
      seconds: made.seconds,
      spans: made.spans,
      method: cloneSupport(provider, info.remoteType),
      fineTuned: false,
    },
  };
}

/** True when lines were moved to or from a character after its recording was made. */
export function voiceIsStale(profile: VoiceProfile, speakerId: string, segments: ReadonlyArray<Line>): boolean {
  const made = profile.character?.spans;
  if (!made) return false;
  const now = segments.filter((s) => s.speakerId === speakerId);
  return now.length !== made.length || now.some((s, i) => Math.abs(s.startSec - made[i][0]) > 0.05 || Math.abs(s.endSec - made[i][1]) > 0.05);
}

/** True when an online server could be asked. */
export function remoteConfigured(state: { settings: { providers: { voxcpm2_remote: { url?: string } }; voxcpm: VoxCpmSettings }; remoteUrlFromEnv: boolean }): boolean {
  return Boolean(state.settings.providers.voxcpm2_remote.url) || state.remoteUrlFromEnv || state.settings.voxcpm.remoteType === 'hf_space';
}

/**
 * True when a character's line must go through the voice router rather than the Translate page's own VoxCPM2
 * worker, which can only speak with VoxCPM2 on this computer.
 */
export function needsRouter(profile: VoiceProfile | undefined, voxcpm: Pick<VoxCpmSettings, 'cloneBackend' | 'localCloneEngine'>, configured: boolean): boolean {
  if (!profile?.character) return false;
  const choice = profile.cloneBackend ?? voxcpm.cloneBackend ?? 'auto';
  if (choice === 'voxcpm-remote' || (choice === 'auto' && configured)) return true;
  return (voxcpm.localCloneEngine ?? 'voxcpm2') !== 'voxcpm2';
}

export function nextCharacterId(known: Iterable<string | undefined>): string {
  const taken = new Set(known);
  let n = 1;
  while (taken.has(`CHAR_${String(n).padStart(2, '0')}`)) n++;
  return `CHAR_${String(n).padStart(2, '0')}`;
}
