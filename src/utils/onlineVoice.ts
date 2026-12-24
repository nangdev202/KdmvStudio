/** Voices Translate-page lines with online VoxCPM2, one line at a time. */
import type { TtsSynthesizeRequest, TtsSynthesizeResult, VoiceProfile } from '../types/audioGen';
import type { TranslatorSegment, TranslatorSettings } from '../types/translator';
import { profileOf } from './voiceProfiles';
import { lineVoiceProfile } from './voiceModels';
import type { VoiceModelRecord } from '../types/voiceModel';

export function onlineRequest(
  segment: TranslatorSegment,
  settings: TranslatorSettings,
  videoPath?: string,
  profiles: Record<string, VoiceProfile> = {},
  models: Record<string, VoiceModelRecord> = {}
): TtsSynthesizeRequest {
  // a line with no profile follows the voice chosen for the whole video
  const slot = profileOf(segment.speaker ?? (settings.khmerVoice === 'voxcpm2-female' ? 'female' : 'male'), settings.voiceProfiles);
  // a character's voice keeps its clips and backend choice, so the app can route it
  const character = lineVoiceProfile(segment, profiles, models, videoPath);
  const recording = settings.voiceRefs?.[slot.id];
  return {
    text: segment.khmerText.trim(),
    language: 'km',
    provider: 'voxcpm2_remote',
    speed: settings.speechSpeed,
    targetDurationMs: Math.round(Math.max(0.2, segment.endSec - segment.startSec) * 1000),
    fitMode: 'tempo-stretch',
    voiceProfile: character
      ? { ...character, designPrompt: slot.style }
      : recording
      // the description is what a server that takes no sample speaks from
      ? { provider: 'voxcpm2_remote', mode: 'clone', referenceAudioPath: recording, designPrompt: slot.style }
      : { provider: 'voxcpm2_remote', mode: 'design', designPrompt: slot.style },
    // the user picked the online engine: no silent switch to another voice
    route: { primaryProvider: 'voxcpm2_remote', fallbackOrder: [], timeoutMs: 120_000, retries: 2 },
  };
}

export function onlinePatch(segment: TranslatorSegment, result: TtsSynthesizeResult) {
  if (!result.ok || !result.filePath) return { status: 'error', audioPath: null, audioDurationSec: 0, appliedSpeed: 1 };
  const duration = result.durationSec ?? 0;
  return {
    status: duration > (segment.endSec - segment.startSec) * 1.05 ? 'overflow' : 'OK',
    audioPath: result.filePath,
    audioDurationSec: duration,
    appliedSpeed: 1,
  };
}
