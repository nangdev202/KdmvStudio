/** The running one-click pipeline and, for the session, the transcripts, enrichment diagnostics, and audio it has made. */
import { create } from 'zustand';
import type { PipelineCue, PipelineStage } from '../types/autoPipeline';
import type { PipelineEnrichmentSummary } from '../utils/captionQc';

interface AutoPipelineState {
  /** By project and source media, so another video is transcribed afresh. */
  cache: Record<string, PipelineCue[]>;
  /** Post-transcription enrichment summary (characters, speaking rate, pauses, QC flags) by run key. */
  enrichment: Record<string, PipelineEnrichmentSummary>;
  key: string;
  stage: PipelineStage;
  message: string;
  running: boolean;
  paused: boolean;
  cancelled: boolean;
  begin: (key: string) => void;
  setCues: (key: string, cues: PipelineCue[]) => void;
  setEnrichment: (key: string, summary: PipelineEnrichmentSummary) => void;
  setStage: (stage: PipelineStage, message: string) => void;
  setPaused: (paused: boolean) => void;
  cancel: () => void;
  finish: (stage: 'complete' | 'failed' | 'cancelled', message: string) => void;
}

export const useAutoPipelineStore = create<AutoPipelineState>((set) => ({
  cache: {},
  enrichment: {},
  key: '',
  stage: 'idle',
  message: '',
  running: false,
  paused: false,
  cancelled: false,
  begin: (key) => set({ key, stage: 'idle', message: 'Starting…', running: true, paused: false, cancelled: false }),
  setCues: (key, cues) => set((s) => ({ cache: { ...s.cache, [key]: cues } })),
  setEnrichment: (key, summary) => set((s) => ({ enrichment: { ...s.enrichment, [key]: summary } })),
  setStage: (stage, message) => set({ stage, message }),
  setPaused: (paused) => set({ paused }),
  cancel: () => set({ cancelled: true, paused: false, message: 'Cancelling…' }),
  finish: (stage, message) => set({ stage, message, running: false, paused: false }),
}));
