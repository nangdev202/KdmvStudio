export function buildExportArgs(input: { project: any; output: string; options?: Record<string, unknown>; hasAudio: (src: string) => boolean; subtitles?: string; lutFiles?: Record<string, string>; loudness?: any }): { args: string[]; duration: number };
export function buildFfmpegEffectFilters(effects: Array<{ presetId: string; intensity: number; speed: number; color?: string }>, options?: { time?: string; k?: number; id?: string }): { filters: string[]; zoom: string[]; x: string[]; y: string[] };
export function buildLoudnessArgs(input: { project: any; hasAudio: (src: string) => boolean; target: { i: number; tp: number; lra?: number } }): string[] | null;
export function parseLoudness(log: string): { integrated: number; truePeak: number; lra: number; threshold: number; offset: number } | null;
export function exportTimeline(input: any, onProgress?: (percent: number) => void, ffmpeg?: string): { promise: Promise<void>; cancel: () => void };
