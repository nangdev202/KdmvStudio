import { clampZoom } from '../utils/timelineZoom';
import { closeGapsAll, removeMarkerRange, removeRange, rippleTrimAll } from '../utils/rippleAll';
import { create } from 'zustand';
import { useSettingsStore } from './useSettingsStore';
import type { TransformKeyframeProperty, TransformKeyframe } from '../types/timeline';
import type { SpeedCurveConfig, AutoDuckingSettings } from '../types/timeline';
import type { CaptionWord, TransitionMeta } from '../types/editor';
import type { TimelineClipState, TrackKind, ClipKeyframe, KeyframeProperty } from '../types/editor';

export interface TimelineTrack { id: string; type: TrackKind; name: string; muted?: boolean; hidden?: boolean; locked?: boolean; }
import { evaluateKeyframes } from '../types/timeline';
import { splitTtsCaptions } from '../utils/audioGenCaptions';
import { applyPreset, captionPresets } from '../utils/captionPresets';
import { effectsOf, newEffect } from '../utils/effects';
import { toPreset } from '../utils/effectPresets';
import type { CustomEffectPreset, CustomCaptionPreset } from '../types/projectFile';
import type { VideoEffectConfig, EffectPreset } from '../types/editor';
import { neighbours, speedOf, trimClip as trimmed, type Edge } from '../utils/trim';
import { shiftClip, shiftClips } from '../utils/captionEdit';
import { detectBeatsFromPeaks } from '../utils/beatDetection';
import { collapse, expand, moveCompound, outerCompound, placeSequence, toSequence } from '../utils/compound';
import { rippleTrim, rollTrim, type TrimMode } from '../utils/trimModes';
import { planPipelineTimeline, type PipelineInsert } from '../utils/autoPipelineTimeline';
import { beatCutPoints, markersFromBeats } from '../utils/beatActions';
import type { SavedSequence, TimelineMarker } from '../types/editor';

interface Snapshot { tracks: TimelineTrack[]; clips: TimelineClipState[]; markers?: TimelineMarker[]; sequences?: SavedSequence[]; autoDucking?: AutoDuckingSettings; }
interface TimelineStore extends Snapshot {
  markers: TimelineMarker[]; sequences: SavedSequence[];
  /** Turns the detected beats into timeline markers. Returns how many were added. */
  markBeats:()=>number;
  /** Splits the selected clip on every `every`th beat. Returns the number of cuts. */
  cutToBeats:(every?:number)=>number;
  /** Clips chosen together with Ctrl+click. */
  selection: string[]; toggleInSelection:(id:string)=>void;
  syncRipple: boolean; toggleSyncRipple:()=>void;
  /** Takes `from`–`to` out of every unlocked track. */
  rippleCut:(from:number,to:number)=>void;
  trimMode: TrimMode; setTrimMode:(mode:TrimMode)=>void;
  addMarker:(time?:number)=>void; updateMarker:(id:string,patch:Partial<Omit<TimelineMarker,'id'>>)=>void; removeMarker:(id:string)=>void;
  collapseSelection:(name?:string)=>void; expandCompound:(id:string)=>void; moveCompoundTo:(id:string,from:number,to:number)=>void;
  saveSequence:(compoundId:string)=>void; insertSequence:(sequenceId:string,at?:number)=>void;
  linkClips:boolean; toggleLinkClips:()=>void; unlinkClipGroup:(id:string)=>void;
  autoDucking:AutoDuckingSettings; setAutoDucking:(patch:Partial<AutoDuckingSettings>,commitHistory?:boolean)=>void; setClipAudioRole:(clipId:string,role:'dialogue'|'music'|'sfx')=>void;
  selectedClipId: string | null; currentTime: number; playheadTime: number; zoom: number; beatMarkers: number[]; snapEnabled: boolean; snapGuide: number|null; past: Snapshot[]; future: Snapshot[];
  selectClip: (id: string | null) => void; setCurrentTime:(timeSec:number)=>void; setPlayhead: (time: number) => void; setZoom: (zoom: number) => void;
  addTrack:(type:TrackKind,name?:string)=>string; ensureTrack:(type:TrackKind,name:string)=>string; removeTrack:(id:string)=>void;
  addTransition:(transition:TransitionMeta)=>void; toggleSnap:()=>void; setSnapGuide:(time:number|null)=>void; toggleTrack:(id:string,key:'muted'|'hidden'|'locked')=>void; snapTime:(time:number)=>number;
  addClip: (clip: Omit<TimelineClipState, 'id'> & { id?: string }) => string;
  insertTtsWithCaptions:(audio:Omit<TimelineClipState,'id'>,text:string,addCaptions:boolean,words?:CaptionWord[])=>void;
  applySubtitleVoiceover:(audioClips:TimelineClipState[],subtitleUpdates:Map<string,Partial<TimelineClipState>>,opts?:{enableDucking?:boolean;muteVideoTracks?:boolean})=>void;

  /** Adds a one-click pipeline run as a single Undo step. Throws, changing nothing, if it cannot all be done. */
  applyAutoPipeline:(insert:PipelineInsert)=>void;
  extractAudioFromClip:(clipId:string)=>string|null;
  resetTransform:(clipId:string)=>void;
  applyAdjustmentsToAll:(sourceClipId:string)=>void;
  moveClip: (id: string, startTime: number) => void;
  toggleKeyframeAtPlayhead:(id:string,prop:TransformKeyframeProperty,value:number)=>void; stepToKeyframe:(id:string,prop:TransformKeyframeProperty,direction:'prev'|'next')=>void;
  updateTransform: (id: string, transform: Partial<TimelineClipState['transform']>) => void;
  updateProperties: (id: string, properties: Partial<Omit<TimelineClipState, 'id'|'trackId'|'type'|'src'|'startTime'|'duration'|'inPoint'|'outPoint'|'transform'|'color'>>) => void;
  updateClipChromaKey:(id:string,patch:Partial<NonNullable<TimelineClipState['chromaKey']>>)=>void; updateClipMask:(id:string,patch:Partial<NonNullable<TimelineClipState['mask']>>)=>void; setClipMaskPreview:(id:string,patch:Partial<NonNullable<TimelineClipState['mask']>>)=>void; commitClipMask:(id:string)=>void; updateChromaKey: (id:string, properties: Partial<NonNullable<TimelineClipState['chromaKey']>>) => void; updateMask: (id:string, properties: Partial<NonNullable<TimelineClipState['mask']>>) => void;
  setProxy:(id:string,proxySrc:string,status?:TimelineClipState['proxyStatus'])=>void; setWaveform: (id:string,waveform:number[])=>void; toggleBeatMarker:(time:number)=>void; setBeatMarkers:(markers:number[])=>void; detectBeats:()=>void; setSpeedMode:(id:string,mode:SpeedCurveConfig['mode'])=>void; setLinearSpeed:(id:string,speed:number)=>void; toggleReverse:(id:string)=>void; applySpeedPreset:(id:string,preset:SpeedCurveConfig['preset'])=>void; updateSpeedCurvePoints:(id:string,points:SpeedCurveConfig['points'])=>void; setSpeedCurve: (id:string, curve: TimelineClipState['speedCurve']) => void; getPlaybackRate: (time:number) => number;
  addKeyframe: (id: string, property: KeyframeProperty, time: number) => void; removeKeyframe: (id: string, keyframeId: string) => void;
  evaluateClip: (id: string, time: number) => Partial<Record<KeyframeProperty, number>>;
  previewTrim:(original:TimelineClipState,edge:Edge,time:number,sourceLength:number,base?:TimelineClipState[],lengthOf?:(clip:TimelineClipState)=>number)=>void; commitTrim:(original:TimelineClipState,before:Snapshot)=>void; removeTransition:(transition:TransitionMeta)=>void; splitClipAtPlayhead: () => void;
  addCaptions:(captions:TimelineClipState[],from:number,to:number)=>void; editClips:(change:(clips:TimelineClipState[])=>TimelineClipState[])=>void; previewShift:(base:Snapshot,ids:ReadonlySet<string>,offset:number)=>void; commitPreview:(base:Snapshot)=>void; previewProperties:(id:string,patch:Partial<TimelineClipState>)=>void;
  addClipEffect:(clipId:string,preset:EffectPreset|CustomEffectPreset)=>void; addEffectClip:(preset:EffectPreset|CustomEffectPreset,startTime:number)=>void;
  customEffectPresets:CustomEffectPreset[]; saveEffectPreset:(clipId:string,name:string)=>void; renameEffectPreset:(presetId:string,name:string)=>void; deleteEffectPreset:(presetId:string)=>void; updateClipEffect:(clipId:string,effectId:string,patch:Partial<VideoEffectConfig>)=>void; previewClipEffect:(clipId:string,effectId:string,patch:Partial<VideoEffectConfig>)=>void; removeClipEffect:(clipId:string,effectId:string)=>void; toggleClipEffect:(clipId:string,effectId:string)=>void; keepRanges:(id:string,ranges:[number,number][])=>void; replaceSource:(id:string,src:string)=>void; zoomMotion:(id:string,direction:'in'|'out')=>void;
  customCaptionPresets: CustomCaptionPreset[]; saveCustomCaptionPreset:(name:string,sourceClipId:string)=>void; renameCustomCaptionPreset:(id:string,name:string)=>void; deleteCustomCaptionPreset:(id:string)=>void; applyCustomCaptionPreset:(id:string,target:'selected'|'all-subtitles')=>void;
  clipboard: TimelineClipState|null; copySelected:()=>void; paste:()=>void; duplicateSelected:()=>void; freezeFrame:(seconds?:number)=>void;
  setTransformValue:(id:string,prop:TransformKeyframeProperty,value:number)=>void; deleteSelected: () => void; rippleDeleteSelected:()=>void; closeTrackGaps:(trackId:string)=>void; hydrateCustomCaptionPresets:(presets?:CustomCaptionPreset[])=>void;
  undo: () => void; redo: () => void; canUndo: () => boolean; canRedo: () => boolean;
}
const initialTracks: TimelineTrack[] = [{id:'video-1',type:'video',name:'Video'},{id:'overlay-1',type:'overlay',name:'Overlay'},{id:'audio-1',type:'audio',name:'Audio'},{id:'text-1',type:'text',name:'Text'},{id:'effect-1',type:'effect',name:'Effect'}];
const initialClips: TimelineClipState[] = [];
function freeStart(clips: TimelineClipState[], trackId: string, from: number, duration: number) {
  let start = from;
  for (const c of clips.filter(x => x.trackId === trackId).sort((a, b) => a.startTime - b.startTime)) {
    if (c.startTime < start + duration - 0.001 && c.startTime + c.duration > start + 0.001) start = c.startTime + c.duration;
  }
  return start;
}
function frozenTransform(clip: TimelineClipState, local: number) {
  const transform = { ...clip.transform, keyframes: undefined };
  for (const property of ['x', 'y', 'scale', 'rotation', 'opacity'] as const) {
    transform[property] = evaluateKeyframes((clip.transform.keyframes ?? []).filter(k => k.property === property), local, clip.transform[property]);
  }
  return transform;
}
/** The clip cut in two at `at`, a timeline time inside it. Transitions out of it move to the right half. */
function splitAt(clips: TimelineClipState[], id: string, at: number) {
  const clip = clips.find(c => c.id === id)!;
  // a cut inside the clip hits no limit, but the source has to count as finite or the in-point does not move
  const limits = { sourceLength: Number.MAX_SAFE_INTEGER };
  const left = trimmed(clip, 'end', at, limits);
  const right = { ...trimmed(clip, 'start', at, limits), id: crypto.randomUUID(), name: clip.type === 'text' || clip.name.endsWith(' (split)') ? clip.name : `${clip.name} (split)` };
  const moved = (t: TransitionMeta) => (t.clipAId === clip.id ? { ...t, clipAId: right.id } : t);
  return {
    rightId: right.id,
    clips: clips.flatMap(c => c.id === id
      ? [{ ...left, transitions: left.transitions?.filter(t => t.clipBId === id) }, { ...right, transitions: right.transitions?.filter(t => t.clipAId === id).map(moved) }]
      : [{ ...c, transitions: c.transitions?.map(moved) }]),
  };
}
/** Ripple edits on a video track carry the other tracks along, unless the switch is off. */
const carriesAll = (s: { syncRipple: boolean; tracks: TimelineTrack[] }, trackId: string) => s.syncRipple && s.tracks.find(t => t.id === trackId)?.type === 'video';
const lockedTracks = (s: { tracks: TimelineTrack[] }) => new Set(s.tracks.filter(t => t.locked).map(t => t.id));

const snapshot = (s: Snapshot): Snapshot => ({tracks:s.tracks, clips:s.clips, markers:s.markers, sequences:s.sequences, autoDucking:s.autoDucking});
export const useTimelineStore = create<TimelineStore>((set, get) => {
  const commit = (change: (s: Snapshot) => Snapshot) => set(s => ({...change(s), past:[...s.past, snapshot(s)].slice(-50), future:[]}));
  const locked = (id?: string | null) => { const clip = get().clips.find(c => c.id === id); return !!clip && !!get().tracks.find(t => t.id === clip.trackId)?.locked; };
  const effectsFrom = (preset: EffectPreset | CustomEffectPreset): VideoEffectConfig[] =>
    'effects' in preset ? preset.effects.map(e => ({ ...e, id: crypto.randomUUID() })) : [newEffect(preset)];
  const withEffects = (clips: TimelineClipState[], id: string, change: (effects: VideoEffectConfig[]) => VideoEffectConfig[]) =>
    clips.map(c => (c.id === id ? { ...c, effect: undefined, effects: change(effectsOf(c)) } : c));
  const patchOne = (effectId: string, patch: Partial<VideoEffectConfig>) => (effects: VideoEffectConfig[]) => effects.map(e => (e.id === effectId ? { ...e, ...patch } : e));
  return { markers: [], sequences: [], selection: [], trimMode: 'normal',
    setTrimMode: trimMode => set({ trimMode }),
    toggleInSelection: id => set(s => {
      const chosen = s.selection.length ? s.selection : s.selectedClipId ? [s.selectedClipId] : [];
      const selection = chosen.includes(id) ? chosen.filter(x => x !== id) : [...chosen, id];
      return { selection, selectedClipId: selection.at(-1) ?? null };
    }),
    addMarker: time => commit(s => {
      const at = Math.max(0, time ?? get().playheadTime);
      return { ...s, markers: [...(s.markers ?? []), { id: crypto.randomUUID(), time: at, note: '', color: '#00C4CC' }].sort((a, b) => a.time - b.time) };
    }),
    updateMarker: (id, patch) => commit(s => ({ ...s, markers: (s.markers ?? []).map(m => (m.id === id ? { ...m, ...patch } : m)) })),
    removeMarker: id => commit(s => ({ ...s, markers: (s.markers ?? []).filter(m => m.id !== id) })),
    markBeats: () => {
      const made = markersFromBeats(get().beatMarkers, get().markers ?? []);
      if (made.length) commit(s => ({ ...s, markers: [...(s.markers ?? []), ...made].sort((a, b) => a.time - b.time) }));
      return made.length;
    },
    cutToBeats: (every = 1) => {
      const clip = get().clips.find(c => c.id === get().selectedClipId);
      if (!clip || clip.compound || locked(clip.id)) return 0;
      const points = beatCutPoints(clip, get().beatMarkers, every);
      if (!points.length) return 0;
      commit(s => {
        let clips = s.clips, id = clip.id;
        for (const at of points) ({ clips, rightId: id } = splitAt(clips, id, at));
        return { ...s, clips };
      });
      return points.length;
    },
    collapseSelection: name => {
      const { clips, selection } = get();
      const next = collapse(clips, selection, name ?? `Compound ${new Set(clips.flatMap(c => c.compound?.map(x => x.id) ?? [])).size + 1}`, () => crypto.randomUUID());
      if (next === clips) return;
      commit(s => ({ ...s, clips: next }));
      set({ selection: [] });
    },
    expandCompound: id => commit(s => ({ ...s, clips: expand(s.clips, id) })),
    moveCompoundTo: (id, from, to) => {
      const by = get().snapTime(to) - from;
      if (get().clips.some(c => outerCompound(c)?.id === id && locked(c.id))) return;
      const next = moveCompound(get().clips, id, by);
      if (next !== get().clips) commit(s => ({ ...s, clips: next }));
    },
    saveSequence: id => {
      const made = toSequence(get().clips, id, () => crypto.randomUUID());
      if (made) commit(s => ({ ...s, sequences: [...(s.sequences ?? []), made] }));
    },
    insertSequence: (sequenceId, at) => {
      const found = get().sequences.find(x => x.id === sequenceId);
      if (!found) return;
      const made = placeSequence(get().clips, found, at ?? get().playheadTime, get().tracks, () => crypto.randomUUID());
      commit(s => ({ ...s, clips: [...s.clips, ...made] }));
      set({ selectedClipId: made[0].id, selection: [] });
    },
    syncRipple: typeof localStorage === 'undefined' || localStorage.getItem('kdmv.syncRipple') !== 'off',
    toggleSyncRipple:()=>set(s=>{ if (typeof localStorage !== 'undefined') localStorage.setItem('kdmv.syncRipple', s.syncRipple ? 'off' : 'on'); return { syncRipple:!s.syncRipple }; }),
    rippleCut: (from,to) => commit(s=>({...s,clips:removeRange(s.clips,from,to,lockedTracks(s)),markers:removeMarkerRange(s.markers??[],from,to)})),
    linkClips:true, toggleLinkClips:()=>set(s=>({linkClips:!s.linkClips})), unlinkClipGroup:id=>set(s=>({clips:s.clips.map(c=>c.id===id?{...c,groupId:undefined}:c)})), autoDucking:{enabled:useSettingsStore.getState().defaultAutoDucking,duckDb:12,attackMs:25,releaseMs:350,targetRole:'music'}, tracks: initialTracks, clips: initialClips, selectedClipId:null, currentTime:0, playheadTime:0, zoom:20, beatMarkers:[], snapEnabled:useSettingsStore.getState().defaultSnapEnabled, snapGuide:null, past:[], future:[],
    selectClip: selectedClipId => set({selectedClipId, selection: selectedClipId ? [selectedClipId] : []}), setCurrentTime: timeSec => set({currentTime:Math.max(0,timeSec),playheadTime:Math.max(0,timeSec)}), setPlayhead: playheadTime => set({playheadTime:Math.max(0,playheadTime),currentTime:Math.max(0,playheadTime)}), setZoom: zoom => set({zoom:clampZoom(zoom)}), toggleSnap:()=>set(s=>{ useSettingsStore.getState().update({defaultSnapEnabled:!s.snapEnabled}); return {snapEnabled:!s.snapEnabled}; }), setSnapGuide:snapGuide=>set({snapGuide}), toggleTrack:(id,key)=>set(s=>({tracks:s.tracks.map(t=>t.id===id?{...t,[key]:!t[key]}:t)})), snapTime:time=>{const s=get();if(!s.snapEnabled)return time;const points=[0,s.playheadTime,...s.beatMarkers,...s.markers.map(m=>m.time),...s.clips.flatMap(c=>[c.startTime,c.startTime+c.duration])];const near=points.find(p=>Math.abs(p-time)<8/get().zoom);return near??time},
    addTrack: (type, name) => {
      const same = get().tracks.filter(t => t.type === type).length;
      const base = type[0].toUpperCase() + type.slice(1);
      const id = `${type}-${same + 1}-${crypto.randomUUID().slice(0, 4)}`;
      const label = name ?? `${base} ${same + 1}`;
      commit(s => ({ ...s, tracks: [...s.tracks, { id, type, name: label }] }));
      return id;
    },
    ensureTrack: (type, name) => {
      const existing = get().tracks.find(t => t.type === type && t.name.toLowerCase() === name.toLowerCase() && !t.locked);
      if (existing) return existing.id;
      return get().addTrack(type, name);
    },
    removeTrack: id => {
      if (get().tracks.length <= 1) return;
      commit(s => ({ tracks: s.tracks.filter(t => t.id !== id), clips: s.clips.filter(c => c.trackId !== id) }));
    },
    addTransition: transition => commit(s=>({...s,clips:s.clips.map(c=>c.id===transition.clipAId||c.id===transition.clipBId?{...c,transitions:[...(c.transitions??[]).filter(t=>!(t.clipAId===transition.clipAId&&t.clipBId===transition.clipBId)),transition]}:c)})),
    addClip: data => { const id=data.id ?? crypto.randomUUID(); commit(s => ({...s, clips:[...s.clips,{...data,id}]})); set({selectedClipId:id}); return id; },
    insertTtsWithCaptions: (audio, text, addCaptions, realWords) => {
      const found = get().tracks.find(t => t.type === 'text' && !t.locked);
      const track = found ?? { id: get().tracks.some(t => t.id === 'text-1') ? crypto.randomUUID() : 'text-1', type: 'text' as const, name: 'Text' };
      const groupId = audio.groupId ?? crypto.randomUUID();
      const captions = (addCaptions ? splitTtsCaptions(text, audio.duration) : []).map(part => {
        const startTime = audio.startTime + part.start;
        const endTime = startTime + part.duration;
        const matchedWords = realWords?.length
          ? realWords
              .filter(w => audio.startTime + w.end > startTime && audio.startTime + w.start < endTime)
              .map(w => ({ word: w.word, start: audio.startTime + w.start, end: audio.startTime + w.end }))
          : undefined;
        return applyPreset({
          id: crypto.randomUUID(), trackId: track.id, type: 'text', src: '', name: part.text, startTime, duration: part.duration,
          inPoint: 0, outPoint: part.duration, transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, color: '#B85D19',
          captionLanguage: audio.captionLanguage, groupId,
          captionWords: matchedWords?.length ? matchedWords : part.words.map(w => ({ word: w.word, start: audio.startTime + w.start, end: audio.startTime + w.end })),
        }, captionPresets[matchedWords?.length ? 1 : 0]);
      });
      const id = crypto.randomUUID();
      commit(s => ({ ...s, tracks: found || !captions.length ? s.tracks : [...s.tracks, track], clips: [...s.clips, { ...audio, id, groupId }, ...captions] }));
      set({ selectedClipId: id });
    },
    applySubtitleVoiceover: (audioClips, subtitleUpdates, opts = {}) => {
      if (!audioClips.length) return;
      // a regenerated line replaces its earlier voiceover
      const replaced = new Set(audioClips.map(c => c.id));
      commit(s => ({
        tracks: opts.muteVideoTracks ? s.tracks.map(t => (t.type === 'video' ? { ...t, muted: true } : t)) : s.tracks,
        clips: [
          ...s.clips.filter(c => !replaced.has(c.id)).map(c => {
            const patch = subtitleUpdates.get(c.id);
            return patch ? { ...c, ...patch } : c;
          }),
          ...audioClips,
        ],
      }));
      if (opts.enableDucking) {
        set(s => ({ autoDucking: { ...s.autoDucking, enabled: true } }));
      }
      set({ selectedClipId: audioClips[0].id });
    },
    applyAutoPipeline: insert => {
      const next = planPipelineTimeline(get(), insert);
      commit(s => ({ ...s, ...next }));
    },
    extractAudioFromClip: clipId => {
      const clip = get().clips.find(c => c.id === clipId);
      if (!clip || (clip.type !== 'video' && clip.type !== 'overlay') || !clip.src || locked(clipId)) return null;
      const audioTrackId = get().tracks.find(t => t.type === 'audio' && !t.locked)?.id ?? get().addTrack('audio', 'Extracted Audio');
      const groupId = clip.groupId ?? crypto.randomUUID();
      const newId = crypto.randomUUID();
      const extracted: TimelineClipState = {
        id: newId,
        trackId: audioTrackId,
        type: 'audio',
        src: clip.src,
        name: `${clip.name} (Audio)`,
        startTime: clip.startTime,
        duration: clip.duration,
        inPoint: clip.inPoint,
        outPoint: clip.outPoint,
        speed: clip.speed,
        reversed: clip.reversed,
        volume: clip.volume ?? 1,
        fadeIn: clip.fadeIn,
        fadeOut: clip.fadeOut,
        pitch: clip.pitch,
        denoise: clip.denoise,
        voiceEffect: clip.voiceEffect,
        audioRole: clip.audioRole ?? 'dialogue',
        transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
        color: '#2F6F4E',
        groupId,
      };
      commit(s => ({
        ...s,
        clips: [...s.clips.map(c => (c.id === clipId ? { ...c, volume: 0, groupId } : c)), extracted],
      }));
      set({ selectedClipId: newId });
      return newId;
    },
    resetTransform: clipId => {
      if (locked(clipId)) return;
      commit(s => ({
        ...s,
        clips: s.clips.map(c => (c.id === clipId ? { ...c, mirror: false, blur: 0, transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 } } : c)),
      }));
    },
    applyAdjustmentsToAll: sourceClipId => {
      const source = get().clips.find(c => c.id === sourceClipId);
      if (!source?.adjustments) return;
      const adj = { ...source.adjustments };
      commit(s => ({
        ...s,
        clips: s.clips.map(c => ((c.type === 'video' || c.type === 'overlay') && !locked(c.id) ? { ...c, adjustments: { ...adj } } : c)),
      }));
    },
    moveClip: (id,startTime) => { const origin=get().clips.find(c=>c.id===id), delta=origin?Math.max(0,get().snapTime(startTime))-origin.startTime:0; if(!origin||locked(id))return; const group=get().linkClips&&origin.groupId?get().clips.filter(c=>c.groupId===origin.groupId&&!locked(c.id)):get().clips.filter(c=>c.id===id); commit(s=>({...s,clips:s.clips.map(c=>group.some(g=>g.id===c.id)?shiftClip(c,Math.max(0,c.startTime+delta)-c.startTime):c)})); },
    toggleKeyframeAtPlayhead:(id,prop,value)=>commit(s=>({...s,clips:s.clips.map(c=>{if(c.id!==id)return c;const ks=c.transform.keyframes??[],time=get().currentTime-c.startTime,found=ks.find(k=>k.property===prop&&Math.abs(k.time-time)<.04);return {...c,transform:{...c.transform,keyframes:found?ks.filter(k=>k.id!==found.id):[...ks,{id:crypto.randomUUID(),property:prop,time,value}]}}})})), stepToKeyframe:(id,prop,direction)=>{const c=get().clips.find(x=>x.id===id);if(!c)return;const now=get().currentTime-c.startTime,ks=(c.transform.keyframes??[]).filter(k=>k.property===prop).sort((a,b)=>a.time-b.time),target=direction==='prev'?ks.filter(k=>k.time<now).at(-1):ks.find(k=>k.time>now);if(target)get().setCurrentTime(c.startTime+target.time)},
    updateTransform: (id, transform) => commit(s => ({...s, clips:s.clips.map(c=>c.id===id?{...c,transform:{...c.transform,...transform}}:c)})),
    updateProperties: (id, properties) => commit(s => ({...s, clips:s.clips.map(c=>c.id===id?{...c,...properties}:c)})),
    setClipMaskPreview:(id,patch)=>set(s=>({clips:s.clips.map(c=>c.id===id?{...c,mask:{shape:'none',feather:0,invert:false,x:0,y:0,scale:1,rotation:0,...c.mask,...patch}}:c)})), commitClipMask:id=>{const c=get().clips.find(x=>x.id===id);if(c)commit(s=>({...s,clips:s.clips.map(x=>x.id===id?{...x,mask:c.mask}:x)}))}, updateClipChromaKey:(id,patch)=>commit(s=>({...s,clips:s.clips.map(c=>c.id===id?{...c,chromaKey:{enabled:false,color:'#00FF00',similarity:.5,smoothness:.2,spillSuppression:0,...c.chromaKey,...patch}}:c)})), updateClipMask:(id,patch)=>commit(s=>({...s,clips:s.clips.map(c=>c.id===id?{...c,mask:{shape:'none',feather:0,invert:false,x:0,y:0,scale:1,rotation:0,...c.mask,...patch}}:c)})),
    updateChromaKey: (id,properties) => commit(s=>({...s,clips:s.clips.map(c=>c.id===id?{...c,chromaKey:{enabled:true,color:'#00FF00',similarity:.5,smoothness:.2,spillSuppression:0,...c.chromaKey,...properties}}:c)})),
    setProxy:(id,proxySrc,status='ready')=>set(s=>({clips:s.clips.map(c=>c.id===id?{...c,proxySrc,proxyStatus:status}:c)})), setWaveform: (id,waveform) => set(s=>({clips:s.clips.map(c=>c.id===id?{...c,audio:{...(c.audio??{peaks:[]}),peaks:waveform}}:c)})),
    toggleBeatMarker:time=>set(s=>{const old=s.beatMarkers.find(x=>Math.abs(x-time)<.12);return {beatMarkers:old?s.beatMarkers.filter(x=>x!==old):[...s.beatMarkers,time].sort((a,b)=>a-b)}}),
    setBeatMarkers: markers => set({ beatMarkers: [...new Set(markers)].sort((a, b) => a - b) }),
    detectBeats: () => {
      const { clips, selectedClipId } = get();
      const target =
        clips.find(c => c.id === selectedClipId && (c.type === 'audio' || c.type === 'video') && c.audio?.peaks?.length) ??
        clips.find(c => c.type === 'audio' && c.audio?.peaks?.length) ??
        clips.find(c => c.audio?.peaks?.length);
      if (target?.audio?.peaks?.length) {
        const found = detectBeatsFromPeaks(target.audio.peaks, target.startTime, target.duration);
        if (found.length) return set({ beatMarkers: found });
      }
      // nothing audible to go by: no markers, so that nothing gets cut on made-up beats
      set({ beatMarkers: [] });
    },
    updateMask: (id,properties) => commit(s=>({...s,clips:s.clips.map(c=>c.id===id?{...c,mask:{shape:'none',feather:0,invert:false,x:0,y:0,scale:1,rotation:0,...c.mask,...properties}}:c)})),
    setSpeedMode:(id,mode)=>commit(s=>({...s,clips:s.clips.map(c=>c.id===id?{...c,speedConfig:{mode,speed:c.speed??1,reversed:c.reversed??false,preset:'Reset',points:c.speedConfig?.points??[{x:0,y:1},{x:1,y:1}]}}:c)})), setLinearSpeed:(id,speed)=>commit(s=>({...s,clips:s.clips.map(c=>c.id===id?{...c,speed:speed,speedConfig:{mode:'custom',speed,reversed:c.reversed??false,preset:'Reset',points:c.speedConfig?.points??[{x:0,y:speed},{x:1,y:speed}]}}:c)})), toggleReverse:id=>commit(s=>({...s,clips:s.clips.map(c=>c.id===id?{...c,reversed:!(c.reversed??false),speedConfig:{...(c.speedConfig??{mode:'custom',speed:c.speed??1,preset:'Reset',points:[{x:0,y:1},{x:1,y:1}]}),reversed:!(c.reversed??false)}}:c)})), applySpeedPreset:(id,preset)=>{const map:any={Montage:[{x:0,y:.8},{x:.4,y:1.3},{x:1,y:.8}],Hero:[{x:0,y:.3},{x:.5,y:1.7},{x:1,y:1.2}],Bullet:[{x:0,y:1.8},{x:.5,y:.2},{x:1,y:.6}],'Jump Cut':[{x:0,y:.4},{x:.5,y:1.8},{x:1,y:.4}],Reset:[{x:0,y:1},{x:1,y:1}]};commit(s=>({...s,clips:s.clips.map(c=>c.id===id?{...c,speedConfig:{mode:'curve',speed:c.speed??1,reversed:c.reversed??false,preset,points:map[preset]}}:c)}))}, updateSpeedCurvePoints:(id,points)=>commit(s=>({...s,clips:s.clips.map(c=>c.id===id?{...c,speedConfig:{...(c.speedConfig??{mode:'curve',speed:1,reversed:false,preset:'Reset'}),mode:'curve',points}}:c)})),
    setSpeedCurve: (id,speedCurve) => commit(s=>({...s,clips:s.clips.map(c=>c.id===id?{...c,speedMode:'curve',speedCurve}:c)})),
    getPlaybackRate: time => {const c=get().clips.find(x=>x.id===get().selectedClipId);if(!c)return 1;if(c.reversed)return -1;if(c.speedMode!=='curve'||!c.speedCurve)return c.speed??1;const p=c.speedCurve.points;const t=Math.max(0,Math.min(1,(time-c.startTime)/c.duration));const u=1-t;return Math.max(.1,Math.min(10,(u*u*u*p[0].y+3*u*u*t*p[1].y+3*u*t*t*p[2].y+t*t*t*p[3].y)*10));},
    addKeyframe: (id, property, time) => commit(s => ({...s,clips:s.clips.map(c=>{if(c.id!==id)return c;const value=property in c.transform?(c.transform as any)[property]:(c as any)[property]??0;const k={id:crypto.randomUUID(),property,time:Math.max(c.startTime,Math.min(c.startTime+c.duration,time)),value};return {...c,keyframes:[...(c.keyframes??[]).filter(x=>!(x.property===property&&x.time===k.time)),k]}})})),
    removeKeyframe: (id,keyframeId) => commit(s=>({...s,clips:s.clips.map(c=>c.id===id?{...c,keyframes:(c.keyframes??[]).filter(k=>k.id!==keyframeId)}:c)})),
    evaluateClip: (id,time) => {const c=get().clips.find(x=>x.id===id), ks=c?.keyframes??[];if(!c)return {};const out:any={};for(const property of [...new Set(ks.map(k=>k.property))]){const points=ks.filter(k=>k.property===property).sort((a,b)=>a.time-b.time);const a=points.filter(k=>k.time<=time).at(-1)??points[0],b=points.find(k=>k.time>=time)??a;if(a&&b){const ratio=a===b?0:(time-a.time)/(b.time-a.time);out[property]=a.value+(b.value-a.value)*Math.max(0,Math.min(1,ratio));}}return Object.keys(out).length?out:{};},
    previewTrim: (original,edge,time,sourceLength,base,lengthOf) => set(s => {
      if (base && s.trimMode === 'ripple' && carriesAll(s, original.trackId)) return { clips: rippleTrimAll(base, original, edge, time, sourceLength, lockedTracks(s)) };
      if (base && s.trimMode === 'ripple') return { clips: rippleTrim(base, original, edge, time, sourceLength) };
      if (base && s.trimMode === 'roll') return { clips: rollTrim(base, original, edge, time, lengthOf ?? (() => sourceLength)) };
      return { clips: s.clips.map(c=>c.id===original.id?trimmed(original,edge,time,{sourceLength,...neighbours(s.clips,original)}):c) };
    }),
    commitTrim: (original,before) => set(s => {
      if (s.clips.length===before.clips.length&&s.clips.every((c,i)=>c===before.clips[i]||(c.startTime===before.clips[i].startTime&&c.duration===before.clips[i].duration&&c.inPoint===before.clips[i].inPoint))) return {};
      const done = { past:[...s.past,snapshot(before)].slice(-50), future:[] };
      const trimmedTo = s.clips.find(c=>c.id===original.id);
      if (s.trimMode !== 'ripple' || !trimmedTo || !carriesAll(s, original.trackId)) return done;
      // markers follow once, when the drag ends
      const by = trimmedTo.duration - original.duration, end = original.startTime + original.duration;
      const moved = Math.abs(original.inPoint - trimmedTo.inPoint) > .001;
      const markers = by < 0
        ? removeMarkerRange(before.markers??[], moved ? original.startTime : end + by, moved ? original.startTime - by : end)
        : (before.markers??[]).map(m => m.time >= end - .001 ? { ...m, time: m.time + by } : m);
      return { ...done, markers };
    }),
    removeTransition: transition => commit(s=>({...s,clips:s.clips.map(c=>({...c,transitions:c.transitions?.filter(t=>!(t.clipAId===transition.clipAId&&t.clipBId===transition.clipBId))}))})),
    splitClipAtPlayhead: () => { const {playheadTime}=get(); const clip=get().clips.find(c=>c.id===get().selectedClipId); if(!clip || clip.compound || locked(clip.id) || playheadTime<=clip.startTime || playheadTime>=clip.startTime+clip.duration)return;
      commit(s=>({...s,clips:splitAt(s.clips,clip.id,playheadTime).clips})); },
    addCaptions: (captions,from,to) => {
      if (!captions.length) return;
      // Keep generated/imported subtitles on their own editable text lane. The
      // old hard-coded `text-1` id could point at a deleted/moved track and
      // made captions appear as ordinary text clips or disappear from the UI.
      const textTrackId = get().ensureTrack('text', 'Captions');
      const normalized = captions.map(c => ({ ...c, trackId: textTrackId }));
      commit(s=>({...s,clips:[...s.clips.filter(c=>!(c.captionLanguage&&c.type==='text'&&c.startTime>=from-.001&&c.startTime<to)),...normalized]}));
      set({ selectedClipId: normalized[0].id });
    },
    editClips: change => { const next=change(get().clips), now=get().clips; if(next.length===now.length&&next.every((c,i)=>c===now[i]))return; commit(s=>({...s,clips:next})); },
    previewShift: (base,ids,offset) => set({clips:shiftClips(base.clips,ids,offset)}),
    commitPreview: base => set(s => s.clips.length===base.clips.length&&s.clips.every((c,i)=>c===base.clips[i]) ? {} : {past:[...s.past,snapshot(base)].slice(-50),future:[]}),
    previewProperties: (id,patch) => set(s=>({clips:s.clips.map(c=>c.id===id?{...c,...patch}:c)})),
    addClipEffect: (clipId,preset) => { const clip=get().clips.find(c=>c.id===clipId); if(!clip||locked(clipId)||clip.type==='audio'||clip.type==='text')return; commit(s=>({...s,clips:withEffects(s.clips,clipId,effects=>[...effects,...effectsFrom(preset)])})); },
    addEffectClip: (preset,startTime) => { if(get().tracks.find(t=>t.type==='effect')?.locked)return; const id=crypto.randomUUID(), duration=3;
      commit(s=>{const track=s.tracks.find(t=>t.type==='effect')??{id:'effect-1',type:'effect' as const,name:'Effect'};
        const start=freeStart(s.clips,track.id,Math.max(0,startTime),duration);
        return {tracks:s.tracks.includes(track)?s.tracks:[...s.tracks,track],clips:[...s.clips,{id,trackId:track.id,type:'effect',src:'',name:preset.name,startTime:start,duration,inPoint:0,outPoint:duration,transform:{x:0,y:0,scale:1,rotation:0,opacity:1},effects:effectsFrom(preset),color:'#6B3FA0'}]};});
      set({selectedClipId:id}); },
    setAutoDucking: (patch, commitHistory=true) => { const next={...get().autoDucking,...patch}; if(!commitHistory)return set({autoDucking:next}); set(s=>({...s,autoDucking:next,past:[...s.past,snapshot(s)].slice(-50),future:[]})); },
    setClipAudioRole: (clipId,role) => commit(s=>({...s,clips:s.clips.map(c=>c.id===clipId?({...c,audioRole:role} as any):c)})),
    customEffectPresets: [], customCaptionPresets: [], hydrateCustomCaptionPresets: presets => set({ customCaptionPresets: Array.isArray(presets) ? presets : [] }),
    saveCustomCaptionPreset: (name, sourceClipId) => { const c=get().clips.find(x=>x.id===sourceClipId); if(!c||c.type!=='text'||!name.trim())return; const now=new Date().toISOString(); const s:any=c.textStyle??{}; set(x=>({customCaptionPresets:[...x.customCaptionPresets,{id:crypto.randomUUID(),name:name.trim(),createdAt:now,updatedAt:now,badgeHex:s.color??'#00C4CC',yOffsetPx:c.transform.y,style:{fontFamily:s.fontFamily??'Kantumruy Pro',fontSize:s.fontSize??42,color:s.color??'#F4F4F6',strokeColor:s.strokeColor??'#0F0F12',strokeWidth:s.stroke??2,inAnim:'fade',outAnim:'fade',loopAnim:'none',animDurationSec:.2,karaokeHighlight:!!s.karaokeHighlight},karaokeHighlightColor:s.secondaryColor}] } as any)); },
    renameCustomCaptionPreset: (id,name) => { if(name.trim())set(s=>({customCaptionPresets:s.customCaptionPresets.map(p=>p.id===id?{...p,name:name.trim(),updatedAt:new Date().toISOString()}:p)})); },
    deleteCustomCaptionPreset: id => set(s=>({customCaptionPresets:s.customCaptionPresets.filter(p=>p.id!==id)})),
    applyCustomCaptionPreset: (id,target) => { const p=get().customCaptionPresets.find(x=>x.id===id); if(!p)return; get().editClips(list=>list.map(c=>(c.type==='text'&&(target==='all-subtitles'||c.id===get().selectedClipId)?({...c,textStyle:{...c.textStyle,...p.style,stroke:p.style.strokeWidth??c.textStyle?.stroke},transform:{...c.transform,y:p.yOffsetPx??c.transform.y}} as any):c))); },
    saveEffectPreset: (clipId,name) => { const clip=get().clips.find(c=>c.id===clipId); const effects=clip?effectsOf(clip):[]; if(!name.trim()||!effects.length)return; set(s=>({customEffectPresets:[...s.customEffectPresets,toPreset(name,effects)]})); },
    renameEffectPreset: (presetId,name) => { if(name.trim())set(s=>({customEffectPresets:s.customEffectPresets.map(p=>p.id===presetId?{...p,name:name.trim()}:p)})); },
    deleteEffectPreset: presetId => set(s=>({customEffectPresets:s.customEffectPresets.filter(p=>p.id!==presetId)})),
    previewClipEffect: (clipId,effectId,patch) => locked(clipId) ? undefined : set(s=>({clips:withEffects(s.clips,clipId,patchOne(effectId,patch))})),
    updateClipEffect: (clipId,effectId,patch) => { if(locked(clipId))return; const effect=effectsOf(get().clips.find(c=>c.id===clipId)!).find(e=>e.id===effectId); if(!effect||Object.entries(patch).every(([k,v])=>effect[k as keyof VideoEffectConfig]===v))return; commit(s=>({...s,clips:withEffects(s.clips,clipId,patchOne(effectId,patch))})); },
    toggleClipEffect: (clipId,effectId) => { if (locked(clipId) || !effectsOf(get().clips.find(c=>c.id===clipId)!).some(e=>e.id===effectId)) return; commit(s=>({...s,clips:withEffects(s.clips,clipId,effects=>effects.map(e=>e.id===effectId?{...e,enabled:!e.enabled}:e))})); },
    removeClipEffect: (clipId,effectId) => { if (locked(clipId) || !effectsOf(get().clips.find(c=>c.id===clipId)!).some(e=>e.id===effectId)) return; commit(s=>({...s,clips:withEffects(s.clips,clipId,effects=>effects.filter(e=>e.id!==effectId)).filter(c=>c.id!==clipId||c.type!=='effect'||Boolean(c.lut)||(c.effects?.length ?? 0)>0)})); },
    keepRanges: (id,ranges) => commit(s=>{const clip=s.clips.find(c=>c.id===id);if(!clip||!ranges.length)return s;const speed=speedOf(clip);
      if(carriesAll(get(),clip.trackId)){
        // cut the quiet parts out of every track, last first so earlier times still hold
        const cuts:[number,number][]=[];let heard=0;
        for(const [a,b] of [...ranges,[clip.duration*speed,clip.duration*speed]]){if(a>heard)cuts.push([clip.startTime+heard/speed,clip.startTime+a/speed]);heard=b;}
        return cuts.reduceRight((next,[from,to])=>({...next,clips:removeRange(next.clips,from,to,lockedTracks(next)),markers:removeMarkerRange(next.markers??[],from,to)}),s);
      }let at=clip.startTime;
      const pieces=ranges.map(([a,b],i)=>{const duration=(b-a)/speed,inPoint=clip.inPoint+a;const piece={...clip,id:i?crypto.randomUUID():clip.id,startTime:at,duration,inPoint,outPoint:inPoint+(b-a),transitions:undefined,transform:{...clip.transform,keyframes:undefined}};at+=duration;return piece});
      const removed=clip.duration-(at-clip.startTime);
      return {...s,clips:s.clips.flatMap(c=>c.id===id?pieces:[c.trackId===clip.trackId&&c.startTime>=clip.startTime+clip.duration-.001?{...c,startTime:c.startTime-removed}:c])};}),
    replaceSource: (id,src) => commit(s=>({...s,clips:s.clips.map(c=>c.id===id?{...c,src,proxySrc:undefined}:c)})),
    zoomMotion: (id,direction) => commit(s=>({...s,clips:s.clips.map(c=>{if(c.id!==id)return c;const small=c.transform.scale,[from,to]=direction==='in'?[small,small*1.25]:[small*1.25,small];
      return {...c,transform:{...c.transform,keyframes:[...(c.transform.keyframes??[]).filter(k=>k.property!=='scale'),{id:crypto.randomUUID(),property:'scale' as const,time:0,value:from},{id:crypto.randomUUID(),property:'scale' as const,time:c.duration,value:to}]}};})})),
    clipboard: null,
    copySelected: () => set(s => ({clipboard: s.clips.find(c=>c.id===s.selectedClipId) ?? s.clipboard})),
    paste: () => { const {clipboard,playheadTime,clips}=get(); if(!clipboard||get().tracks.find(t=>t.id===clipboard.trackId)?.locked)return; get().addClip({...clipboard,id:undefined,transitions:undefined,startTime:freeStart(clips,clipboard.trackId,playheadTime,clipboard.duration)}); },
    duplicateSelected: () => { const {clips,selectedClipId}=get(); const c=clips.find(x=>x.id===selectedClipId); if(!c||locked(c.id))return; get().addClip({...c,id:undefined,transitions:undefined,startTime:freeStart(clips,c.trackId,c.startTime+c.duration,c.duration)}); },
    freezeFrame: (seconds=2) => { const {playheadTime:at,selectedClipId}=get(); const clip=get().clips.find(c=>c.id===selectedClipId);
      if(!clip||(clip.type!=='video'&&clip.type!=='overlay')||clip.freeze||at<=clip.startTime+.05||at>=clip.startTime+clip.duration-.05)return;
      const left=trimmed(clip,'end',at,{sourceLength:Number.MAX_SAFE_INTEGER}), rest={...trimmed(clip,'start',at,{sourceLength:Number.MAX_SAFE_INTEGER}),id:crypto.randomUUID()};
      const inPoint=clip.reversed?rest.inPoint+rest.duration*speedOf(rest):rest.inPoint;
      const frozen={...clip,id:crypto.randomUUID(),freeze:true,reversed:false,startTime:at,duration:seconds,inPoint,outPoint:inPoint,transitions:undefined,transform:frozenTransform(clip,at-clip.startTime),name:`${clip.name} (freeze)`};
      commit(s=>({...s,clips:s.clips.flatMap(c=>c.id===clip.id?[{...left,transitions:undefined},frozen,{...rest,startTime:at+seconds,transitions:undefined}]:[c.trackId===clip.trackId&&c.startTime>=clip.startTime+clip.duration-.001?{...c,startTime:c.startTime+seconds}:c])}));
      set({selectedClipId:frozen.id}); },
    setTransformValue: (id,prop,value) => commit(s=>({...s,clips:s.clips.map(c=>{ if(c.id!==id)return c; const all=c.transform.keyframes??[]; const time=get().currentTime-c.startTime;
      if(!all.some(k=>k.property===prop))return {...c,transform:{...c.transform,[prop]:value}};
      if(time<0||time>c.duration)return c;
      const others=all.filter(k=>!(k.property===prop&&Math.abs(k.time-time)<.04));
      return {...c,transform:{...c.transform,keyframes:[...others,{id:crypto.randomUUID(),property:prop,time,value}]}}; })})),
    deleteSelected: () => { const id=get().selectedClipId; if(locked(id))return; if(id){const inside=outerCompound(get().clips.find(c=>c.id===id)??({} as TimelineClipState))?.id;commit(s=>({...s,clips:s.clips.filter(c=>inside?outerCompound(c)?.id!==inside:c.id!==id)}));} set({selectedClipId:null,selection:[]}); },
    rippleDeleteSelected: () => { const id=get().selectedClipId, clip=get().clips.find(c=>c.id===id); if(!clip||locked(id))return; if(clip.compound)return get().deleteSelected(); if(carriesAll(get(),clip.trackId))get().rippleCut(clip.startTime,clip.startTime+clip.duration); else commit(s=>({...s,clips:s.clips.filter(c=>c.id!==id).map(c=>c.trackId===clip.trackId&&c.startTime>=clip.startTime+clip.duration-.001?{...c,startTime:c.startTime-clip.duration}:c)})); set({selectedClipId:null}); },
    closeTrackGaps: trackId => { if(get().tracks.find(t=>t.id===trackId)?.locked)return; if(carriesAll(get(),trackId))return commit(s=>({...s,clips:closeGapsAll(s.clips,trackId,lockedTracks(s))})); commit(s=>{let cursor=0;const ids=s.clips.filter(c=>c.trackId===trackId).sort((a,b)=>a.startTime-b.startTime).map(c=>{const next={...c,startTime:Math.max(cursor,c.startTime)};cursor=next.startTime+next.duration;return next;});return {...s,clips:s.clips.map(c=>c.trackId===trackId?ids.find(x=>x.id===c.id)!:c)};}); },
    undo: () => set(s => { const previous=s.past.at(-1); return previous?{...previous,past:s.past.slice(0,-1),future:[snapshot(s),...s.future]}:s; }),
    redo: () => set(s => { const next=s.future[0]; return next?{...next,past:[...s.past,snapshot(s)],future:s.future.slice(1)}:s; }),
    canUndo: () => get().past.length>0, canRedo: () => get().future.length>0,
  };
});
