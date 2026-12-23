/** The loudness target and the last measurement, shared by the Audio panel and the Export window. */
import { create } from 'zustand';
import { load, store } from '../utils/storage';
import { targetOf, type LoudnessReading, type LoudnessTargetId } from '../utils/loudness';
import { useTimelineStore } from './useTimelineStore';

interface MasteringStore {
  target: LoudnessTargetId;
  reading: LoudnessReading | null;
  /** The timeline that was measured; an edit makes the reading out of date. */
  measured: unknown;
  busy: boolean;
  message: string;
  setTarget: (target: LoudnessTargetId) => void;
  measure: () => Promise<void>;
}

export const useMasteringStore = create<MasteringStore>((set, get) => ({
  target: load<LoudnessTargetId>('kdmv.loudnessTarget', 'off'),
  reading: null,
  measured: null,
  busy: false,
  message: '',
  setTarget: (target) => {
    store('kdmv.loudnessTarget', target);
    set({ target });
  },
  measure: async () => {
    if (get().busy) return;
    if (!window.kdmv) return set({ message: 'Measuring works only in the desktop app.' });
    const { tracks, clips, autoDucking } = useTimelineStore.getState();
    set({ busy: true, message: '' });
    try {
      // the reading does not depend on the target; FFmpeg only needs one to run
      const target = targetOf(get().target) ?? { i: -14, tp: -1, lra: 11 };
      const result = await window.kdmv.measureLoudness({ project: { tracks, clips, autoDucking }, target });
      if (!result.ok) throw new Error(result.error);
      set({ reading: result.measured ?? null, measured: clips, message: result.measured ? '' : 'The timeline is silent.' });
    } catch (error) {
      set({ reading: null, message: error instanceof Error ? error.message : String(error) });
    } finally {
      set({ busy: false });
    }
  },
}));
