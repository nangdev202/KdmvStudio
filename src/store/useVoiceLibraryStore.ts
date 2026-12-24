/** Voices kept for use in any project, and the reference clips being reviewed before building. */
import { create } from 'zustand';
import type { VoiceModelRecord } from '../types/voiceModel';
import type { MadeVoice } from '../utils/characterVoices';
import { load, store } from '../utils/storage';

const KEY = 'kdmv.voiceLibrary';
const bridge = () => (typeof window === 'undefined' ? undefined : window.kdmv);

interface Draft {
  videoPath: string;
  voices: MadeVoice[];
  reasons: Record<string, string>;
  /** The separated music and effects, to put under the dubbed voices. */
  music?: string;
  /** Which lines were marked as songs when the clips were picked. */
  songs?: string;
}

interface VoiceLibrary {
  models: Record<string, VoiceModelRecord>;
  draft: Draft | null;
  setDraft: (draft: Draft | null) => void;
  /** Replaces the kept clips of one character in the draft. */
  setClips: (speakerId: string, clips: MadeVoice['clips']) => void;
  /** Copies the recordings somewhere lasting and lists the voice. */
  keep: (model: VoiceModelRecord) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

export const useVoiceLibraryStore = create<VoiceLibrary>((set, get) => {
  const save = (models: Record<string, VoiceModelRecord>) => {
    set({ models });
    store(KEY, models);
  };
  return {
    models: load<Record<string, VoiceModelRecord>>(KEY, {}),
    draft: null,
    setDraft: (draft) => set({ draft }),
    setClips: (speakerId, clips) => {
      const draft = get().draft;
      if (draft) set({ draft: { ...draft, voices: draft.voices.map((v) => (v.speakerId === speakerId ? { ...v, clips } : v)) } });
    },
    keep: async (model) => {
      const files = [model.referenceAudioPath, ...model.referenceClips.map((c) => c.path)];
      // without the desktop bridge the record still points at the original files
      const copied = (await bridge()?.voiceLibraryKeep?.({ id: model.id, files })) ?? files;
      const [referenceAudioPath, ...clips] = copied;
      save({
        ...get().models,
        [model.id]: {
          ...model,
          referenceAudioPath,
          modelOrRefId: model.modelOrRefId === model.referenceAudioPath ? referenceAudioPath : model.modelOrRefId,
          referenceClips: model.referenceClips.map((c, i) => ({ ...c, path: clips[i] ?? c.path })),
        },
      });
    },
    remove: async (id) => {
      const { [id]: _gone, ...rest } = get().models;
      save(rest);
      await bridge()?.voiceLibraryRemove?.(id);
    },
  };
});
