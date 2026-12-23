/** Trim mode, markers and compound clips: the timeline's toolbar buttons, marker flags and compound blocks. */
import { useState } from 'react';
import { useTimelineStore } from '../../store/useTimelineStore';
import { useEditorStore } from '../../store/editorStore';
import { membersOf, outerCompound } from '../../utils/compound';
import type { TrimMode } from '../../utils/trimModes';
import type { TimelineClipState, TimelineMarker } from '../../types/editor';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { useT } from '../../i18n';

const COLORS = ['#00C4CC', '#FFD84D', '#FF6B6B', '#7CF2C2', '#B86BFF'];

export function TimelineExtraTools() {
  const tr = useT();
  const trimMode = useTimelineStore((s) => s.trimMode);
  const setTrimMode = useTimelineStore((s) => s.setTrimMode);
  const selection = useTimelineStore((s) => s.selection);
  const sequences = useTimelineStore((s) => s.sequences);
  const { addMarker, collapseSelection, insertSequence } = useTimelineStore.getState();
  return (
    <>
      <select className="design-select" aria-label="Trim mode" title="Trim mode" value={trimMode} onChange={(e) => setTrimMode(e.target.value as TrimMode)}>
        <option value="normal">Trim</option>
        <option value="ripple">Ripple trim</option>
        <option value="roll">Roll trim</option>
      </select>
      <button className="tool-btn" title="Add a marker at the playhead (Shift+M)" onClick={() => addMarker()}>
        {tr('Marker')}
      </button>
      <button className="tool-btn" disabled={selection.length < 2} title="Ctrl+click clips, then collapse them into one" onClick={() => collapseSelection()}>
        {tr('Collapse')}
      </button>
      {sequences.length > 0 && (
        <select className="design-select" aria-label="Insert a saved sequence" value="" onChange={(e) => insertSequence(e.target.value)}>
          <option value="">Insert sequence…</option>
          {sequences.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      )}
    </>
  );
}

export function TimelineMarkerFlags({ px }: { px: (seconds: number) => number }) {
  const markers = useTimelineStore((s) => s.markers);
  const [editing, setEditing] = useState<TimelineMarker | null>(null);
  const { setCurrentTime, updateMarker, removeMarker } = useTimelineStore.getState();
  return (
    <>
      {markers.map((m) => (
        <button
          type="button"
          key={m.id}
          title={`${m.note || 'Marker'} — click to go there, double-click to edit`}
          aria-label={`Marker ${m.note || m.time.toFixed(2)}`}
          style={{ position: 'absolute', top: 0, left: px(m.time) - 5, width: 10, height: 14, padding: 0, border: 0, background: m.color, clipPath: 'polygon(0 0,100% 0,100% 60%,50% 100%,0 60%)', cursor: 'pointer', zIndex: 4 }}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => setCurrentTime(m.time)}
          onDoubleClick={() => setEditing(m)}
        />
      ))}
      {editing && (
        <Modal title="Marker" onClose={() => setEditing(null)}>
          <div className="studio-stack" onPointerDown={(e) => e.stopPropagation()}>
            <label className="studio-field">
              <span>Note</span>
              <textarea className="studio-textarea" rows={3} value={editing.note} onChange={(e) => setEditing({ ...editing, note: e.target.value })} />
            </label>
            <div className="modal-actions" role="group" aria-label="Color">
              {COLORS.map((color) => (
                <button type="button" key={color} aria-label={color} aria-pressed={editing.color === color} onClick={() => setEditing({ ...editing, color })}
                  style={{ width: 22, height: 22, borderRadius: 4, background: color, border: editing.color === color ? '2px solid #fff' : '2px solid transparent' }} />
              ))}
            </div>
            <div className="studio-primary-bar">
              <Button onClick={() => { removeMarker(editing.id); setEditing(null); }}>Delete</Button>
              <Button variant="primary" onClick={() => { updateMarker(editing.id, { note: editing.note, color: editing.color }); setEditing(null); }}>
                Save
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

/** One block per track for each outermost compound, in place of its member clips. */
export function CompoundBlocks({ clips }: { clips: TimelineClipState[] }) {
  const zoom = useTimelineStore((s) => s.zoom);
  const selected = useTimelineStore((s) => s.selectedClipId);
  const ids = [...new Set(clips.map((c) => outerCompound(c)?.id).filter((id): id is string => Boolean(id)))];
  return (
    <>
      {ids.map((id) => {
        const here = membersOf(clips, id);
        const start = Math.min(...here.map((c) => c.startTime));
        const end = Math.max(...here.map((c) => c.startTime + c.duration));
        const name = outerCompound(here[0])!.name;
        const store = useTimelineStore.getState;
        return (
          <div
            key={id}
            className={`clip ${here.some((c) => c.id === selected) ? 'selected' : ''}`}
            style={{ left: start * zoom, width: (end - start) * zoom, background: '#4B3F72' }}
            draggable
            onClick={(e) => {
              if (e.ctrlKey || e.metaKey) return store().toggleInSelection(here[0].id);
              store().selectClip(here[0].id);
              useEditorStore.getState().selectClip(here[0].id);
            }}
            onDragStart={(e) => e.currentTarget.setAttribute('data-grab', String(e.clientX - e.currentTarget.getBoundingClientRect().left))}
            onDragEnd={(e) => {
              const box = e.currentTarget.parentElement?.getBoundingClientRect();
              const grab = Number(e.currentTarget.getAttribute('data-grab') ?? 0);
              if (box && e.clientX) store().moveCompoundTo(id, start, Math.max(0, (e.clientX - grab - box.left) / zoom));
            }}
          >
            <b>▣ {name}</b>
            <small>{here.length} clip{here.length === 1 ? '' : 's'}</small>
            <span style={{ position: 'absolute', right: 2, bottom: 1, display: 'flex', gap: 2 }}>
              <button type="button" className="tool-btn" style={{ padding: '0 3px', fontSize: 9, lineHeight: '12px' }} title="Show the clips inside again" onClick={(e) => { e.stopPropagation(); store().expandCompound(id); }}>
                Expand
              </button>
              <button type="button" className="tool-btn" style={{ padding: '0 3px', fontSize: 9, lineHeight: '12px' }} title="Keep a copy to insert again" onClick={(e) => { e.stopPropagation(); store().saveSequence(id); }}>
                Save
              </button>
            </span>
          </div>
        );
      })}
    </>
  );
}
