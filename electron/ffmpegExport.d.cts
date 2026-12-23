export function buildExportArgs(input: { project: any; output: string; options?: Record<string, unknown>; hasAudio: (src: string) => boolean; subtitles?: string }): { args: string[]; duration: number };
export function buildFfmpegEffectFilters(effects: Array<{ presetId: string; intensity: number; speed: number; color?: string }>, options?: { time?: string; k?: number; id?: string }): { filters: string[]; x: string[]; y: string[] };
export function exportTimeline(input: any, onProgress?: (percent: number) => void, ffmpeg?: string): { promise: Promise<void>; cancel: () => void };
