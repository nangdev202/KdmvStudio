import { create } from 'zustand';
import type { DetectedGender, DetectedSpeakerInfo } from '../types/audioGen';
import type {
  CharacterOverride,
  SpeakerDetectionUpdate,
  TranslatorLogEntry,
  TranslatorLogLevel,
  TranslatorSegment,
  TranslatorSettings,
  TranslatorVideoMeta,
} from '../types/translator';
import { currentGeminiModel, DEFAULT_GEMINI_MODEL } from '../utils/aiCost';
import { genderOfSlot, slotForGender, type VoiceSlot } from '../utils/voiceProfiles';
import { attachAutosave } from './translatorAutosave';
import { mergeWithNext, replaceKhmer } from '../utils/segmentOps';

export type TranslatorTab = 'transcribe' | 'translate' | 'dub';
export type StatusFilter = 'all' | 'ok' | 'overflow' | 'error' | 'noaudio';

interface TranslatorStore {
  video: TranslatorVideoMeta | null;
  detectedLanguage: string | null;
  extractedAudioPath: string | null;
  segments: TranslatorSegment[];
  characters: DetectedSpeakerInfo[];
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
  setCharacters: (characters: DetectedSpeakerInfo[]) => void;
  appendSegment: (seg: TranslatorSegment) => void;
  applyTranslations: (updates: Array<{ index: number; khmerText: string }>) => void;
  updateOriginalText: (index: number, originalText: string) => void;
  updateKhmerText: (index: number, khmerText: string) => void;
  updateSegmentTime: (index: number, startSec: number, endSec: number) => void;
  addManualSegment: (startSec: number) => void;
  deleteSegment: (index: number) => void;
  mergeSegment: (index: number) => void;
  /** Returns how many lines changed. */
  replaceInKhmer: (find: string, replace: string) => number;
  updateSegmentDub: (
    index: number,
    patch: { status: string; audioPath?: string | null; audioDurationSec?: number; appliedSpeed?: number }
  ) => void;
  setSelectedIndex: (index: number | null) => void;
  setSpeaker: (index: number, speaker: TranslatorSegment['speaker']) => void;
  /** Manual override for one line's character ID, gender, and/or voice profile slot before TTS. */
  setSegmentSpeakerMeta: (
    index: number,
    patch: {
      speaker?: VoiceSlot;
      speakerId?: string;
      gender?: DetectedGender;
      speakerOverride?: boolean;
    }
  ) => void;
  /** A general voice slot, `model:<id>`, or empty for the character's own. */
  setLineVoice: (index: number, value: string) => void;
  /** Moves lines to another character (merge or split), or to none. */
  reassignLines: (indices: number[], speakerId: string | undefined) => void;
  /** Manual override for an entire character cluster (e.g. CHAR_01) across all matching lines. */
  overrideCharacter: (speakerId: string, patch: CharacterOverride) => void;
  /** One voice for all of a character's lines: `model:<id>`, a general voice, or '' for the character's own. */
  setCharacterVoice: (speakerId: string, value: string) => void;
  /** Voice & speaker detection writeback: lines keep existing audio until re-voiced, and manual overrides are respected unless forced. */
  applySpeakers: (
    speakers: SpeakerDetectionUpdate[],
    characters?: DetectedSpeakerInfo[],
    force?: boolean
  ) => void;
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

function applyCharOverridesToSegment(
  seg: TranslatorSegment,
  overrides: Record<string, CharacterOverride> | undefined
): TranslatorSegment {
  if (seg.speakerOverride || !seg.speakerId || !overrides?.[seg.speakerId]) return seg;
  const ov = overrides[seg.speakerId];
  const nextGender = ov.gender ?? seg.gender;
  const nextSlot = ov.slot ?? (ov.gender ? slotForGender(ov.gender) : seg.speaker);
  return {
    ...seg,
    ...(nextGender ? { gender: nextGender } : {}),
    ...(nextSlot !== undefined ? { speaker: nextSlot } : {}),
  };
}

export const useTranslatorStore = create<TranslatorStore>((set, get) => ({
  video: null,
  detectedLanguage: null,
  extractedAudioPath: null,
  segments: [],
  characters: [],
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
      characters: [],
      selectedIndex: null,
      progress: 0,
      statusMessage: video ? `Loaded: ${video.fileName}` : 'Ready',
    }),
  setDetectedLanguage: (detectedLanguage) => set({ detectedLanguage }),
  setExtractedAudioPath: (extractedAudioPath) => set({ extractedAudioPath }),
  setSegments: (segments) =>
    set((s) => {
      const overrides = s.settings.characterOverrides;
      const mapped = segments.map((seg) => applyCharOverridesToSegment(seg, overrides));
      return { segments: mapped, selectedIndex: mapped.length ? mapped[0].index : null };
    }),
  setCharacters: (characters) => set({ characters }),
  appendSegment: (seg) =>
    set((s) => ({
      segments: [...s.segments, applyCharOverridesToSegment(seg, s.settings.characterOverrides)],
    })),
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
  mergeSegment: (index) => set((s) => ({ segments: mergeWithNext(s.segments, index), selectedIndex: index })),
  replaceInKhmer: (find, replace) => {
    const { segments, changed } = replaceKhmer(get().segments, find, replace);
    if (changed) set({ segments });
    return changed;
  },
  updateSegmentDub: (index, patch) =>
    set((s) => ({
      segments: s.segments.map((seg) => (seg.index === index ? { ...seg, ...patch } : seg)),
    })),
  setSelectedIndex: (selectedIndex) => set({ selectedIndex }),
  setSpeaker: (index, speaker) =>
    set((s) => ({
      segments: s.segments.map((seg) =>
        seg.index === index
          ? {
              ...seg,
              speaker,
              gender: speaker ? genderOfSlot(speaker) : seg.gender,
              speakerOverride: true,
              voiceOverride: Boolean(speaker),
              audioPath: null,
            }
          : seg
      ),
    })),
  setSegmentSpeakerMeta: (index, patch) =>
    set((s) => {
      const overrides = s.settings.characterOverrides ?? {};
      let addedCharacter: DetectedSpeakerInfo | null = null;
      if (patch.speakerId && !s.characters.some((c) => c.speakerId === patch.speakerId)) {
        const g = patch.gender ?? (patch.speaker ? genderOfSlot(patch.speaker) : 'unknown');
        addedCharacter = {
          speakerId: patch.speakerId,
          gender: g,
          confidence: 1,
          voiceSlot: patch.speaker ?? slotForGender(g) ?? null,
          manualOverride: true,
        };
      }
      const nextSegments = s.segments.map((seg) => {
        if (seg.index !== index) return seg;
        const nextSpeakerId = 'speakerId' in patch ? patch.speakerId : seg.speakerId;
        const charOv = nextSpeakerId ? overrides[nextSpeakerId] : undefined;
        let nextGender = patch.gender ?? charOv?.gender ?? seg.gender;
        let nextSlot = 'speaker' in patch ? patch.speaker : seg.speaker;

        if ('gender' in patch && !('speaker' in patch)) {
          nextSlot = slotForGender(patch.gender);
        } else if ('speaker' in patch && !('gender' in patch) && patch.speaker) {
          nextGender = genderOfSlot(patch.speaker);
        } else if ('speakerId' in patch && !('gender' in patch) && !('speaker' in patch) && nextSpeakerId) {
          const foundChar = s.characters.find((c) => c.speakerId === nextSpeakerId);
          nextGender = charOv?.gender ?? foundChar?.gender ?? nextGender;
          nextSlot =
            charOv?.slot ??
            (foundChar?.voiceSlot as VoiceSlot | undefined) ??
            (nextGender ? slotForGender(nextGender) : nextSlot);
        }

        const isManual = patch.speakerOverride ?? true;
        return {
          ...seg,
          speakerId: nextSpeakerId,
          gender: nextGender,
          speaker: nextSlot,
          speakerOverride: isManual,
          voiceModelId: nextSpeakerId === seg.speakerId && !('speaker' in patch) ? seg.voiceModelId : undefined,
          voiceOverride:
            'speaker' in patch ? Boolean(patch.speaker) : nextSpeakerId === seg.speakerId ? seg.voiceOverride : false,
          audioPath: null,
        };
      });
      return {
        segments: nextSegments,
        ...(addedCharacter ? { characters: [...s.characters, addedCharacter] } : {}),
      };
    }),
  setLineVoice: (index, value) => {
    const model = value.startsWith('model:') ? value.slice(6) : undefined;
    if (!model) get().setSpeaker(index, (value || undefined) as VoiceSlot | undefined);
    set((s) => ({
      segments: s.segments.map((seg) =>
        seg.index === index ? { ...seg, voiceModelId: model, ...(model ? { voiceOverride: true, audioPath: null } : {}) } : seg
      ),
    }));
  },
  reassignLines: (indices, speakerId) => {
    const moved = new Set(indices);
    for (const index of moved) get().setSegmentSpeakerMeta(index, { speakerId });
    // a character with no lines left is gone
    set((s) => ({ characters: s.characters.filter((c) => s.segments.some((line) => line.speakerId === c.speakerId)) }));
  },
  overrideCharacter: (speakerId, patch) => {
    const state = get();
    const prevOverrides = state.settings.characterOverrides ?? {};
    const mergedOv: CharacterOverride = { ...prevOverrides[speakerId], ...patch };
    if (patch.gender && !patch.slot) {
      mergedOv.slot = slotForGender(patch.gender);
    } else if (patch.slot && !patch.gender) {
      mergedOv.gender = genderOfSlot(patch.slot);
    }
    const nextOverrides = { ...prevOverrides, [speakerId]: mergedOv };
    const nextSettings = { ...state.settings, characterOverrides: nextOverrides };

    const nextCharacters = state.characters.some((c) => c.speakerId === speakerId)
      ? state.characters.map((c) =>
          c.speakerId === speakerId
            ? {
                ...c,
                ...(mergedOv.label !== undefined ? { label: mergedOv.label } : {}),
                ...(mergedOv.gender !== undefined ? { gender: mergedOv.gender } : {}),
                ...(mergedOv.slot !== undefined ? { voiceSlot: mergedOv.slot } : {}),
                manualOverride: true,
              }
            : c
        )
      : [
          ...state.characters,
          {
            speakerId,
            label: mergedOv.label,
            gender: mergedOv.gender ?? 'unknown',
            confidence: 1,
            voiceSlot: mergedOv.slot ?? null,
            manualOverride: true,
          },
        ];

    const voiceChanged = patch.gender !== undefined || patch.slot !== undefined;
    const nextSegments = state.segments.map((seg) => {
      if (seg.speakerId !== speakerId) return seg;
      const nextGender = mergedOv.gender ?? seg.gender;
      const nextSlot = mergedOv.slot !== undefined ? mergedOv.slot : seg.speaker;
      return {
        ...seg,
        ...(nextGender ? { gender: nextGender } : {}),
        ...(voiceChanged ? { speaker: nextSlot, audioPath: null } : {}),
      };
    });

    set({ settings: nextSettings, characters: nextCharacters, segments: nextSegments });
    if (typeof window !== 'undefined' && window.kdmv?.translatorSaveConfig) {
      void window.kdmv.translatorSaveConfig({ characterOverrides: nextOverrides });
    }
  },
  setCharacterVoice: (speakerId, value) => {
    const model = value.startsWith('model:') ? value.slice(6) : undefined;
    const slot = model ? undefined : ((value || undefined) as VoiceSlot | undefined);
    if (slot) get().overrideCharacter(speakerId, { slot });
    else if (!model) {
      // back to the character's own: the general voice chosen earlier is forgotten
      get().overrideCharacter(speakerId, { slot: undefined });
      set((s) => ({ characters: s.characters.map((c) => (c.speakerId === speakerId ? { ...c, voiceSlot: null } : c)) }));
    }
    set((s) => ({
      segments: s.segments.map((seg) =>
        seg.speakerId === speakerId
          ? {
              ...seg,
              voiceModelId: model,
              voiceOverride: Boolean(model || slot),
              ...(model ? {} : { speaker: slot ?? slotForGender(seg.gender) }),
              audioPath: null,
            }
          : seg
      ),
    }));
  },
  applySpeakers: (speakers, characters, force = false) =>
    set((s) => {
      const map = new Map(speakers.map((u) => [u.index, u]));
      const overrides = s.settings.characterOverrides;
      const nextSegments = s.segments.map((seg) => {
        const u = map.get(seg.index);
        if (!u) return seg;
        if (seg.speakerOverride && !force) {
          return {
            ...seg,
            pitchHz: u.pitchHz ?? seg.pitchHz,
            genderConfidence: u.genderConfidence ?? seg.genderConfidence,
          };
        }
        const updated: TranslatorSegment = {
          ...seg,
          ...('speaker' in u ? { speaker: (u.speaker ?? undefined) as VoiceSlot | undefined } : {}),
          ...('speakerId' in u && u.speakerId ? { speakerId: u.speakerId } : {}),
          ...(u.gender ? { gender: u.gender } : {}),
          ...(u.genderConfidence !== undefined ? { genderConfidence: u.genderConfidence } : {}),
          ...(u.pitchHz !== undefined ? { pitchHz: u.pitchHz } : {}),
        };
        return applyCharOverridesToSegment(updated, overrides);
      });
      const nextChars = characters
        ? characters.map((c) => {
            const ov = overrides?.[c.speakerId];
            return ov
              ? {
                  ...c,
                  ...(ov.label ? { label: ov.label } : {}),
                  ...(ov.gender ? { gender: ov.gender } : {}),
                  ...(ov.slot ? { voiceSlot: ov.slot } : {}),
                  manualOverride: true,
                }
              : c;
          })
        : s.characters;
      return { segments: nextSegments, characters: nextChars };
    }),
  patchSettings: (patch, persist = true) => {
    set((s) => ({ settings: { ...s.settings, ...patch } }));
    if (persist && typeof window !== 'undefined' && window.kdmv?.translatorSaveConfig) {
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
