import type { TimelineClipState, VideoEffectConfig } from './editor';
import type { CaptionStylePreset } from './captionPresets';
export interface CustomEffectPreset { id:string; name:string; effects:Omit<VideoEffectConfig,'id'>[]; }
export type CustomCaptionPreset = Omit<CaptionStylePreset,'id'|'name'> & { id:string; name:string; createdAt:string; updatedAt:string; };
export interface ProjectState { tracks:any[]; clips:TimelineClipState[]; title?:string; media?:import('../store/useMediaStore').MediaItem[]; aspectRatio?:import('./editor').AspectRatio; beatMarkers?:number[]; }
export interface MediaManifestEntry { clipId:string; fileName:string; absolutePath:string; relativePath?:string; fileSize?:number; mtimeMs?:number; mediaType:'video'|'audio'|'image'; }
export interface CapProjFile { schemaVersion:1; savedAt:string; appVersion:string; project:ProjectState; mediaManifest:MediaManifestEntry[]; customEffectPresets?:CustomEffectPreset[]; customCaptionPresets?:CustomCaptionPreset[]; }
