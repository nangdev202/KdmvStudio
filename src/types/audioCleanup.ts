export type CleanupMode = 'denoise' | 'dereverb' | 'stems';
export type CleanupStatus = Record<CleanupMode, { available: boolean; install?: string }>;
export interface CleanupResult {
  ok: boolean;
  canceled?: boolean;
  error?: string;
  files?: Array<{ role: 'clean' | 'dry' | 'vocals' | 'music'; path: string }>;
}
