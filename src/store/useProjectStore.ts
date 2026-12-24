import { create } from 'zustand';
import type { AspectRatio, SavedSequence, TimelineClipState, TimelineMarker } from '../types/editor';
import { load, store } from '../utils/storage';
import { useSettingsStore } from './useSettingsStore';
import { fileName, isLocalPath, mediaKind } from '../utils/media';
import { useTimelineStore, type TimelineTrack } from './useTimelineStore';
import { useMediaStore, type MediaItem } from './useMediaStore';
import { useEditorStore } from './editorStore';
import type { VoiceProfile } from '../types/audioGen';
import type { VoiceModelRecord } from '../types/voiceModel';
import type { GlossaryTerm } from '../types/projectFile';
import type { MissingProjectMedia, RecoverySnapshot } from '../types/projectSafety';
import { generateAssSubtitles } from '../utils/assSubtitles';

export interface RecentProject { path: string; name: string; openedAt: string; }
export type { MissingProjectMedia };
interface SavedProject { tracks?: TimelineTrack[]; clips: TimelineClipState[]; media?: MediaItem[]; aspectRatio?: AspectRatio; beatMarkers?: number[]; speakerVoiceProfiles?: Record<string, VoiceProfile>; glossary?: GlossaryTerm[]; markers?: TimelineMarker[]; sequences?: SavedSequence[]; voiceModels?: Record<string, VoiceModelRecord>; }

const nameOf = (path: string) => fileName(path).replace(/\.capproj$/i, '');
let activeSpeakerVoiceProfiles: Record<string, VoiceProfile> = {};
let activeGlossary: GlossaryTerm[] = [];
let activeVoiceModels: Record<string, VoiceModelRecord> = {};
const defaultTracks = useTimelineStore.getState().tracks;
const current = () => {
  const { tracks, clips, beatMarkers, markers, sequences } = useTimelineStore.getState();
  return { tracks, clips, beatMarkers, markers, sequences, media: useMediaStore.getState().items, aspectRatio: useEditorStore.getState().state.aspectRatio, speakerVoiceProfiles: activeSpeakerVoiceProfiles, glossary: activeGlossary, voiceModels: activeVoiceModels };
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
  activeSpeakerVoiceProfiles = project.speakerVoiceProfiles ?? {};
  activeGlossary = project.glossary ?? [];
  activeVoiceModels = project.voiceModels ?? {};
  useProjectStore.setState({speakerVoiceProfiles: activeSpeakerVoiceProfiles, glossary: activeGlossary, voiceModels: activeVoiceModels, missingMedia:[]});
  const tracks = project.tracks?.length ? project.tracks : defaultTracks;
  useTimelineStore.setState({
    // projects saved before the effect track get one
    tracks: tracks.some(t => t.type === 'effect') ? tracks : [...tracks, ...defaultTracks.filter(t => t.type === 'effect')], clips: project.clips, beatMarkers: project.beatMarkers ?? [], markers: project.markers ?? [], sequences: project.sequences ?? [], selection: [],
    past: [], future: [], selectedClipId: null, currentTime: 0, playheadTime: 0,
  });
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
  missingMedia: MissingProjectMedia[];
  relinkMedia: (mapping: Record<string,string>) => void;
  collectProject: () => Promise<void>;
  /** Versions offered after a crash; null when there is nothing to ask. */
  recovery: RecoverySnapshot[] | null;
  restoreRecovery: (snapshot: RecoverySnapshot) => void;
  dismissRecovery: () => void;
  speakerVoiceProfiles: Record<string, VoiceProfile>;
  glossary: GlossaryTerm[];
  voiceModels: Record<string, VoiceModelRecord>;
  /** Stores or removes a record. With `replacing`, that character's earlier record for the video goes too. */
  setVoiceModel: (id: string, model?: VoiceModelRecord, replacing?: string) => void;
  setGlossary: (terms: GlossaryTerm[]) => void;
  setSpeakerVoiceProfile: (speakerId: string, profile?: VoiceProfile) => void;
  recent: RecentProject[];
  setTitle: (title: string) => void;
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
    missingMedia: [],
    relinkMedia: mapping => {
      const rows=get().missingMedia; const replacements=new Map(rows.filter(r=>mapping[r.clipId]).map(r=>[r.absolutePath,mapping[r.clipId]]));
      for(const [oldPath, newPath] of replacements) {
        const was=rows.find(r=>r.absolutePath===oldPath);
        void window.kdmv?.relinkProxy({oldPath,newPath,fileSize:was?.fileSize,mtimeMs:was?.mtimeMs}).then(({proxySrc})=>{
          if(proxySrc) useTimelineStore.setState(s=>({clips:s.clips.map(c=>c.src===newPath?{...c,proxySrc,proxyStatus:'ready' as const}:c)}));
        });
      }
      useTimelineStore.getState().editClips(list=>list.map(c=>{const src=replacements.get(c.src);return src?{...c,src,proxySrc:undefined,proxyStatus:undefined}:c;}));
      useMediaStore.setState(state=>({items:state.items.map(item=>{const p=replacements.get(item.path);return p?{...item,path:p,name:fileName(p)}:item;})}));
      set({missingMedia:rows.filter(r=>!mapping[r.clipId]),notice:rows.some(r=>!mapping[r.clipId])?'Some media still needs relinking.':''});
    },
    collectProject: async () => {
      if (!window.kdmv?.collectProject) return set({ notice: 'Packaging works only in the desktop app.' });
      try {
        const project = current();
        const captions = project.clips.filter(c => c.type === 'text');
        const assSubtitles = captions.length ? generateAssSubtitles({ clips: captions, resolution: project.aspectRatio === '9:16' ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 } }) : undefined;
        const result = await window.kdmv.collectProject({ ...project, title: get().title, assSubtitles });
        if (result.ok) set({ notice: `Project packaged to ${result.folder}${result.missing?.length ? `. Not found, so left out: ${result.missing.join(', ')}` : ''}` });
      } catch (error) {
        set({ notice: `Could not package project. ${message(error)}` });
      }
    },
    recovery: null,
    restoreRecovery: snapshot => {
      apply(snapshot.project as SavedProject);
      if (snapshot.dirty !== false) saved = null;
      set({ title: snapshot.title ?? 'Recovered project', filePath: snapshot.filePath, recovery: null, notice: 'Recovered unsaved work.' });
    },
    dismissRecovery: () => {
      void window.kdmv?.clearRecoverySnapshots();
      store(SESSION, null);
      set({ recovery: null });
    },
    speakerVoiceProfiles: {},
    glossary: [],
    voiceModels: {},
    setVoiceModel: (id, model, replacing) => set(state => {
      const next = Object.fromEntries(Object.entries(state.voiceModels).filter(([key, m]) => key !== id && !(replacing && m.characterId === replacing && m.sourceVideo === model?.sourceVideo)));
      if (model) next[id] = model;
      activeVoiceModels = next;
      return { voiceModels: next };
    }),
    setGlossary: (terms) => { const glossary=terms.filter(t=>t.source.trim()&&t.translation.trim()); activeGlossary=glossary; set({glossary}); },
    setSpeakerVoiceProfile: (speakerId, profile) => set(state => { const next={...state.speakerVoiceProfiles}; if(profile) next[speakerId]=profile; else delete next[speakerId]; activeSpeakerVoiceProfiles=next; return {speakerVoiceProfiles:next}; }),
    recent: load<RecentProject[]>('kdmv.recent', []),
    setTitle: (next) => {
      const clean = next.trim();
      if (clean) set({ title: clean });
    },
    newProject: () => {
      if (!mayDiscard()) return;
      void window.kdmv?.clearRecoverySnapshots();
      const defaults = useSettingsStore.getState();
      useTimelineStore.setState(s => ({ autoDucking: { ...s.autoDucking, enabled: defaults.defaultAutoDucking } }));
      apply({ clips: [], aspectRatio: defaults.defaultAspectRatio });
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
        apply(result.file.project);
        void window.kdmv.clearRecoverySnapshots();
        remember(result.filePath);
        const missing = result.missingMedia ?? [];
        set({ title: nameOf(result.filePath), filePath: result.filePath, missingMedia: missing, notice: missing.length ? `Missing files: ${missing.map(m => m.fileName).join(', ')}` : '' });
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
        void window.kdmv.clearRecoverySnapshots();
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

let lastRecoverySnapshot=0;
function writeSession() {
  const { title, filePath } = useProjectStore.getState();
  const project=current(); const dirty=isDirty();
  const ok = store(SESSION, { project, title, filePath, dirty } satisfies Session);
  const now=Date.now();
  if(window.kdmv?.saveRecoverySnapshot && now-lastRecoverySnapshot>=30000) { lastRecoverySnapshot=now; void window.kdmv.saveRecoverySnapshot({project,title,filePath,dirty}).catch(()=>{}); }
  if (!ok) useProjectStore.setState({ notice: 'Autosave failed: storage is full. Save the project to a file.' });
}

/** After a crash the user picks what to bring back; after a normal exit the last session simply returns. */
async function restoreAtStartup() {
  const session = load<Session | null>(SESSION, null);
  const status = await window.kdmv?.recoveryStatus?.().catch(() => undefined);
  const unsaved = (status?.snapshots ?? []).filter(s => s.dirty && s.project);
  if (status?.uncleanExit) {
    // the session kept in this window is newer than any rolling snapshot
    const last: RecoverySnapshot[] = session?.dirty && session.project?.clips ? [{ ...session, createdAt: new Date().toISOString() }] : [];
    if (last.length || unsaved.length) return useProjectStore.setState({ recovery: [...last, ...unsaved] });
  }
  if (session?.project?.clips) {
    if (session.dirty && !window.confirm(`Kdmv Studio recovered an unsaved ${session.title || 'project'} session. Restore it?`)) {
      apply({ clips: [] });
      useProjectStore.setState({ title: 'Untitled project', filePath: undefined });
      store(SESSION, null);
      return;
    }
    apply(session.project);
    if (session.dirty) saved = null;
    useProjectStore.setState({ title: session.title, filePath: session.filePath });
  } else if (unsaved.length) {
    useProjectStore.setState({ recovery: unsaved });
  }
}

/** Brings back the last session, then keeps it (and the project file, if there is one) up to date. */
export function startAutosave() {
  void restoreAtStartup();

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
