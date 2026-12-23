/** The render queue as the renderer sees it. The queue itself lives in electron/renderQueue.cjs. */
export type RenderPresetId =
  | 'h264-master-1080p'
  | 'h264-social-9x16'
  | 'prores-4444-alpha'
  | 'vp9-webm-alpha'
  | 'sidecar-srt'
  | 'sidecar-ass';

export type RenderJobStatus = 'queued' | 'running' | 'paused' | 'done' | 'failed' | 'canceled';

export interface RenderJob {
  id: number;
  preset?: RenderPresetId;
  label: string;
  output: string;
  status: RenderJobStatus;
  progress: number;
  error?: string;
}

export interface RenderQueueState {
  /** Nothing new starts. A queue restored from the last run comes back paused. */
  paused: boolean;
  jobs: RenderJob[];
}

export interface RenderEnqueueJob {
  preset: RenderPresetId;
  label: string;
  /** Added to the chosen file name, e.g. `-social`. */
  suffix: string;
  ext: string;
  /** Text to write as it is (sidecars). Video jobs have `options` instead. */
  content?: string;
  options?: Record<string, unknown>;
  /** ASS text to burn in. */
  subtitles?: string;
}

export interface RenderEnqueueRequest {
  jobs: RenderEnqueueJob[];
  project: unknown;
  /** Clip id to `.cube` text. */
  luts?: Record<string, string>;
  loudness?: unknown;
  name?: string;
}

export type RenderQueueControl =
  | { action: 'cancel' | 'retry'; id: number }
  | { action: 'pause' | 'resume' | 'clear' };
