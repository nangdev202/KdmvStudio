/** Whether moving or restyling one caption changes all of them. Remembered between runs. */
import { create } from 'zustand';

const KEY = 'kdmv-caption-apply-all';
const stored = () => typeof localStorage === 'undefined' || localStorage.getItem(KEY) !== '0';

export const useCaptionScope = create<{ all: boolean; setAll: (all: boolean) => void }>((set) => ({
  all: stored(),
  setAll: (all) => {
    if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, all ? '1' : '0');
    set({ all });
  },
}));
