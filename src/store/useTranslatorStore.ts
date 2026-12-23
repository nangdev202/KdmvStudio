import { create } from 'zustand';
import type {
  TranslatorLogEntry,
  TranslatorLogLevel,
  TranslatorSegment,
  TranslatorSettings,
  TranslatorVideoMeta,
} from '../types/translator';
import { currentGeminiModel, DEFAULT_GEMINI_MODEL } from '../utils/aiCost';
import { attachAutosave } from './translatorAutosave';

export type TranslatorTab = 'transcribe' | 'translate' | 'dub';
export type StatusFilter = 'all' | 'ok' | 'overflow' | 'error';

interface TranslatorStore {
  video: TranslatorVideoMeta | null;
  detectedLanguage: string | null;
  extractedAudioPath: string | null;
  segments: TranslatorSegment[];
  selectedIndex: number | null;
  settings: TranslatorSettings;
  activeTab: TranslatorTab;
  searchQuery: string;
  statusFilter: StatusFilter;
  busyAction: string | null;
  previewingIndex: number | null;
  progress: number;
  statusMessage: string;
  logsCollapsed: boolean;
  logs: TranslatorLogEntry[];
  configLoaded: boolean;

  setVideo: (video: TranslatorVideoMeta | null) => void;
  setDetectedLanguage: (lang: string | null) => void;
  setExtractedAudioPath: (path: string | null) => void;
  setSegments: (segments: TranslatorSegment[]) => void;
  appendSegment: (seg: TranslatorSegment) => void;
  applyTranslations: (updates: Array<{ index: number; khmerText: string }>) => void;
  updateOriginalText: (index: number, originalText: string) => void;
  updateKhmerText: (index: number, khmerText: string) => void;
  updateSegmentTime: (index: number, startSec: number, endSec: number) => void;
  addManualSegment: (startSec: number) => void;
  deleteSegment: (index: number) => void;
  updateSegmentDub: (
    index: number,
    patch: { status: string; audioPath?: string | null; audioDurationSec?: number; appliedSpeed?: number }
  ) => void;
  setSelectedIndex: (index: number | null) => void;
  setSpeaker: (index: number, speaker: TranslatorSegment['speaker']) => void;
  /** Voice detection: lines keep the sound they have until voices are generated again. */
  applySpeakers: (speakers: Array<{ index: number; speaker: TranslatorSegment['speaker'] }>) => void;
  patchSettings: (patch: Partial<TranslatorSettings>, persist?: boolean) => void;
  hydrateConfig: () => Promise<void>;
  setActiveTab: (tab: TranslatorTab) => void;
  setSearchQuery: (q: string) => void;
  setStatusFilter: (f: StatusFilter) => void;
  setBusyAction: (action: string | null) => void;
  setPreviewingIndex: (index: number | null) => void;
  setProgress: (percent: number, message?: string) => void;
  toggleLogsCollapsed: () => void;
  appendLog: (level: TranslatorLogLevel, message: string) => void;
  clearLogs: () => void;
}

const DEFAULT_SETTINGS: TranslatorSettings = {
  sourceLanguage: 'auto',
  asrModel: 'large-v3',
  geminiModel: DEFAULT_GEMINI_MODEL,
  batchSize: 25,
  ttsProvider: 'voxcpm2',
  khmerVoice: 'voxcpm2-male',
  speechSpeed: 1.0,
  bgAudioVolume: 0.2,
  muteOriginalAudio: false,
  burnSubtitles: false,
  voxcpmModelPath: 'openbmb/VoxCPM2',
  voxcpmDevice: 'auto',
  voxcpmRefWav: '',
  voxcpmStylePrompt: '',
  voxcpmSteps: 10,
  voxcpmPythonPath: '',
};

function nowStamp(): string {
  const d = new Date();
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
}

export const useTranslatorStore = create<TranslatorStore>((set, get) => ({
  video: null,
  detectedLanguage: null,
  extractedAudioPath: null,
  segments: [],
  selectedIndex: null,
  settings: { ...DEFAULT_SETTINGS },
  activeTab: 'transcribe',
  searchQuery: '',
  statusFilter: 'all',
  busyAction: null,
  previewingIndex: null,
  progress: 0,
  statusMessage: 'Ready',
  logsCollapsed: false,
  logs: [
    {
      id: 'init-1',
      time: nowStamp(),
      level: 'INFO',
      message: 'AI Khmer Translator Studio ready. Import a video to begin.',
    },
  ],
  configLoaded: false,

  setVideo: (video) =>
    set({
      video,
      detectedLanguage: null,
      extractedAudioPath: null,
      segments: [],
      selectedIndex: null,
      progress: 0,
      statusMessage: video ? `Loaded: ${video.fileName}` : 'Ready',
    }),
  setDetectedLanguage: (detectedLanguage) => set({ detectedLanguage }),
  setExtractedAudioPath: (extractedAudioPath) => set({ extractedAudioPath }),
  setSegments: (segments) => set({ segments, selectedIndex: segments.length ? segments[0].index : null }),
  appendSegment: (seg) => set((s) => ({ segments: [...s.segments, seg] })),
  applyTranslations: (updates) =>
    set((s) => {
      const map = new Map(updates.map((u) => [u.index, u.khmerText]));
      return {
        segments: s.segments.map((seg) =>
          map.has(seg.index)
            ? { ...seg, khmerText: map.get(seg.index)!, status: 'Translated', audioPath: null }
            : seg
        ),
      };
    }),
  updateOriginalText: (index, originalText) =>
    set((s) => ({
      segments: s.segments.map((seg) => (seg.index === index ? { ...seg, originalText } : seg)),
    })),
  updateKhmerText: (index, khmerText) =>
    set((s) => ({
      segments: s.segments.map((seg) =>
        seg.index === index
          ? { ...seg, khmerText, status: khmerText.trim() ? 'Edited' : seg.status, audioPath: null }
          : seg
      ),
    })),
  updateSegmentTime: (index, startSec, endSec) =>
    set((s) => ({
      segments: s.segments.map((seg) => {
        if (seg.index !== index) return seg;
        const safeStart = Math.max(0, Number(startSec.toFixed(2)));
        const safeEnd = Math.max(safeStart + 0.1, Number(endSec.toFixed(2)));
        return { ...seg, startSec: safeStart, endSec: safeEnd };
      }),
    })),
  addManualSegment: (startSec) =>
    set((s) => {
      const start = Math.max(0, Number(startSec.toFixed(2)));
      const nextList = [
        ...s.segments,
        {
          index: s.segments.length + 1,
          startSec: start,
          endSec: Number((start + 2.5).toFixed(2)),
          originalText: '',
          khmerText: '',
          status: 'Pending',
          audioPath: null,
        },
      ]
        .sort((a, b) => a.startSec - b.startSec)
        .map((seg, idx) => ({ ...seg, index: idx + 1 }));
      const inserted = nextList.find((seg) => seg.startSec === start && seg.originalText === '' && seg.khmerText === '');
      return { segments: nextList, selectedIndex: inserted?.index ?? nextList[nextList.length - 1]?.index ?? null };
    }),
  deleteSegment: (index) =>
    set((s) => {
      const nextList = s.segments
        .filter((seg) => seg.index !== index)
        .map((seg, idx) => ({ ...seg, index: idx + 1 }));
      return {
        segments: nextList,
        selectedIndex: s.selectedIndex === index ? (nextList[0]?.index ?? null) : s.selectedIndex,
      };
    }),
  updateSegmentDub: (index, patch) =>
    set((s) => ({
      segments: s.segments.map((seg) => (seg.index === index ? { ...seg, ...patch } : seg)),
    })),
  setSelectedIndex: (selectedIndex) => set({ selectedIndex }),
  setSpeaker: (index, speaker) =>
    set((s) => ({
      segments: s.segments.map((seg) => (seg.index === index ? { ...seg, speaker, audioPath: null } : seg)),
    })),
  applySpeakers: (speakers) =>
    set((s) => {
      const map = new Map(speakers.map((u) => [u.index, u.speaker]));
      return { segments: s.segments.map((seg) => (map.has(seg.index) ? { ...seg, speaker: map.get(seg.index) } : seg)) };
    }),
  patchSettings: (patch, persist = true) => {
    set((s) => ({ settings: { ...s.settings, ...patch } }));
    if (persist && window.kdmv?.translatorSaveConfig) {
      void window.kdmv.translatorSaveConfig(patch);
    }
  },
  hydrateConfig: async () => {
    if (get().configLoaded || !window.kdmv?.translatorLoadConfig) return;
    try {
      const saved = await window.kdmv.translatorLoadConfig();
      set((s) => ({
        settings: { ...s.settings, ...saved, geminiModel: currentGeminiModel(saved.geminiModel) },
        configLoaded: true,
      }));
    } catch {
      set({ configLoaded: true });
    }
  },
  setActiveTab: (activeTab) => set({ activeTab }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setStatusFilter: (statusFilter) => set({ statusFilter }),
  setBusyAction: (busyAction) => set({ busyAction }),
  setPreviewingIndex: (previewingIndex) => set({ previewingIndex }),
  setProgress: (percent, message) =>
    set((s) => ({
      progress: Math.max(0, Math.min(100, Math.round(percent))),
      statusMessage: message ?? s.statusMessage,
    })),
  toggleLogsCollapsed: () => set((s) => ({ logsCollapsed: !s.logsCollapsed })),
  appendLog: (level, message) =>
    set((s) => ({
      logs: [
        ...s.logs.slice(-399),
        { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, time: nowStamp(), level, message },
      ],
    })),
  clearLogs: () => set({ logs: [] }),
}));

if (typeof window !== 'undefined' && window.localStorage) attachAutosave(useTranslatorStore, window.localStorage);
