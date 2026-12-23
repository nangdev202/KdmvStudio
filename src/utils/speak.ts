/** One line of speech through the voiceover route. */
import { useAiStore } from '../store/useAiStore';
import { useProjectStore } from '../store/useProjectStore';
import type { AudioGenResult, TtsGenRequest, TtsProviderId } from '../types/audioGen';
import { providerChain, runRoute } from './aiRouter';
import { DEFAULT_SPEAKER } from './dubbing';

export async function speak(req: TtsGenRequest) {
  await useAiStore.getState().refresh();
  const { settings } = useAiStore.getState();
  const chain = providerChain('voiceover', {
    preferred: req.provider ?? settings.voiceover,
    allowCloudFallback: settings.allowCloudFallback,
    fallbackOrder: settings.voiceFallbackOrder,
  });
  return runRoute(chain, async (chosen) => {
    const provider = chosen as TtsProviderId;
    const voiceProfile = provider.startsWith('voxcpm2')
      ? req.voiceProfile ?? useProjectStore.getState().speakerVoiceProfiles[DEFAULT_SPEAKER]
      : undefined;
    const result = await window.kdmv!.ttsSynthesize({
      text:req.text,language:req.language,voiceId:req.voiceId,provider,voiceProfile,
      speed:req.speed,pitchSemitones:req.pitchSemitones,
    });
    if (!result.ok || !result.filePath) throw new Error(result.error ?? 'No audio was made.');
    return { ...result, role:'dialogue', suggestedName:`VO_${req.language.toUpperCase()}_${Date.now()}`, words:undefined } satisfies AudioGenResult;
  });
}
