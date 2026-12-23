/** The running dubbing job, the lines that failed and the panel's choices. It outlives the Voiceover tab. */
import { create } from 'zustand';
import type { SubtitleTtsItemResult } from '../types/audioGen';
import type { DubSettings } from '../utils/cueTiming';

interface DubStore {
  /** Voice and fit choices made this session, by project. */
  settings: Record<string, DubSettings>;
  setSettings: (project: string, settings: DubSettings) => void;
  progress: { completed: number; total: number } | null;
  cancelled: boolean;
  /** Error of each line whose last attempt failed, by subtitle id. */
  failed: Record<string, string>;
  start: (total: number) => void;
  step: (completed: number, total: number) => void;
  finish: (results: SubtitleTtsItemResult[]) => void;
  cancel: () => void;
}

export const useDubStore = create<DubStore>((set) => ({
  progress: null,
  cancelled: false,
  failed: {},
  settings: {},
  setSettings: (project, settings) => set((s) => ({ settings: { ...s.settings, [project]: settings } })),
  start: (total) => set({ progress: { completed: 0, total }, cancelled: false }),
  step: (completed, total) => set({ progress: { completed, total } }),
  finish: (results) =>
    set((s) => {
      const failed = { ...s.failed };
      for (const result of results) {
        if (result.ok) delete failed[result.clipId];
        else failed[result.clipId] = result.error ?? 'No audio was made.';
      }
      return { failed, progress: null };
    }),
  cancel: () => set({ cancelled: true }),
}));
