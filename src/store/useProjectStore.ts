import { create } from 'zustand';
import type { AspectRatio, TimelineClipState } from '../types/editor';
import { load, store } from '../utils/storage';
import { useSettingsStore } from './useSettingsStore';
import { fileName, isLocalPath, mediaKind } from '../utils/media';
import { useTimelineStore, type TimelineTrack } from './useTimelineStore';
import { useMediaStore, type MediaItem } from './useMediaStore';
import { useEditorStore } from './editorStore';
import { readPresets } from '../utils/effectPresets';
import type { CustomEffectPreset, CustomCaptionPreset } from '../types/projectFile';

export interface RecentProject { path: string; name: string; openedAt: string; }
interface SavedProject { tracks?: TimelineTrack[]; clips: TimelineClipState[]; media?: MediaItem[]; aspectRatio?: AspectRatio; beatMarkers?: number[]; customEffectPresets?: CustomEffectPreset[]; customCaptionPresets?: CustomCaptionPreset[]; }

const nameOf = (path: string) => fileName(path).replace(/\.capproj$/i, '');
const defaultTracks = useTimelineStore.getState().tracks;
const current = () => {
  const { tracks, clips, beatMarkers, customEffectPresets } = useTimelineStore.getState();
  return { tracks, clips, beatMarkers, customEffectPresets, customCaptionPresets: useTimelineStore.getState().customCaptionPresets, media: useMediaStore.getState().items, aspectRatio: useEditorStore.getState().state.aspectRatio };
};
let saved: ReturnType<typeof current> | null = current();

/** True when something changed since the last save, open or new project. */
export function isDirty() {
  const now = current();
  const last = saved;
  return !last || (Object.keys(now) as (keyof typeof now)[]).some(key => now[key] !== last[key]);
}
const mayDiscard = () => !isDirty() || window.confirm('Discard unsaved changes to the current project?');

function apply(project: SavedProject) {
  const tracks = project.tracks?.length ? project.tracks : defaultTracks;
  useTimelineStore.setState({
    // projects saved before the effect track get one
    tracks: tracks.some(t => t.type === 'effect') ? tracks : [...tracks, ...defaultTracks.filter(t => t.type === 'effect')], clips: project.clips, beatMarkers: project.beatMarkers ?? [], customEffectPresets: readPresets(project.customEffectPresets),
    past: [], future: [], selectedClipId: null, currentTime: 0, playheadTime: 0,
  });
  useTimelineStore.getState().hydrateCustomCaptionPresets(project.customCaptionPresets);
  // Projects saved without a media list still get their files back from the clips.
  const media = project.media ?? [...new Map(project.clips.filter(c => isLocalPath(c.src) && mediaKind(c.src))
    .map(c => [c.src, { id: crypto.randomUUID(), path: c.src, name: c.name, kind: mediaKind(c.src)!, duration: c.outPoint }])).values()];
  useMediaStore.setState({ items: media, error: '' });
  useEditorStore.getState().setRatio(project.aspectRatio ?? '16:9');
  saved = current();
}

interface ProjectStore {
  title: string;
  filePath?: string;
  notice: string;
  recent: RecentProject[];
  newProject: () => void;
  newFromTemplate: (clips: Omit<TimelineClipState, 'id'>[], ratio: AspectRatio) => void;
  openProject: (path?: string) => Promise<void>;
  saveProject: (asNew?: boolean) => Promise<void>;
  forget: (path: string) => void;
}

export const useProjectStore = create<ProjectStore>((set, get) => {
  const setRecent = (recent: RecentProject[]) => { set({ recent }); store('kdmv.recent', recent); };
  const remember = (path: string) => setRecent([{ path, name: nameOf(path), openedAt: new Date().toISOString() }, ...get().recent.filter(r => r.path !== path)].slice(0, 12));
  const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
  return {
    title: 'Untitled project',
    notice: '',
    recent: load<RecentProject[]>('kdmv.recent', []),
    newProject: () => {
      if (!mayDiscard()) return;
      apply({ clips: [] });
      set({ title: 'Untitled project', filePath: undefined, notice: '' });
      useEditorStore.getState().go('editor');
    },
    newFromTemplate: (clips, ratio) => {
      if (!mayDiscard()) return;
      apply({ clips: clips.map(c => ({ ...c, id: crypto.randomUUID() })), aspectRatio: ratio });
      saved = null;
      set({ title: 'Untitled project', filePath: undefined, notice: '' });
      useEditorStore.getState().go('editor');
    },
    openProject: async path => {
      if (!window.kdmv) return set({ notice: 'Opening projects works only in the desktop app.' });
      if (!mayDiscard()) return;
      try {
        const result = path ? await window.kdmv.openProjectPath(path) : await window.kdmv.openProject();
        if (!result.ok || !result.file || !result.filePath) return;
        // a file keeps the presets beside the project
        apply({ ...result.file.project, customEffectPresets: result.file.customEffectPresets, customCaptionPresets: result.file.customCaptionPresets });
        remember(result.filePath);
        const missing = result.missingMedia ?? [];
        set({ title: nameOf(result.filePath), filePath: result.filePath, notice: missing.length ? `Missing files: ${missing.map(m => m.fileName).join(', ')}` : '' });
        useEditorStore.getState().go('editor');
      } catch (error) {
        set({ notice: `Could not open the project. ${message(error)}` });
      }
    },
    saveProject: async asNew => {
      if (!window.kdmv) return set({ notice: 'Saving works only in the desktop app.' });
      const snapshot = current();
      try {
        const result = asNew || !get().filePath
          ? await window.kdmv.saveProjectAs({ project: snapshot })
          : await window.kdmv.saveProject({ project: snapshot, filePath: get().filePath });
        if (!result.ok || !result.filePath) return;
        saved = snapshot;
        remember(result.filePath);
        set({ title: nameOf(result.filePath), filePath: result.filePath, notice: '' });
      } catch (error) {
        set({ notice: `Could not save. ${message(error)}` });
      }
    },
    forget: path => setRecent(get().recent.filter(r => r.path !== path)),
  };
});

interface Session { project: SavedProject; title: string; filePath?: string; dirty: boolean; }
const SESSION = 'kdmv.session';

function writeSession() {
  const { title, filePath } = useProjectStore.getState();
  const ok = store(SESSION, { project: current(), title, filePath, dirty: isDirty() } satisfies Session);
  if (!ok) useProjectStore.setState({ notice: 'Autosave failed: storage is full. Save the project to a file.' });
}

/** Brings back the last session, then keeps it (and the project file, if there is one) up to date. */
export function startAutosave() {
  const session = load<Session | null>(SESSION, null);
  if (session?.project?.clips) {
    apply(session.project);
    if (session.dirty) saved = null;
    useProjectStore.setState({ title: session.title, filePath: session.filePath });
  }

  let written = current();
  let meta = useProjectStore.getState();
  let soon: number | undefined;
  let later: number | undefined;
  const changed = () => {
    const now = current();
    const project = useProjectStore.getState();
    const edited = (Object.keys(now) as (keyof typeof now)[]).some(key => now[key] !== written[key]);
    if (!edited && project.title === meta.title && project.filePath === meta.filePath) return;
    written = now;
    meta = project;
    window.clearTimeout(soon);
    soon = window.setTimeout(writeSession, 400);
    window.clearTimeout(later);
    if (edited) later = window.setTimeout(() => {
      if (useProjectStore.getState().filePath && useSettingsStore.getState().autosaveFile && isDirty()) {
        void useProjectStore.getState().saveProject().then(writeSession);
      }
    }, 2000);
  };
  const stops = [useTimelineStore, useMediaStore, useEditorStore, useProjectStore].map(s => s.subscribe(changed));
  window.addEventListener('beforeunload', writeSession);
  return () => {
    stops.forEach(stop => stop());
    window.clearTimeout(soon);
    window.clearTimeout(later);
    window.removeEventListener('beforeunload', writeSession);
  };
}
