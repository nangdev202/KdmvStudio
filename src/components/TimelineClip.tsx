import { memo, useRef, useState } from 'react';
import { useTimelineStore } from '../store/useTimelineStore';
import { useEditorStore } from '../store/editorStore';
import { useMediaStore } from '../store/useMediaStore';
import type { TimelineClipState } from '../types/editor';
import { speedOf, type Edge } from '../utils/trim';
import { mediaKind } from '../utils/media';
import { Waveform } from './Waveform';
import { getAudioRoleBadgeMeta } from '../utils/audioRoleBadge';
import { ClipContextMenu } from './timeline/ClipContextMenu';
import { useDubSync } from '../hooks/useDubSync';

function sourceLength(clip: TimelineClipState) {
  if (clip.type === 'text' || clip.type === 'effect' || mediaKind(clip.src) === 'image') return Infinity;
  return useMediaStore.getState().items.find(i => i.path === clip.src)?.duration ?? Math.max(clip.outPoint, clip.inPoint + clip.duration * speedOf(clip));
}

/** Marks a voiceover that no longer matches its subtitle. */
function OutOfSyncBadge({ subtitleId }: { subtitleId: string }) {
  const state = useDubSync().get(subtitleId);
  if (!state) return null;
  const why = state === 'content' ? 'The words or voice changed: regenerate it' : 'The timing changed: re-align or regenerate it';
  return <span className="clip-out-of-sync" role="status" title={why}>out-of-sync</span>;
}

export const TimelineClip = memo(function TimelineClip({ clip, onVoiceoverFromSubtitle }: { clip: TimelineClipState; onVoiceoverFromSubtitle?: () => void }) {
  const zoom = useTimelineStore(s => s.zoom);
  const selected = useTimelineStore(s => s.selectedClipId === clip.id);
  const locked = useTimelineStore(s => !!s.tracks.find(t => t.id === clip.trackId)?.locked);
  const track = useTimelineStore(s => s.tracks.find(t => t.id === clip.trackId));
  const showRole = !!track && (clip.type === 'audio' || (clip.type === 'video' && mediaKind(clip.src) !== 'image'));
  const roleMeta = showRole && track ? getAudioRoleBadgeMeta(track, clip) : null;
  const [trimming, setTrimming] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const grab = useRef(0);
  const inSelection = useTimelineStore(s => s.selection.includes(clip.id));
  const select = () => { useTimelineStore.getState().selectClip(clip.id); useEditorStore.getState().selectClip(clip.id); };

  const startTrim = (e: React.PointerEvent, edge: Edge) => {
    e.preventDefault();
    e.stopPropagation();
    if (locked) return;
    select();
    setTrimming(true);
    const original = clip;
    const length = sourceLength(clip);
    const originX = e.clientX;
    const origin = edge === 'start' ? clip.startTime : clip.startTime + clip.duration;
    const before = useTimelineStore.getState();
    const points = before.snapEnabled ? [before.playheadTime, ...before.beatMarkers, ...before.clips.filter(c => c.id !== clip.id).flatMap(c => [c.startTime, c.startTime + c.duration])] : [];
    points.push(...before.markers.map(m => m.time));
    const move = (ev: PointerEvent) => {
      const time = origin + (ev.clientX - originX) / zoom;
      const near = points.find(p => Math.abs(p - time) < 8 / zoom);
      useTimelineStore.getState().previewTrim(original, edge, near ?? time, length, before.clips, sourceLength);
    };
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      useTimelineStore.getState().commitTrim(original, before);
      setTrimming(false);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };

  return <div data-clip-id={clip.id} className={`clip ${selected || inSelection ? 'selected' : ''} ${trimming ? 'trimming' : ''} ${roleMeta ? 'has-role' : ''}`} draggable={!trimming && !locked}
    style={{ left: clip.startTime * zoom, width: clip.duration * zoom, background: clip.color }} onClick={e => { if (e.ctrlKey || e.metaKey) return useTimelineStore.getState().toggleInSelection(clip.id); select(); }}
    onDragStart={e => { grab.current = e.clientX - e.currentTarget.getBoundingClientRect().left; }}
    onContextMenu={e => { if (!track) return; e.preventDefault(); e.stopPropagation(); select(); setMenu({ x: e.clientX, y: e.clientY }); }}
    onDragEnd={e => {
      const box = e.currentTarget.parentElement?.getBoundingClientRect();
      if (box && e.clientX) useTimelineStore.getState().moveClip(clip.id, Math.max(0, (e.clientX - grab.current - box.left) / zoom));
    }}>
    {roleMeta && <span title={`${roleMeta.label}: ${clip.name}`} style={{ opacity: track?.muted ? .5 : 1, position: 'absolute', top: 3, left: 4, height: 19, padding: '0 5px', display: 'inline-flex', alignItems: 'center', border: `1px solid ${roleMeta.borderHex}`, background: roleMeta.bgHex, color: roleMeta.textHex, borderRadius: 4, fontSize: 10, lineHeight: '18px', whiteSpace: 'nowrap', pointerEvents: 'none', zIndex: 2 }}>{clip.duration * zoom < 76 ? roleMeta.shortLabel : roleMeta.label}</span>}
    {clip.id.startsWith('vo-') && <OutOfSyncBadge subtitleId={clip.id.slice(3)} />}
    {clip.groupId && <span className="clip-link-badge" title="Linked group">⛓</span>}
    <b title={clip.name}>{clip.name}</b>
    <small>{clip.type === 'audio' ? '♪ waveform' : clip.type === 'text' ? 'Aa subtitle' : clip.type === 'effect' ? '✦ effect' : `${clip.duration.toFixed(1)}s`}</small>
    {selected && <div className="clip-keyframes">{(clip.transform.keyframes ?? []).map(k =>
      <i key={k.id} title={`${k.property} ${k.time.toFixed(2)}s`} style={{ left: `${(k.time / clip.duration) * 100}%` }}
        onClick={e => { e.stopPropagation(); useTimelineStore.getState().setCurrentTime(clip.startTime + k.time); }}
        onContextMenu={e => { e.preventDefault(); useTimelineStore.getState().toggleKeyframeAtPlayhead(clip.id, k.property, k.value); }} />)}</div>}
    {(clip.type === 'audio' || clip.type === 'video') && mediaKind(clip.src) !== 'image' && <Waveform clipId={clip.id} src={clip.src} />}
    {clip.transitions?.filter(t => t.clipBId === clip.id).map(t =>
      <button type="button" className="transition-badge" key={t.clipAId} title={`${t.type} transition. Click to remove.`}
        onClick={e => { e.stopPropagation(); useTimelineStore.getState().removeTransition(t); }}>◈</button>)}
    {!locked && <><span className="trim-handle start" title="Trim start" onPointerDown={e => startTrim(e, 'start')} />
      <span className="trim-handle end" title="Trim end" onPointerDown={e => startTrim(e, 'end')} />
      {trimming && <span className="trim-readout">{clip.duration.toFixed(1)}s</span>}</>}
    {menu && track && <ClipContextMenu clip={clip} track={track} x={menu.x} y={menu.y} onClose={() => setMenu(null)} onVoiceoverFromSubtitle={onVoiceoverFromSubtitle} />}
  </div>;
});
