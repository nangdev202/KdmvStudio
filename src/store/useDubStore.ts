/** The running dubbing job, the lines that failed, detected speakers/genders, and the panel's choices. It outlives the Voiceover tab. */
import { create } from 'zustand';
import {
  defaultVoiceForGender,
  type DetectedGender,
  type DetectedSpeakerInfo,
  type SubtitleTtsItemResult,
  type TtsLanguage,
} from '../types/audioGen';
import { DEFAULT_DUB_SETTINGS, type DubSettings } from '../utils/cueTiming';

interface DubStore {
  /** Voice and fit choices made this session, by project. */
  settings: Record<string, DubSettings>;
  /** Detected speaker clusters & gender estimates (plus manual user overrides), by project -> speakerId. */
  detectedSpeakers: Record<string, Record<string, DetectedSpeakerInfo>>;
  setSettings: (project: string, settings: DubSettings) => void;
  /** Writes newly detected speaker/gender clusters into dubbing state and auto-assigns matching neural voices. */
  applyDetectedSpeakers: (project: string, speakers: DetectedSpeakerInfo[], language?: TtsLanguage) => void;
  /** Manual UI override for a character's detected gender, display label, or assigned TTS voice before dubbing. */
  overrideSpeakerGender: (
    project: string,
    speakerId: string,
    patch: { gender?: DetectedGender; label?: string; voiceId?: string }
  ) => void;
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
  detectedSpeakers: {},
  setSettings: (project, settings) => set((s) => ({ settings: { ...s.settings, [project]: settings } })),
  applyDetectedSpeakers: (project, speakers, language) =>
    set((s) => {
      if (!speakers.length) return s;
      const currentSettings = s.settings[project] ?? DEFAULT_DUB_SETTINGS;
      const lang = language ?? currentSettings.language ?? 'km';
      const prevMap = { ...(s.detectedSpeakers[project] ?? {}) };
      const nextVoices = { ...currentSettings.speakerVoices };
      const genderRank: Record<string, number> = { male: 0, female: 0, child: 0 };

      for (const sp of speakers) {
        if (!sp.speakerId) continue;
        const existing = prevMap[sp.speakerId];
        if (existing?.manualOverride) {
          prevMap[sp.speakerId] = {
            ...existing,
            segmentCount: sp.segmentCount ?? existing.segmentCount,
            pitchHz: sp.pitchHz ?? existing.pitchHz,
          };
          continue;
        }
        const rank = genderRank[sp.gender] ?? 0;
        if (sp.gender in genderRank) genderRank[sp.gender] = rank + 1;
        prevMap[sp.speakerId] = { ...sp };
        if (sp.gender !== 'unknown') {
          nextVoices[sp.speakerId] = defaultVoiceForGender(sp.gender, lang, rank).voiceId;
        }
      }

      return {
        detectedSpeakers: { ...s.detectedSpeakers, [project]: prevMap },
        settings: {
          ...s.settings,
          [project]: { ...currentSettings, speakerVoices: nextVoices },
        },
      };
    }),
  overrideSpeakerGender: (project, speakerId, patch) =>
    set((s) => {
      const currentSettings = s.settings[project] ?? DEFAULT_DUB_SETTINGS;
      const prevProjectSpeakers = s.detectedSpeakers[project] ?? {};
      const existing: DetectedSpeakerInfo = prevProjectSpeakers[speakerId] ?? {
        speakerId,
        gender: 'unknown',
        confidence: 1,
      };
      const nextGender = patch.gender ?? existing.gender;
      const updatedSpeaker: DetectedSpeakerInfo = {
        ...existing,
        ...(patch.gender !== undefined ? { gender: patch.gender } : {}),
        ...(patch.label !== undefined ? { label: patch.label } : {}),
        manualOverride: true,
      };
      const nextVoices = { ...currentSettings.speakerVoices };
      if (patch.voiceId !== undefined) {
        if (patch.voiceId) nextVoices[speakerId] = patch.voiceId;
        else delete nextVoices[speakerId];
      } else if (patch.gender && patch.gender !== 'unknown') {
        nextVoices[speakerId] = defaultVoiceForGender(patch.gender, currentSettings.language ?? 'km', 0).voiceId;
      }

      return {
        detectedSpeakers: {
          ...s.detectedSpeakers,
          [project]: { ...prevProjectSpeakers, [speakerId]: updatedSpeaker },
        },
        settings: {
          ...s.settings,
          [project]: { ...currentSettings, speakerVoices: nextVoices },
        },
      };
    }),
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
