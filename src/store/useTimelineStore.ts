import { create } from 'zustand';
import type { TransformKeyframeProperty, TransformKeyframe } from '../types/timeline';
import type { SpeedCurveConfig, AutoDuckingSettings } from '../types/timeline';
import type { TransitionMeta } from '../types/editor';
import type { TimelineClipState, TrackKind, ClipKeyframe, KeyframeProperty } from '../types/editor';

export interface TimelineTrack { id: string; type: TrackKind; name: string; muted?: boolean; hidden?: boolean; locked?: boolean; }
import { evaluateKeyframes } from '../types/timeline';
import { effectsOf, newEffect } from '../utils/effects';
import { toPreset } from '../utils/effectPresets';
import type { CustomEffectPreset, CustomCaptionPreset } from '../types/projectFile';
import type { VideoEffectConfig, EffectPreset } from '../types/editor';
import { neighbours, speedOf, trimClip as trimmed, type Edge } from '../utils/trim';
import { shiftClip, shiftClips } from '../utils/captionEdit';

interface Snapshot { tracks: TimelineTrack[]; clips: TimelineClipState[]; }
interface TimelineStore extends Snapshot {
  linkClips:boolean; toggleLinkClips:()=>void; unlinkClipGroup:(id:string)=>void;
  autoDucking:AutoDuckingSettings; setAutoDucking:(patch:Partial<AutoDuckingSettings>,commitHistory?:boolean)=>void; setClipAudioRole:(clipId:string,role:'dialogue'|'music'|'sfx')=>void;
  selectedClipId: string | null; currentTime: number; playheadTime: number; zoom: number; beatMarkers: number[]; snapEnabled: boolean; snapGuide: number|null; past: Snapshot[]; future: Snapshot[];
  selectClip: (id: string | null) => void; setCurrentTime:(timeSec:number)=>void; setPlayhead: (time: number) => void; setZoom: (zoom: number) => void;
  addTransition:(transition:TransitionMeta)=>void; toggleSnap:()=>void; setSnapGuide:(time:number|null)=>void; toggleTrack:(id:string,key:'muted'|'hidden'|'locked')=>void; snapTime:(time:number)=>number;
  addClip: (clip: Omit<TimelineClipState, 'id'> & { id?: string }) => string; insertTtsWithCaptions:(audio:Omit<TimelineClipState,'id'>,text:string,addCaptions:boolean)=>void; moveClip: (id: string, startTime: number) => void;
  toggleKeyframeAtPlayhead:(id:string,prop:TransformKeyframeProperty,value:number)=>void; stepToKeyframe:(id:string,prop:TransformKeyframeProperty,direction:'prev'|'next')=>void;
  updateTransform: (id: string, transform: Partial<TimelineClipState['transform']>) => void;
  updateProperties: (id: string, properties: Partial<Omit<TimelineClipState, 'id'|'trackId'|'type'|'src'|'startTime'|'duration'|'inPoint'|'outPoint'|'transform'|'color'>>) => void;
  updateClipChromaKey:(id:string,patch:Partial<NonNullable<TimelineClipState['chromaKey']>>)=>void; updateClipMask:(id:string,patch:Partial<NonNullable<TimelineClipState['mask']>>)=>void; setClipMaskPreview:(id:string,patch:Partial<NonNullable<TimelineClipState['mask']>>)=>void; commitClipMask:(id:string)=>void; updateChromaKey: (id:string, properties: Partial<NonNullable<TimelineClipState['chromaKey']>>) => void; updateMask: (id:string, properties: Partial<NonNullable<TimelineClipState['mask']>>) => void;
  setProxy:(id:string,proxySrc:string,status?:TimelineClipState['proxyStatus'])=>void; setWaveform: (id:string,waveform:number[])=>void; toggleBeatMarker:(time:number)=>void; detectBeats:()=>void; setSpeedMode:(id:string,mode:SpeedCurveConfig['mode'])=>void; setLinearSpeed:(id:string,speed:number)=>void; toggleReverse:(id:string)=>void; applySpeedPreset:(id:string,preset:SpeedCurveConfig['preset'])=>void; updateSpeedCurvePoints:(id:string,points:SpeedCurveConfig['points'])=>void; setSpeedCurve: (id:string, curve: TimelineClipState['speedCurve']) => void; getPlaybackRate: (time:number) => number;
  addKeyframe: (id: string, property: KeyframeProperty, time: number) => void; removeKeyframe: (id: string, keyframeId: string) => void;
  evaluateClip: (id: string, time: number) => Partial<Record<KeyframeProperty, number>>;
  previewTrim:(original:TimelineClipState,edge:Edge,time:number,sourceLength:number)=>void; commitTrim:(original:TimelineClipState,before:Snapshot)=>void; removeTransition:(transition:TransitionMeta)=>void; splitClipAtPlayhead: () => void;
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
/** The first time at or after `from` where a clip of this length fits on the track. */
function freeStart(clips: TimelineClipState[], trackId: string, from: number, duration: number) {
  let start = from;
  for (const c of clips.filter(x => x.trackId === trackId).sort((a, b) => a.startTime - b.startTime)) {
    if (c.startTime < start + duration - 0.001 && c.startTime + c.duration > start + 0.001) start = c.startTime + c.duration;
  }
  return start;
}
/** The animated position, size and so on at one moment, as fixed values. */
function frozenTransform(clip: TimelineClipState, local: number) {
  const transform = { ...clip.transform, keyframes: undefined };
  for (const property of ['x', 'y', 'scale', 'rotation', 'opacity'] as const) {
    transform[property] = evaluateKeyframes((clip.transform.keyframes ?? []).filter(k => k.property === property), local, clip.transform[property]);
  }
  return transform;
}
const snapshot = (s: Snapshot): Snapshot => ({tracks:s.tracks, clips:s.clips});
export const useTimelineStore = create<TimelineStore>((set, get) => {
  const commit = (change: (s: Snapshot) => Snapshot) => set(s => ({...change(s), past:[...s.past, snapshot(s)].slice(-50), future:[]}));
  // a locked track refuses edits
  const locked = (id?: string | null) => { const clip = get().clips.find(c => c.id === id); return !!clip && !!get().tracks.find(t => t.id === clip.trackId)?.locked; };
  // a built-in preset is one effect; a saved one is a stack of them
  const effectsFrom = (preset: EffectPreset | CustomEffectPreset): VideoEffectConfig[] =>
    'effects' in preset ? preset.effects.map(e => ({ ...e, id: crypto.randomUUID() })) : [newEffect(preset)];
  // writes the effect list, replacing the single `effect` of older projects
  const withEffects = (clips: TimelineClipState[], id: string, change: (effects: VideoEffectConfig[]) => VideoEffectConfig[]) =>
    clips.map(c => (c.id === id ? { ...c, effect: undefined, effects: change(effectsOf(c)) } : c));
  const patchOne = (effectId: string, patch: Partial<VideoEffectConfig>) => (effects: VideoEffectConfig[]) => effects.map(e => (e.id === effectId ? { ...e, ...patch } : e));
  return { linkClips:true, toggleLinkClips:()=>set(s=>({linkClips:!s.linkClips})), unlinkClipGroup:id=>set(s=>({clips:s.clips.map(c=>c.id===id?{...c,groupId:undefined}:c)})), autoDucking:{enabled:false,duckDb:12,attackMs:25,releaseMs:350,targetRole:'music'}, tracks: initialTracks, clips: initialClips, selectedClipId:null, currentTime:0, playheadTime:0, zoom:20, beatMarkers:[], snapEnabled:true, snapGuide:null, past:[], future:[],
    selectClip: selectedClipId => set({selectedClipId}), setCurrentTime: timeSec => set({currentTime:Math.max(0,timeSec),playheadTime:Math.max(0,timeSec)}), setPlayhead: playheadTime => set({playheadTime:Math.max(0,playheadTime),currentTime:Math.max(0,playheadTime)}), setZoom: zoom => set({zoom:Math.max(8,Math.min(80,zoom))}), toggleSnap:()=>set(s=>({snapEnabled:!s.snapEnabled})), setSnapGuide:snapGuide=>set({snapGuide}), toggleTrack:(id,key)=>set(s=>({tracks:s.tracks.map(t=>t.id===id?{...t,[key]:!t[key]}:t)})), snapTime:time=>{const s=get();if(!s.snapEnabled)return time;const points=[0,s.playheadTime,...s.beatMarkers,...s.clips.flatMap(c=>[c.startTime,c.startTime+c.duration])];const near=points.find(p=>Math.abs(p-time)<8/get().zoom);return near??time},
    addTransition: transition => commit(s=>({...s,clips:s.clips.map(c=>c.id===transition.clipAId||c.id===transition.clipBId?{...c,transitions:[...(c.transitions??[]).filter(t=>!(t.clipAId===transition.clipAId&&t.clipBId===transition.clipBId)),transition]}:c)})),
    addClip: data => { const id=data.id ?? crypto.randomUUID(); commit(s => ({...s, clips:[...s.clips,{...data,id}]})); set({selectedClipId:id}); return id; },
    insertTtsWithCaptions: (audio,text,addCaptions) => { const {splitTtsCaptions}=require('../utils/audioGenCaptions'); const aid=crypto.randomUUID(), start=audio.startTime, duration=audio.duration; const track=get().tracks.find(t=>t.type==='text'&&!t.locked)??{id:'text-1',type:'text' as const,name:'Text'}; const parts=addCaptions?splitTtsCaptions(text,duration):[]; commit(s=>({...s,tracks:s.tracks.includes(track)?s.tracks:[...s.tracks,track],clips:[...s.clips,{...audio,id:aid,audioRole:'dialogue'},...parts.map((p:any)=>({id:crypto.randomUUID(),trackId:track.id,type:'text' as const,src:'',name:p.text,startTime:start+p.start,duration:p.duration,inPoint:0,outPoint:p.duration,transform:{x:0,y:-64,scale:1,rotation:0,opacity:1},color:'#B85D19',captionLanguage:audio.captionLanguage??'en',captionWords:p.words,textStyle:{fontFamily:'Kantumruy Pro',fontSize:42,color:'#F4F4F6',stroke:2,dropShadow:true,backgroundPill:false,animationIn:'Fade' as any,animationOut:'Fade' as any,animationLoop:'Fade' as any,animationDuration:.2,karaoke:false,karaokeHighlight:true}}))]})); },
    moveClip: (id,startTime) => { const origin=get().clips.find(c=>c.id===id), delta=origin?Math.max(0,get().snapTime(startTime))-origin.startTime:0; if(!origin||locked(id))return; const group=get().linkClips&&origin.groupId?get().clips.filter(c=>c.groupId===origin.groupId&&!locked(c.id)):get().clips.filter(c=>c.id===id); commit(s=>({...s,clips:s.clips.map(c=>group.some(g=>g.id===c.id)?shiftClip(c,Math.max(0,c.startTime+delta)-c.startTime):c)})); },
    toggleKeyframeAtPlayhead:(id,prop,value)=>commit(s=>({...s,clips:s.clips.map(c=>{if(c.id!==id)return c;const ks=c.transform.keyframes??[],time=get().currentTime-c.startTime,found=ks.find(k=>k.property===prop&&Math.abs(k.time-time)<.04);return {...c,transform:{...c.transform,keyframes:found?ks.filter(k=>k.id!==found.id):[...ks,{id:crypto.randomUUID(),property:prop,time,value}]}}})})), stepToKeyframe:(id,prop,direction)=>{const c=get().clips.find(x=>x.id===id);if(!c)return;const now=get().currentTime-c.startTime,ks=(c.transform.keyframes??[]).filter(k=>k.property===prop).sort((a,b)=>a.time-b.time),target=direction==='prev'?ks.filter(k=>k.time<now).at(-1):ks.find(k=>k.time>now);if(target)get().setCurrentTime(c.startTime+target.time)},
    updateTransform: (id, transform) => commit(s => ({...s, clips:s.clips.map(c=>c.id===id?{...c,transform:{...c.transform,...transform}}:c)})),
    updateProperties: (id, properties) => commit(s => ({...s, clips:s.clips.map(c=>c.id===id?{...c,...properties}:c)})),
    setClipMaskPreview:(id,patch)=>set(s=>({clips:s.clips.map(c=>c.id===id?{...c,mask:{shape:'none',feather:0,invert:false,x:0,y:0,scale:1,rotation:0,...c.mask,...patch}}:c)})), commitClipMask:id=>{const c=get().clips.find(x=>x.id===id);if(c)commit(s=>({...s,clips:s.clips.map(x=>x.id===id?{...x,mask:c.mask}:x)}))}, updateClipChromaKey:(id,patch)=>commit(s=>({...s,clips:s.clips.map(c=>c.id===id?{...c,chromaKey:{enabled:false,color:'#00FF00',similarity:.5,smoothness:.2,spillSuppression:0,...c.chromaKey,...patch}}:c)})), updateClipMask:(id,patch)=>commit(s=>({...s,clips:s.clips.map(c=>c.id===id?{...c,mask:{shape:'none',feather:0,invert:false,x:0,y:0,scale:1,rotation:0,...c.mask,...patch}}:c)})),
    updateChromaKey: (id,properties) => commit(s=>({...s,clips:s.clips.map(c=>c.id===id?{...c,chromaKey:{enabled:true,color:'#00FF00',similarity:.5,smoothness:.2,spillSuppression:0,...c.chromaKey,...properties}}:c)})),
    setProxy:(id,proxySrc,status='ready')=>set(s=>({clips:s.clips.map(c=>c.id===id?{...c,proxySrc,proxyStatus:status}:c)})), setWaveform: (id,waveform) => set(s=>({clips:s.clips.map(c=>c.id===id?{...c,audio:{...(c.audio??{peaks:[]}),peaks:waveform}}:c)})), toggleBeatMarker:time=>set(s=>{const old=s.beatMarkers.find(x=>Math.abs(x-time)<.12);return {beatMarkers:old?s.beatMarkers.filter(x=>x!==old):[...s.beatMarkers,time].sort((a,b)=>a-b)}}), detectBeats: () => set({beatMarkers:Array.from({length:12},(_,i)=>i*2.1+.4)}),
    updateMask: (id,properties) => commit(s=>({...s,clips:s.clips.map(c=>c.id===id?{...c,mask:{shape:'none',feather:0,invert:false,x:0,y:0,scale:1,rotation:0,...c.mask,...properties}}:c)})),
    setSpeedMode:(id,mode)=>commit(s=>({...s,clips:s.clips.map(c=>c.id===id?{...c,speedConfig:{mode,speed:c.speed??1,reversed:c.reversed??false,preset:'Reset',points:c.speedConfig?.points??[{x:0,y:1},{x:1,y:1}]}}:c)})), setLinearSpeed:(id,speed)=>commit(s=>({...s,clips:s.clips.map(c=>c.id===id?{...c,speed:speed,speedConfig:{mode:'custom',speed,reversed:c.reversed??false,preset:'Reset',points:c.speedConfig?.points??[{x:0,y:speed},{x:1,y:speed}]}}:c)})), toggleReverse:id=>commit(s=>({...s,clips:s.clips.map(c=>c.id===id?{...c,reversed:!(c.reversed??false),speedConfig:{...(c.speedConfig??{mode:'custom',speed:c.speed??1,preset:'Reset',points:[{x:0,y:1},{x:1,y:1}]}),reversed:!(c.reversed??false)}}:c)})), applySpeedPreset:(id,preset)=>{const map:any={Montage:[{x:0,y:.8},{x:.4,y:1.3},{x:1,y:.8}],Hero:[{x:0,y:.3},{x:.5,y:1.7},{x:1,y:1.2}],Bullet:[{x:0,y:1.8},{x:.5,y:.2},{x:1,y:.6}],'Jump Cut':[{x:0,y:.4},{x:.5,y:1.8},{x:1,y:.4}],Reset:[{x:0,y:1},{x:1,y:1}]};commit(s=>({...s,clips:s.clips.map(c=>c.id===id?{...c,speedConfig:{mode:'curve',speed:c.speed??1,reversed:c.reversed??false,preset,points:map[preset]}}:c)}))}, updateSpeedCurvePoints:(id,points)=>commit(s=>({...s,clips:s.clips.map(c=>c.id===id?{...c,speedConfig:{...(c.speedConfig??{mode:'curve',speed:1,reversed:false,preset:'Reset'}),mode:'curve',points}}:c)})),
    setSpeedCurve: (id,speedCurve) => commit(s=>({...s,clips:s.clips.map(c=>c.id===id?{...c,speedMode:'curve',speedCurve}:c)})),
    getPlaybackRate: time => {const c=get().clips.find(x=>x.id===get().selectedClipId);if(!c)return 1;if(c.reversed)return -1;if(c.speedMode!=='curve'||!c.speedCurve)return c.speed??1;const p=c.speedCurve.points;const t=Math.max(0,Math.min(1,(time-c.startTime)/c.duration));const u=1-t;return Math.max(.1,Math.min(10,(u*u*u*p[0].y+3*u*u*t*p[1].y+3*u*t*t*p[2].y+t*t*t*p[3].y)*10));},
    addKeyframe: (id, property, time) => commit(s => ({...s,clips:s.clips.map(c=>{if(c.id!==id)return c;const value=property in c.transform?(c.transform as any)[property]:(c as any)[property]??0;const k={id:crypto.randomUUID(),property,time:Math.max(c.startTime,Math.min(c.startTime+c.duration,time)),value};return {...c,keyframes:[...(c.keyframes??[]).filter(x=>!(x.property===property&&x.time===k.time)),k]}})})),
    removeKeyframe: (id,keyframeId) => commit(s=>({...s,clips:s.clips.map(c=>c.id===id?{...c,keyframes:(c.keyframes??[]).filter(k=>k.id!==keyframeId)}:c)})),
    evaluateClip: (id,time) => {const c=get().clips.find(x=>x.id===id), ks=c?.keyframes??[];if(!c)return {};const out:any={};for(const property of [...new Set(ks.map(k=>k.property))]){const points=ks.filter(k=>k.property===property).sort((a,b)=>a.time-b.time);const a=points.filter(k=>k.time<=time).at(-1)??points[0],b=points.find(k=>k.time>=time)??a;if(a&&b){const ratio=a===b?0:(time-a.time)/(b.time-a.time);out[property]=a.value+(b.value-a.value)*Math.max(0,Math.min(1,ratio));}}return Object.keys(out).length?out:{};},
    previewTrim: (original,edge,time,sourceLength) => set(s => ({clips:s.clips.map(c=>c.id===original.id?trimmed(original,edge,time,{sourceLength,...neighbours(s.clips,original)}):c)})),
    commitTrim: (original,before) => set(s => { const now=s.clips.find(c=>c.id===original.id); return now && (now.startTime!==original.startTime||now.duration!==original.duration) ? {past:[...s.past,snapshot(before)].slice(-50),future:[]} : {}; }),
    removeTransition: transition => commit(s=>({...s,clips:s.clips.map(c=>({...c,transitions:c.transitions?.filter(t=>!(t.clipAId===transition.clipAId&&t.clipBId===transition.clipBId))}))})),
    splitClipAtPlayhead: () => { const {playheadTime}=get(); const clip=get().clips.find(c=>c.id===get().selectedClipId); if(!clip || locked(clip.id) || playheadTime<=clip.startTime || playheadTime>=clip.startTime+clip.duration)return;
      const left=trimmed(clip,'end',playheadTime); const right={...trimmed(clip,'start',playheadTime),id:crypto.randomUUID(),name:clip.type==='text'?clip.name:`${clip.name} (split)`};
      // a transition out of the original clip now leaves from the right-hand piece
      const moved=(t:TransitionMeta)=>t.clipAId===clip.id?{...t,clipAId:right.id}:t;
      commit(s=>({...s,clips:s.clips.flatMap(c=>c.id===clip.id?[{...left,transitions:left.transitions?.filter(t=>t.clipBId===clip.id)},{...right,transitions:right.transitions?.filter(t=>t.clipAId===clip.id).map(moved)}]:[{...c,transitions:c.transitions?.map(moved)}])})); },
    // captions made earlier for the same stretch of time are replaced, typed titles are left alone
    addCaptions: (captions,from,to) => commit(s=>({...s,clips:[...s.clips.filter(c=>!(c.captionLanguage&&c.startTime>=from-.001&&c.startTime<to)),...captions]})),
    // one undo step for a change to many clips; a change that alters nothing adds none
    editClips: change => { const next=change(get().clips), now=get().clips; if(next.length===now.length&&next.every((c,i)=>c===now[i]))return; commit(s=>({...s,clips:next})); },
    // shows a time shift while a slider moves, without touching history until commitPreview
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
    // presets are saved with the project but are not timeline edits, so Undo leaves them alone
    saveEffectPreset: (clipId,name) => { const clip=get().clips.find(c=>c.id===clipId); const effects=clip?effectsOf(clip):[]; if(!name.trim()||!effects.length)return; set(s=>({customEffectPresets:[...s.customEffectPresets,toPreset(name,effects)]})); },
    renameEffectPreset: (presetId,name) => { if(name.trim())set(s=>({customEffectPresets:s.customEffectPresets.map(p=>p.id===presetId?{...p,name:name.trim()}:p)})); },
    deleteEffectPreset: presetId => set(s=>({customEffectPresets:s.customEffectPresets.filter(p=>p.id!==presetId)})),
    previewClipEffect: (clipId,effectId,patch) => locked(clipId) ? undefined : set(s=>({clips:withEffects(s.clips,clipId,patchOne(effectId,patch))})),
    updateClipEffect: (clipId,effectId,patch) => { if(locked(clipId))return; const effect=effectsOf(get().clips.find(c=>c.id===clipId)!).find(e=>e.id===effectId); if(!effect||Object.entries(patch).every(([k,v])=>effect[k as keyof VideoEffectConfig]===v))return; commit(s=>({...s,clips:withEffects(s.clips,clipId,patchOne(effectId,patch))})); },
    toggleClipEffect: (clipId,effectId) => { if (locked(clipId) || !effectsOf(get().clips.find(c=>c.id===clipId)!).some(e=>e.id===effectId)) return; commit(s=>({...s,clips:withEffects(s.clips,clipId,effects=>effects.map(e=>e.id===effectId?{...e,enabled:!e.enabled}:e))})); },
    // an effect clip with nothing left in it goes too
    removeClipEffect: (clipId,effectId) => { if (locked(clipId) || !effectsOf(get().clips.find(c=>c.id===clipId)!).some(e=>e.id===effectId)) return; commit(s=>({...s,clips:withEffects(s.clips,clipId,effects=>effects.filter(e=>e.id!==effectId)).filter(c=>c.id!==clipId||c.type!=='effect'||(c.effects?.length ?? 0)>0)})); },
    // `ranges` are seconds of source after the clip's in point
    keepRanges: (id,ranges) => commit(s=>{const clip=s.clips.find(c=>c.id===id);if(!clip||!ranges.length)return s;const speed=speedOf(clip);let at=clip.startTime;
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
      const left=trimmed(clip,'end',at), rest={...trimmed(clip,'start',at),id:crypto.randomUUID()};
      // the frame on screen: the source time where the right-hand piece begins (a reversed clip counts from the other end)
      const inPoint=clip.reversed?rest.inPoint+rest.duration*speedOf(rest):rest.inPoint;
      const frozen={...clip,id:crypto.randomUUID(),freeze:true,reversed:false,startTime:at,duration:seconds,inPoint,outPoint:inPoint,transitions:undefined,transform:frozenTransform(clip,at-clip.startTime),name:`${clip.name} (freeze)`};
      commit(s=>({...s,clips:s.clips.flatMap(c=>c.id===clip.id?[{...left,transitions:undefined},frozen,{...rest,startTime:at+seconds,transitions:undefined}]:[c.trackId===clip.trackId&&c.startTime>=clip.startTime+clip.duration-.001?{...c,startTime:c.startTime+seconds}:c])}));
      set({selectedClipId:frozen.id}); },
    setTransformValue: (id,prop,value) => commit(s=>({...s,clips:s.clips.map(c=>{ if(c.id!==id)return c; const all=c.transform.keyframes??[]; const time=get().currentTime-c.startTime;
      if(!all.some(k=>k.property===prop))return {...c,transform:{...c.transform,[prop]:value}};
      if(time<0||time>c.duration)return c;
      const others=all.filter(k=>!(k.property===prop&&Math.abs(k.time-time)<.04));
      return {...c,transform:{...c.transform,keyframes:[...others,{id:crypto.randomUUID(),property:prop,time,value}]}}; })})),
    deleteSelected: () => { const id=get().selectedClipId; if(locked(id))return; if(id)commit(s=>({...s,clips:s.clips.filter(c=>c.id!==id)})); set({selectedClipId:null}); },
    rippleDeleteSelected: () => { const id=get().selectedClipId, clip=get().clips.find(c=>c.id===id); if(!clip||locked(id))return; commit(s=>({...s,clips:s.clips.filter(c=>c.id!==id).map(c=>c.trackId===clip.trackId&&c.startTime>=clip.startTime+clip.duration-.001?{...c,startTime:c.startTime-clip.duration}:c)})); set({selectedClipId:null}); },
    closeTrackGaps: trackId => { if(get().tracks.find(t=>t.id===trackId)?.locked)return; commit(s=>{let cursor=0;const ids=s.clips.filter(c=>c.trackId===trackId).sort((a,b)=>a.startTime-b.startTime).map(c=>{const next={...c,startTime:Math.max(cursor,c.startTime)};cursor=next.startTime+next.duration;return next;});return {...s,clips:s.clips.map(c=>c.trackId===trackId?ids.find(x=>x.id===c.id)!:c)};}); },
    undo: () => set(s => { const previous=s.past.at(-1); return previous?{...previous,past:s.past.slice(0,-1),future:[snapshot(s),...s.future]}:s; }),
    redo: () => set(s => { const next=s.future[0]; return next?{...next,past:[...s.past,snapshot(s)],future:s.future.slice(1)}:s; }),
    canUndo: () => get().past.length>0, canRedo: () => get().future.length>0,
  };
});
