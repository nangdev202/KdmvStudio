import { create } from 'zustand';
import type { AiSettings, AiSettingsPatch, AiState, KeyedProvider } from '../types/ai';

const DEFAULTS: AiSettings = {
  providers: { gemini: { timeoutSec: 60, retries: 2 }, voxcpm2_remote: { timeoutSec: 120, retries: 2, url: '' } },
  translate: 'auto',
  voiceover: 'voxcpm2_local',
  allowCloudFallback: false,
  translation: { tone: 'natural', instructions: '' },
  voxcpm: { remoteType: 'custom', cfgValue: 2, steps: 10, normalize: false, denoise: false, retryBadcase: true, device: 'auto', style: '', cloneBackend: 'auto', localCloneEngine: 'voxcpm2', gptSovitsUrl: '', rvcModelsDir: '' },
  voxcpmModelPath: 'openbmb/VoxCPM2',
  voiceFallbackOrder: ['voxcpm2_local','voxcpm2_remote','edge_tts'],
  routes: {
    translate:{primaryProvider:'gemini',fallbackOrder:['google'],timeoutMs:60000,retries:2},
    transcribe:{primaryProvider:'faster_whisper',fallbackOrder:['builtin_whisper'],timeoutMs:120000,retries:1},
    tts:{primaryProvider:'edge_tts',fallbackOrder:['voxcpm2_local','voxcpm2_remote'],timeoutMs:120000,retries:2},
    chat:{primaryProvider:'gemini',fallbackOrder:['openai','openrouter'],timeoutMs:60000,retries:2},
  },
  providerOverrides: {},
};

interface AiStore extends AiState {
  refresh: () => Promise<void>;
  save: (patch: AiSettingsPatch) => Promise<void>;
  setKey: (provider: KeyedProvider, key: string) => Promise<boolean>;
  deleteKey: (provider: KeyedProvider) => Promise<void>;
}

export const useAiStore = create<AiStore>((set, get) => ({
  settings: DEFAULTS,
  keys: { gemini: { saved: false, hint: '' }, openai:{saved:false,hint:''},anthropic:{saved:false,hint:''},openrouter:{saved:false,hint:''},voxcpm2_remote: { saved: false, hint: '' } },
  secureStorage: true,
  remoteUrlFromEnv: false,
  refresh: async () => {
    if (window.kdmv?.aiGetState) set(await window.kdmv.aiGetState());
  },
  save: async (patch) => {
    if (window.kdmv?.aiSaveSettings) set({ settings: await window.kdmv.aiSaveSettings(patch) });
  },
  setKey: async (provider, key) => {
    const result = await window.kdmv?.setProviderKey(provider, key);
    await get().refresh();
    return Boolean(result?.configured);
  },
  deleteKey: async (provider) => {
    await window.kdmv?.clearProviderKey(provider);
    await get().refresh();
  },
}));
