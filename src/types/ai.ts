export type KeyedProvider = 'gemini' | 'openai' | 'anthropic' | 'openrouter' | 'voxcpm2_remote';
export type TunedProvider = 'gemini'|'voxcpm2_remote';

export interface ProviderTuning {
  timeoutSec: number;
  retries: number;
  /** Address of the service, for providers you host yourself. */
  url?: string;
}

export interface VoxCpmSettings {
  /** Which kind of online server: your own, the official Hugging Face demo, or vLLM-Omni. */
  remoteType: 'custom' | 'hf_space' | 'openai';
  cfgValue: number;
  steps: number;
  normalize: boolean;
  denoise: boolean;
  retryBadcase: boolean;
  device: 'auto' | 'cuda' | 'mps' | 'cpu';
  /** Voice description used when a line has none of its own. */
  style: string;
  /** Where characters' copied voices are spoken. */
  cloneBackend: import('./audioGen').CloneBackend;
  localCloneEngine: import('./audioGen').LocalCloneEngine;
  /** Empty means the server's usual address on this computer. */
  gptSovitsUrl: string;
  /** Folder with one trained `<character>.pth` per character. */
  rvcModelsDir: string;
}

/** Saved by the main process. Holds no keys. */
export interface AiSettings {
  providers: Record<TunedProvider, ProviderTuning>;
  translate: 'auto' | 'gemini' | 'openai' | 'anthropic' | 'openrouter' | 'google' | 'nllb';
  voiceover: 'edge_tts' | 'voxcpm2_local' | 'voxcpm2_remote';
  allowCloudFallback: boolean;
  translation: { tone: 'natural' | 'formal' | 'casual'; instructions: string };
  voxcpm: VoxCpmSettings;
  voxcpmModelPath: string;
  voiceFallbackOrder: Array<'voxcpm2_local'|'voxcpm2_remote'|'edge_tts'>;
  routes: import('./aiRouter').CapabilityRoutes;
  providerOverrides: Record<string, import('./aiRouter').ProviderOverride>;
}

export type AiSettingsPatch = Partial<Omit<AiSettings, 'providers'>> & {
  providers?: Partial<Record<TunedProvider, Partial<ProviderTuning>>>;
};

export interface AiState {
  settings: AiSettings;
  keys: Record<KeyedProvider, { saved: boolean; hint: string }>;
  secureStorage: boolean;
  remoteUrlFromEnv: boolean;
}
