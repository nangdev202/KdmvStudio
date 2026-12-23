import { create } from 'zustand';
import { load, store } from '../utils/storage';

export interface ExportDefaults { resolution: '720p' | '1080p' | '4K'; fps: 24 | 30 | 60; preset: 'veryfast' | 'medium' | 'slow'; crf: number; autosaveFile: boolean; }
const initial: ExportDefaults = { resolution: '1080p', fps: 30, preset: 'medium', crf: 23, autosaveFile: true };

export const useSettingsStore = create<ExportDefaults & { update: (next: Partial<ExportDefaults>) => void }>((set, get) => ({
  ...initial,
  ...load<Partial<ExportDefaults>>('kdmv.export', {}),
  update: next => {
    set(next);
    const { resolution, fps, preset, crf, autosaveFile } = get();
    store('kdmv.export', { resolution, fps, preset, crf, autosaveFile });
  },
}));
