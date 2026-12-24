import { create } from 'zustand';
import { load, store } from '../utils/storage';
import type { AspectRatio } from '../types/editor';

export interface CaptionSettings {
  engine: 'builtin' | 'gemini';
  sourceLanguage: 'auto' | 'en' | 'km';
  translateToKhmer: boolean;
  bilingual: boolean;
  speakerDetection: boolean;
  karaokeHighlight: boolean;
  maxCharsPerLine: number;
  maxLines: 1 | 2;
}

export interface ExportDefaults extends CaptionSettings {
  resolution: '720p' | '1080p' | '4K';
  fps: 24 | 30 | 60;
  preset: 'veryfast' | 'medium' | 'slow';
  crf: number;
  autosaveFile: boolean;
  defaultAspectRatio: AspectRatio;
  autoSyncSubtitlesToTimeline: boolean;
  defaultSnapEnabled: boolean;
  defaultAutoDucking: boolean;
  hardwareAcceleration: boolean;
  /** Khmer Segments: play a line's voice when it is picked or newly generated. */
  autoPreview: boolean;
  /** Put the Khmer voice on the timeline as soon as it has been generated. */
  autoAddDubbed: boolean;
}

const initial: ExportDefaults = {
  resolution: '1080p',
  fps: 30,
  preset: 'medium',
  crf: 23,
  autosaveFile: true,
  defaultAspectRatio: '16:9',
  autoSyncSubtitlesToTimeline: true,
  defaultSnapEnabled: true,
  defaultAutoDucking: true,
  hardwareAcceleration: true,
  autoPreview: false,
  autoAddDubbed: true,
  engine: 'builtin',
  sourceLanguage: 'auto',
  translateToKhmer: false,
  bilingual: false,
  speakerDetection: false,
  karaokeHighlight: true,
  maxCharsPerLine: 32,
  maxLines: 2,
};

function persist(state: ExportDefaults) {
  store('kdmv.export', {
    resolution: state.resolution,
    fps: state.fps,
    preset: state.preset,
    crf: state.crf,
    autosaveFile: state.autosaveFile,
    defaultAspectRatio: state.defaultAspectRatio,
    autoSyncSubtitlesToTimeline: state.autoSyncSubtitlesToTimeline,
    defaultSnapEnabled: state.defaultSnapEnabled,
    defaultAutoDucking: state.defaultAutoDucking,
    hardwareAcceleration: state.hardwareAcceleration,
    autoPreview: state.autoPreview,
    autoAddDubbed: state.autoAddDubbed,
    engine: state.engine,
    sourceLanguage: state.sourceLanguage,
    translateToKhmer: state.translateToKhmer,
    bilingual: state.bilingual,
    speakerDetection: state.speakerDetection,
    karaokeHighlight: state.karaokeHighlight,
    maxCharsPerLine: state.maxCharsPerLine,
    maxLines: state.maxLines,
  });
}

export const useSettingsStore = create<
  ExportDefaults & {
    update: (next: Partial<ExportDefaults>) => void;
    resetDefaults: () => void;
  }
>((set, get) => ({
  ...initial,
  ...load<Partial<ExportDefaults>>('kdmv.export', {}),
  update: (next) => {
    set(next);
    persist(get());
  },
  resetDefaults: () => {
    set({ ...initial });
    persist(initial);
  },
}));
