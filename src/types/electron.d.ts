export {};
type OpenResult = { ok: boolean; filePath?: string; file?: import('./projectFile').CapProjFile; missingMedia?: Array<{ fileName: string }> };
type SaveResult = { ok: boolean; filePath?: string };
declare global {
  interface Window {
    kdmv?: {
      openProject(): Promise<OpenResult>;
      openProjectPath(filePath: string): Promise<OpenResult>;
      saveProject(payload: { project: unknown; filePath?: string }): Promise<SaveResult>;
      saveProjectAs(payload: { project: unknown }): Promise<SaveResult>;
      checkRequirements(): Promise<Array<{ id: string; label: string; use: string; ok: boolean; detail: string; canInstall: boolean; needs?: string }>>;
      installRequirement(id: string): Promise<{ ok: boolean; error?: string }>;
      onSetupProgress(callback: (line: string) => void): () => void;
      ffmpegStatus(): Promise<{ installed: boolean; version?: string; canDrawText?: boolean; path?: string }>;
      deviceProfile(forceRefresh?: boolean): Promise<{
        cpuModel: string;
        cpuCores: number;
        ramGb: number;
        arch: string;
        platform: string;
        isAppleSilicon: boolean;
        hwEncoder: string;
        hasHwEncoder: boolean;
        tier: 'ultra' | 'balanced' | 'lite';
        recommended: {
          tier: 'ultra' | 'balanced' | 'lite';
          whisperModel: 'tiny' | 'base' | 'small' | 'medium';
          whisperThreads: number;
          ttsWorkers: number;
          geminiWorkers: number;
          proxyConcurrency: number;
          proxyHeight: number;
          ffmpegThreads: number;
          previewFps: number;
          voxcpmDevice: 'auto' | 'mps' | 'cuda' | 'cpu';
          hardwareAcceleration: boolean;
          hwEncoder: string;
          exportPreset: 'veryfast' | 'medium' | 'slow';
        };
      }>;
      allowMicrophone(): Promise<boolean>;
      saveRecording(data: ArrayBuffer): Promise<string>;
      saveCutout(data: ArrayBuffer): Promise<string>;
      generateAudio(request: import('./audioGen').AudioGenRequest): Promise<import('./audioGen').AudioGenResult>;
      generateSubtitlesAudio(request: import('./audioGen').SubtitleTtsBatchRequest): Promise<import('./audioGen').SubtitleTtsBatchResult>;
      onSubtitleTtsProgress(callback: (progress: import('./audioGen').SubtitleTtsProgress) => void): () => void;
      translateSubtitles(request: import('./audioGen').TranslateSubtitlesRequest): Promise<import('./audioGen').TranslateSubtitlesResult>;
      pickMedia(): Promise<string[]>;
      getPathForFile(file: File): string;
      exportCaptions(payload: { content: string; format: 'srt' | 'ass' }): Promise<{ ok: boolean; filePath?: string }>;
      ensureProxy(payload: { clipId: string; sourcePath: string }): Promise<{ clipId: string; proxySrc: string }>;
      clearProxyCache(): Promise<{ freedBytes: number }>;
      onProxyProgress(callback: (progress: { clipId: string; percent: number; status: string; error?: string }) => void): () => void;
      startFfmpegExport(payload: unknown): Promise<void>;
      cancelFfmpegExport(): Promise<{ ok: boolean }>;
      openExportFolder(filePath: string): Promise<{ ok: boolean }>;
      onExportProgress(callback: (progress: { percent: number }) => void): () => void;
      onExportComplete(callback: (result: { ok: boolean; output?: string; error?: string; canceled?: boolean; skipped?: string[] }) => void): () => void;
      transcribeKhmerKeepMix(payload: import('./captionsPipeline').TranscribeKeepMixRequest): Promise<import('./captionsPipeline').TranscribeKeepMixResponse>;
      onKhmerTranscribeProgress(callback: (progress: { stage: 'extract' | 'separate' | 'transcribe'; percent: number }) => void): () => void;
      translatorPickVideo(): Promise<string | null>;
      translatorPickAudio(): Promise<string | null>;
      translatorPickExportPath(defaultName?: string): Promise<string | null>;
      translatorImportSrt(): Promise<{ filePath: string; fileName: string; content: string } | null>;
      translatorExportSrt(payload: { content: string; defaultName?: string }): Promise<{ ok: boolean; filePath?: string }>;
      translatorLoadConfig(): Promise<Partial<import('./translator').TranslatorSettings>>;
      translatorSaveConfig(patch: Partial<import('./translator').TranslatorSettings>): Promise<Partial<import('./translator').TranslatorSettings>>;
      translatorOpenPrompt(): Promise<{ ok: boolean; filePath: string }>;
      translatorRun<T = Record<string, unknown>>(action: string, payload?: Record<string, unknown>): Promise<T>;
      translatorCancel(): Promise<{ ok: boolean; canceled: boolean }>;
      onTranslatorEvent(callback: (event: import('./translator').TranslatorWorkerEvent) => void): () => void;
    };
  }
}
