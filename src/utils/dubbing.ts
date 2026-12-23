/** Speaks subtitle lines one by one, keeping each speaker's voice the same. */
import type { SpeakerVoiceProfile, SubtitleTtsItem, SubtitleTtsItemResult, TtsProviderId } from '../types/audioGen';
import { runRoute } from './aiRouter';

export interface DubCue {
  item: SubtitleTtsItem;
  /** `speakerId` of the subtitle; lines without one share a voice. */
  speaker?: string;
}

export interface DubOptions {
  chain: TtsProviderId[];
  profiles: Record<string, SpeakerVoiceProfile>;
  generate: (item: SubtitleTtsItem) => Promise<SubtitleTtsItemResult>;
  /** Called when a speaker's first line becomes the sample for the rest, so it can be saved with the project. */
  onProfile?: (speaker: string, profile: SpeakerVoiceProfile) => void;
  onProgress?: (completed: number, total: number) => void;
  isCancelled?: () => boolean;
}

export const DEFAULT_SPEAKER = 'default';

/** When the voiceover of each line that is staying as it is stops speaking, by subtitle id. */
export function keptVoiceEnds(
  clips: ReadonlyArray<{ id: string; startTime: number; duration: number }>,
  regenerating: ReadonlySet<string>
): Map<string, number> {
  const ends = new Map<string, number>();
  for (const clip of clips) {
    const subtitleId = clip.id.startsWith('vo-') ? clip.id.slice(3) : '';
    if (subtitleId && !regenerating.has(subtitleId)) ends.set(subtitleId, clip.startTime + clip.duration);
  }
  return ends;
}

export async function dubCues(cues: DubCue[], options: DubOptions): Promise<SubtitleTtsItemResult[]> {
  const profiles = { ...options.profiles };
  const results: SubtitleTtsItemResult[] = [];
  for (const [index, cue] of cues.entries()) {
    if (options.isCancelled?.()) break;
    const speaker = cue.speaker ?? DEFAULT_SPEAKER;
    try {
      const routed = await runRoute(
        options.chain,
        async (chosen) => {
          const provider = chosen as TtsProviderId;
          const local = provider.startsWith('voxcpm2');
          const profile: SpeakerVoiceProfile | undefined = local
            ? { mode: 'preset', voiceId: cue.item.voiceId, ...profiles[speaker], provider }
            : undefined;
          const result = await options.generate({ ...cue.item, provider, voiceProfile: profile });
          if (!result.ok || !result.filePath) throw new Error(result.error ?? 'No audio was made.');
          // VoxCPM2 invents a new voice on every call unless it is given one to copy
          if (profile && !profile.referenceAudioPath) {
            const anchored = { ...profile, referenceAudioPath: result.filePath, referenceTranscript: cue.item.text };
            profiles[speaker] = anchored;
            options.onProfile?.(speaker, anchored);
          }
          return result;
        },
        options.isCancelled
      );
      results.push(routed.value);
    } catch (error) {
      // a cancelled line has not failed
      if (options.isCancelled?.()) break;
      results.push({ clipId: cue.item.clipId, ok: false, error: error instanceof Error ? error.message : String(error) });
    }
    options.onProgress?.(index + 1, cues.length);
  }
  return results;
}
