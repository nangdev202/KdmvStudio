import type { AudioRole } from '../utils/audioRoleBadge';
import type { CaptionWord } from './editor';
import type { CapabilityRoute, ProviderOverride } from './aiRouter';

export type AudioGenMode = 'tts' | 'subtitles' | 'music' | 'sfx';

export type TtsLanguage = 'km' | 'en' | 'th' | 'vi' | 'zh' | 'ja' | 'ko' | 'fr';
export type TtsProviderId = 'edge_tts' | 'voxcpm2_local' | 'voxcpm2_remote';
export type DetectedGender = 'male' | 'female' | 'child' | 'unknown';

export interface DetectedSpeakerInfo {
  referenceFolder?: string;
  references?: string[];
  speakerId: string;
  label?: string;
  gender: DetectedGender;
  confidence: number;
  pitchHz?: number | null;
  voiceSlot?: string | null;
  segmentCount?: number;
  manualOverride?: boolean;
}

export interface VoiceProfile {
  provider: TtsProviderId;
  voiceId?: string;
  mode?: 'preset' | 'design' | 'clone';
  designPrompt?: string;
  referenceAudioPath?: string;
  referenceTranscript?: string;
  label?: string;
  gender?: DetectedGender;
  genderConfidence?: number;
  pitchHz?: number | null;
  manualOverride?: boolean;
  /** Set when the voice was copied from a character in a video. */
  character?: CharacterVoiceModel;
  /** Where this voice is spoken; unset follows the choice in Settings. */
  cloneBackend?: CloneBackend;
}
export type CloneProvider = 'voxcpm-remote' | 'local-python';
export type CloneBackend = 'auto' | CloneProvider;
export type LocalCloneEngine = 'voxcpm2' | 'gpt-sovits' | 'xtts' | 'rvc';
export interface CloneDiagnostics {
  providerUsed?: CloneProvider;
  modelId?: string;
  fallbackReason?: string;
}
export interface CharacterVoiceModel {
  sourceVideo: string;
  /** The clean clips the combined recording was made from. */
  references: string[];
  seconds: number;
  /** When that character spoke, in the source video. */
  spans: Array<[number, number]>;
  /** 'sample': the recording is copied. 'description': the backend takes no sample, so only the description is used. */
  method: 'sample' | 'description';
  fineTuned: false;
  characterId?: string;
  /** Given by a server that keeps registered voices; only meaningful for that server. */
  remote?: { url: string; voiceId: string };
}
/** Backward-compatible name used by existing speaker-profile flows. */
export type SpeakerVoiceProfile = VoiceProfile;
export type TtsErrorCode = 'MODEL_MISSING'|'VRAM_INSUFFICIENT'|'WORKER_CRASHED'|'TIMEOUT'|'CANCELLED'|'REMOTE_UNAVAILABLE'|'UNKNOWN';
export interface TtsSynthesizeRequest {
  text: string; language?: TtsLanguage; voiceId?: string; provider: TtsProviderId; speed?: number; pitchSemitones?: number;
  voiceProfile?: VoiceProfile; targetDurationMs?: number; fitMode?: 'pad-silence'|'trim-soft'|'tempo-stretch'; timeoutMs?: number;
  route?: CapabilityRoute;
}
export interface TtsSynthesizeResult extends CloneDiagnostics { ok:boolean; filePath?:string; durationSec?:number; sampleRate?:number; provider?:TtsProviderId; device?:string; error?:string; errorCode?:TtsErrorCode; }

export interface TtsVoiceOption {
  id: string;
  label: string;
  language: TtsLanguage;
  gender: 'male' | 'female';
}

export const TTS_VOICES: TtsVoiceOption[] = [
  { id: 'km-KH-PisethNeural', label: 'Piseth (Khmer Male)', language: 'km', gender: 'male' },
  { id: 'km-KH-SreymomNeural', label: 'Sreymom (Khmer Female)', language: 'km', gender: 'female' },
  { id: 'en-US-JennyNeural', label: 'Jenny (US Female)', language: 'en', gender: 'female' },
  { id: 'en-US-GuyNeural', label: 'Guy (US Male)', language: 'en', gender: 'male' },
  { id: 'en-US-AriaNeural', label: 'Aria (US Expressive)', language: 'en', gender: 'female' },
  { id: 'en-US-AndrewNeural', label: 'Andrew (US Warm)', language: 'en', gender: 'male' },
  { id: 'en-GB-SoniaNeural', label: 'Sonia (UK Female)', language: 'en', gender: 'female' },
  { id: 'en-GB-RyanNeural', label: 'Ryan (UK Male)', language: 'en', gender: 'male' },
  { id: 'th-TH-PremwadeeNeural', label: 'Premwadee (Thai Female)', language: 'th', gender: 'female' },
  { id: 'th-TH-NiwatNeural', label: 'Niwat (Thai Male)', language: 'th', gender: 'male' },
  { id: 'vi-VN-HoaiMyNeural', label: 'HoaiMy (Vietnamese Female)', language: 'vi', gender: 'female' },
  { id: 'vi-VN-NamMinhNeural', label: 'NamMinh (Vietnamese Male)', language: 'vi', gender: 'male' },
  { id: 'zh-CN-XiaoxiaoNeural', label: 'Xiaoxiao (Chinese Female)', language: 'zh', gender: 'female' },
  { id: 'zh-CN-YunxiNeural', label: 'Yunxi (Chinese Male)', language: 'zh', gender: 'male' },
  { id: 'ja-JP-NanamiNeural', label: 'Nanami (Japanese Female)', language: 'ja', gender: 'female' },
  { id: 'ja-JP-KeitaNeural', label: 'Keita (Japanese Male)', language: 'ja', gender: 'male' },
  { id: 'ko-KR-SunHiNeural', label: 'SunHi (Korean Female)', language: 'ko', gender: 'female' },
  { id: 'ko-KR-InJoonNeural', label: 'InJoon (Korean Male)', language: 'ko', gender: 'male' },
  { id: 'fr-FR-DeniseNeural', label: 'Denise (French Female)', language: 'fr', gender: 'female' },
  { id: 'fr-FR-HenriNeural', label: 'Henri (French Male)', language: 'fr', gender: 'male' },
];

export const TTS_LANGUAGE_LABELS: Record<TtsLanguage, string> = {
  km: 'Khmer (ខ្មែរ)',
  en: 'English',
  th: 'Thai (ไทย)',
  vi: 'Vietnamese (Tiếng Việt)',
  zh: 'Chinese (中文)',
  ja: 'Japanese (日本語)',
  ko: 'Korean (한국어)',
  fr: 'French (Français)',
};

/** Selects the best built-in neural voice and pitch offset for a detected gender in the target TTS language. */
export function defaultVoiceForGender(
  gender: DetectedGender,
  language: TtsLanguage = 'km',
  rank = 0
): { voiceId: string; pitchSemitones: number; designPrompt: string } {
  const langVoices = TTS_VOICES.filter((v) => v.language === language);
  const maleVoice = langVoices.find((v) => v.gender === 'male')?.id ?? 'km-KH-PisethNeural';
  const femaleVoice = langVoices.find((v) => v.gender === 'female')?.id ?? 'km-KH-SreymomNeural';
  if (gender === 'female') {
    return {
      voiceId: langVoices.filter((v) => v.gender === 'female')[rank]?.id ?? femaleVoice,
      pitchSemitones: rank > 0 ? -2 : 0,
      designPrompt: rank > 0 ? 'A mature woman, warm calm voice' : 'A young adult woman, clear warm voice',
    };
  }
  if (gender === 'child') {
    return {
      voiceId: femaleVoice,
      pitchSemitones: 3,
      designPrompt: 'A young child, bright cheerful high-pitched voice',
    };
  }
  return {
    voiceId: langVoices.filter((v) => v.gender === 'male')[rank]?.id ?? maleVoice,
    pitchSemitones: rank > 0 ? -2 : 0,
    designPrompt: rank > 0 ? 'An older man, deep calm voice' : 'A young adult man, clear natural voice',
  };
}

export interface TtsGenRequest {
  mode: 'tts';
  text: string;
  language: TtsLanguage;
  voiceId: string;
  speed: number; // 0.5..2.0
  pitchSemitones: number; // -12..+12
  autoInsertCaptions?: boolean;
  provider?: TtsProviderId;
  voiceProfile?: SpeakerVoiceProfile;
}

export interface MusicOrSfxGenRequest {
  mode: 'music' | 'sfx';
  prompt: string;
  durationSec: number; // 3..60
  mood?: 'calm' | 'upbeat' | 'cinematic' | 'classroom';
  role: Extract<AudioRole, 'music' | 'sfx'>;
}

export type AudioGenRequest = TtsGenRequest | MusicOrSfxGenRequest;

export interface AudioGenResult {
  ok: boolean;
  filePath?: string;
  durationSec?: number;
  words?: CaptionWord[];
  role: AudioRole;
  suggestedName: string;
  error?: string;
}

export type SubtitleAudioSyncMode = 'match-timestamps' | 'retime-subtitles';

export interface SubtitleTtsItem {
  clipId: string;
  text: string;
  voiceId: string;
  language: TtsLanguage;
  speed: number;
  pitchSemitones: number;
  provider?: TtsProviderId;
  voiceProfile?: SpeakerVoiceProfile;
  targetDurationMs?: number;
  fitMode?: 'pad-silence'|'trim-soft'|'tempo-stretch';
}

export interface SubtitleTtsBatchRequest {
  requestId?: string;
  items: SubtitleTtsItem[];
  route?: CapabilityRoute;
  projectCacheId?: string;
}

export interface SubtitleTtsItemResult {
  clipId: string;
  ok: boolean;
  filePath?: string;
  durationSec?: number;
  words?: CaptionWord[];
  error?: string;
}

export interface SubtitleTtsBatchResult {
  ok: boolean;
  items: SubtitleTtsItemResult[];
  error?: string;
}

export interface SubtitleTtsProgress {
  completed: number;
  total: number;
  clipId: string;
}

export interface TranslateSubtitlesRequest {
  items: Array<{ id: string; text: string }>;
  sourceLang: string; // 'auto', 'km', 'en', etc.
  targetLang: string; // 'en', 'km', 'th', etc.
  /** Filled in by the main process; the interface never has the key. */
  geminiApiKey?: string;
  geminiModel?: string;
  /** Use only this service. Without it, Gemini is tried when there is a key, then Google Translate. */
  provider?: 'gemini' | 'google' | 'openai' | 'anthropic' | 'openrouter';
  glossary?: Array<{source:string;translation:string}>;
  /** Main-process-only routing credentials and settings. Never sent by renderer code. */
  route?: CapabilityRoute;
  providerCredentials?: Record<string,string>;
  providerOverrides?: Record<string,ProviderOverride>;
  /** Added by the main process from Settings. */
  translation?: { tone: 'natural' | 'formal' | 'casual'; instructions: string };
  requestId?: string;
  /** Injected by Electron main. */
  signal?: AbortSignal;
}

export interface TranslateSubtitlesResult {
  ok: boolean;
  items: Array<{ id: string; translated: string }>;
  /** Lines that kept their original text because they could not be translated. */
  failedIds?: string[];
  error?: string;
}
