import { useEffect, useState } from 'react';
import { Button } from '../ui/Button';
import { getAudioRoleBadgeMeta, type AudioRole } from '../../utils/audioRoleBadge';
import { useTimelineStore } from '../../store/useTimelineStore';
import type { TimelineClipState } from '../../types/editor';

export function ClipContextMenu({ clip, track, x, y, onClose }: { clip:TimelineClipState; track:any; x:number; y:number; onClose:()=>void }) {
  const [pos] = useState(() => ({ left: Math.min(x, window.innerWidth - 190), top: Math.min(y, window.innerHeight - 150) }));
  const current = getAudioRoleBadgeMeta(track, clip).role;
  useEffect(() => { const close=(e:Event)=>{if(e.type==='keydown'&&(e as KeyboardEvent).key!=='Escape')return;onClose()}; document.addEventListener('mousedown',close);document.addEventListener('keydown',close);window.addEventListener('scroll',close,true);return()=>{document.removeEventListener('mousedown',close);document.removeEventListener('keydown',close);window.removeEventListener('scroll',close,true)}},[onClose]);
  const choose=(role:AudioRole)=>{if(role!==current)useTimelineStore.getState().setClipAudioRole(clip.id,role);onClose()};
  return <div className="clip-context-menu" style={{position:'fixed',left:pos.left,top:pos.top,zIndex:50}} onMouseDown={e=>e.stopPropagation()}><div className="context-menu-title">Audio Role</div>{(['dialogue','music','sfx'] as AudioRole[]).map(role=><Button key={role} variant="ghost" onClick={()=>choose(role)}><span className={`role-dot role-${role}`}/>{role==='dialogue'?'Dialogue':role==='music'?'Music':'SFX'}{role===current&&<span className="role-check">✓</span>}</Button>)}</div>;
}
