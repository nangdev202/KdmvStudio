/** The running one-click pipeline and, for the session, the transcripts and audio it has already made. */
import { create } from 'zustand';
import type { PipelineCue, PipelineStage } from '../types/autoPipeline';

interface AutoPipelineState {
  /** By project and source media, so another video is transcribed afresh. */
  cache: Record<string, PipelineCue[]>;
  key: string;
  stage: PipelineStage;
  message: string;
  running: boolean;
  paused: boolean;
  cancelled: boolean;
  begin: (key: string) => void;
  setCues: (key: string, cues: PipelineCue[]) => void;
  setStage: (stage: PipelineStage, message: string) => void;
  setPaused: (paused: boolean) => void;
  cancel: () => void;
  finish: (stage: 'complete' | 'failed' | 'cancelled', message: string) => void;
}

export const useAutoPipelineStore = create<AutoPipelineState>((set) => ({
  cache: {},
  key: '',
  stage: 'idle',
  message: '',
  running: false,
  paused: false,
  cancelled: false,
  begin: (key) => set({ key, stage: 'idle', message: 'Starting…', running: true, paused: false, cancelled: false }),
  setCues: (key, cues) => set((s) => ({ cache: { ...s.cache, [key]: cues } })),
  setStage: (stage, message) => set({ stage, message }),
  setPaused: (paused) => set({ paused }),
  cancel: () => set({ cancelled: true, paused: false, message: 'Cancelling…' }),
  finish: (stage, message) => set({ stage, message, running: false, paused: false }),
}));
