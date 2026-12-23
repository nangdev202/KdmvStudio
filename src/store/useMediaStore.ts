import { create } from 'zustand';
import { fileName, mediaKind, probeDuration, type MediaKind } from '../utils/media';
import { useTimelineStore } from './useTimelineStore';

export interface MediaItem { id: string; path: string; name: string; kind: MediaKind; duration: number; }
interface MediaStore {
  items: MediaItem[];
  error: string;
  importPaths: (paths: string[]) => Promise<void>;
  pickFiles: () => Promise<void>;
  importFiles: (files: FileList) => Promise<void>;
}

export const useMediaStore = create<MediaStore>((set, get) => ({
  items: [],
  error: '',
  importPaths: async paths => {
    const failed: string[] = [];
    for (const path of paths) {
      const kind = mediaKind(path);
      if (!kind) { failed.push(fileName(path)); continue; }
      try {
        const duration = await probeDuration(path, kind);
        set(s => (s.items.some(i => i.path === path) ? s : { items: [...s.items, { id: crypto.randomUUID(), path, name: fileName(path), kind, duration }] }));
      } catch { failed.push(fileName(path)); }
    }
    set({ error: failed.length ? `Could not import: ${failed.join(', ')}` : '' });
  },
  pickFiles: async () => {
    if (!window.kdmv) return set({ error: 'Import works only in the desktop app.' });
    await get().importPaths(await window.kdmv.pickMedia());
  },
  importFiles: async files => {
    if (!window.kdmv) return set({ error: 'Import works only in the desktop app.' });
    const bridge = window.kdmv;
    await get().importPaths(Array.from(files, f => bridge.getPathForFile(f)).filter(Boolean));
  },
}));

/** Puts a library item on the timeline: at `startTime`, or after the last clip on its track. */
export function addMediaToTimeline(item: MediaItem, trackId?: string, startTime?: number) {
  const timeline = useTimelineStore.getState();
  const target = item.kind === 'audio' ? 'audio-1' : trackId === 'overlay-1' ? 'overlay-1' : 'video-1';
  const end = Math.max(0, ...timeline.clips.filter(c => c.trackId === target).map(c => c.startTime + c.duration));
  timeline.addClip({
    trackId: target, type: item.kind === 'audio' ? 'audio' : target === 'overlay-1' ? 'overlay' : 'video', src: item.path, name: item.name,
    startTime: Math.max(0, startTime ?? end), duration: item.duration, inPoint: 0, outPoint: item.duration,
    transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, color: item.kind === 'audio' ? '#694a72' : '#2b6570',
  });
}
