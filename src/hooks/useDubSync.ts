import { useAiStore } from '../store/useAiStore';
import { useDubStore } from '../store/useDubStore';
import { useProjectStore } from '../store/useProjectStore';
import { useTimelineStore } from '../store/useTimelineStore';
import type { TimelineClipState } from '../types/editor';
import { isCaption } from '../utils/captionEdit';
import { DEFAULT_DUB_SETTINGS, outOfSync, type DubSettings, type SyncState, type VoiceContext } from '../utils/cueTiming';

export const projectKey = (project: { filePath?: string | null; title: string }) => project.filePath || project.title;

/** What the panel shows: the user's choices for this project, else what its voiceover was made with. */
export function effectiveSettings(clips: TimelineClipState[], chosen: DubSettings | undefined): DubSettings {
  return chosen ?? clips.find((c) => c.voiceRecipe)?.voiceRecipe?.settings ?? DEFAULT_DUB_SETTINGS;
}

let last: { inputs: unknown[]; result: Map<string, SyncState> } | undefined;

/** Worked out once per change, however many timeline clips ask. */
function statesFor(clips: TimelineClipState[], chosen: DubSettings | undefined, profiles: VoiceContext['profiles'], provider: string) {
  const inputs = [clips, chosen, profiles, provider];
  if (!last || inputs.some((value, i) => value !== last!.inputs[i])) {
    last = { inputs, result: outOfSync(clips.filter(isCaption), clips, { settings: effectiveSettings(clips, chosen), profiles, provider }) };
  }
  return last.result;
}

/** The sync state of every voiced subtitle, by subtitle id. */
export function useDubSync(): Map<string, SyncState> {
  const clips = useTimelineStore((s) => s.clips);
  const key = useProjectStore(projectKey);
  const profiles = useProjectStore((s) => s.speakerVoiceProfiles);
  const chosen = useDubStore((s) => s.settings[key]);
  const provider = useAiStore((s) => s.settings.voiceover);
  return statesFor(clips, chosen, profiles, provider);
}
