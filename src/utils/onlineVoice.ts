/** Voices Translate-page lines with online VoxCPM2, one line at a time. */
import type { TtsSynthesizeRequest, TtsSynthesizeResult } from '../types/audioGen';
import type { TranslatorSegment, TranslatorSettings } from '../types/translator';
import { VOICE_SLOTS } from './voiceProfiles';

export function onlineRequest(segment: TranslatorSegment, settings: TranslatorSettings): TtsSynthesizeRequest {
  // a line with no profile follows the voice chosen for the whole video
  const slot = VOICE_SLOTS.find((s) => s.id === (segment.speaker ?? (settings.khmerVoice === 'voxcpm2-female' ? 'female' : 'male')))!;
  const recording = settings.voiceRefs?.[slot.id];
  return {
    text: segment.khmerText.trim(),
    language: 'km',
    provider: 'voxcpm2_remote',
    speed: settings.speechSpeed,
    targetDurationMs: Math.round(Math.max(0.2, segment.endSec - segment.startSec) * 1000),
    fitMode: 'tempo-stretch',
    voiceProfile: recording
      ? { provider: 'voxcpm2_remote', mode: 'clone', referenceAudioPath: recording }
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
