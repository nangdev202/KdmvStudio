import { useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { PresetNameModal } from '../PresetNameModal';
import { Tabs } from '../ui/Tabs';
import { Button } from '../ui/Button';
import { FilterPanel } from '../FilterPanel';
import { useTimelineStore } from '../../store/useTimelineStore';
import { EFFECT_PRESETS, effectsOf } from '../../utils/effects';
import type { EffectCategory, EffectPreset } from '../../types/editor';
import type { CustomEffectPreset } from '../../types/projectFile';

type Category = 'All' | 'Trending' | EffectCategory | 'Custom';
const categories: Category[] = ['All', 'Trending', 'Camera', 'Retro', 'Glow', 'Distortion', 'Custom'];

export function EffectsTab() {
  const [category, setCategory] = useState<Category>('All');
  const selected = useTimelineStore(s => s.clips.find(c => c.id === s.selectedClipId));
  // a selected effect clip takes more effects only while the playhead is on it, else a new one starts there
  const elsewhere = useTimelineStore(s => selected?.type === 'effect' && (s.playheadTime < selected.startTime || s.playheadTime >= selected.startTime + selected.duration));
  const target = selected && selected.type !== 'audio' && selected.type !== 'text' && !elsewhere ? selected : undefined;
  const applied = new Set(target ? effectsOf(target).filter(e => e.enabled).map(e => e.presetId) : []);
  const shown = EFFECT_PRESETS.filter(p => category === 'All' || (category === 'Trending' ? p.trending : p.category === category));

  const lockedTrack = useTimelineStore(s => s.tracks.find(t => (target ? t.id === target.trackId : t.type === 'effect') && t.locked)?.name);
  const custom = useTimelineStore(s => s.customEffectPresets);
  const mine = category === 'All' || category === 'Custom' ? custom : [];
  const [renaming, setRenaming] = useState<CustomEffectPreset>();
  const [deleting, setDeleting] = useState<CustomEffectPreset>();

  const add = (preset: EffectPreset | CustomEffectPreset) => {
    const { addClipEffect, addEffectClip, playheadTime } = useTimelineStore.getState();
    if (target) addClipEffect(target.id, preset);
    else addEffectClip(preset, playheadTime);
  };

  return <div className="effects-tab">
    <Tabs variant="underline" value={category} onChange={setCategory} items={categories.map(id => ({ id, label: id }))} />
    <p className="muted">{lockedTrack ? `Unlock the ${lockedTrack} track to add effects.` : `${target ? `Click to add to “${target.name}”.` : 'Click to add at the playhead on the Effect track.'} Or drag onto the timeline.`}</p>
    <div className="effect-grid">{shown.map(p => <Button key={p.id} className={`effect-card ${applied.has(p.id) ? 'active' : ''}`} draggable
      onDragStart={e => e.dataTransfer.setData('effect', p.id)} onClick={() => add(p)}>
      <span className={`effect-thumb fx-thumb-${p.id}`} />{p.name}
    </Button>)}
    {mine.map(p => <div className="custom-card" key={p.id}>
      <Button className="effect-card" draggable title={p.name} onDragStart={e => e.dataTransfer.setData('effect', p.id)} onClick={() => add(p)}>
        <span className={`effect-thumb fx-thumb-${p.effects[0].presetId}`} /><span className="preset-name">{p.name}</span>
      </Button>
      <div className="custom-actions">
        <Button variant="icon" aria-label={`Rename ${p.name}`} title="Rename" onClick={() => setRenaming(p)}><Pencil size={13} /></Button>
        <Button variant="icon" aria-label={`Delete ${p.name}`} title="Delete" onClick={() => setDeleting(p)}><Trash2 size={13} /></Button>
      </div>
    </div>)}</div>
    {category === 'Custom' && !custom.length && <p className="muted">No saved presets. Add effects to a clip, then choose Save as Preset in the Properties panel.</p>}
    {renaming && <PresetNameModal title="Rename preset" initial={renaming.name} onClose={() => setRenaming(undefined)} onSave={name => useTimelineStore.getState().renameEffectPreset(renaming.id, name)} />}
    {deleting && <Modal title="Delete preset" onClose={() => setDeleting(undefined)}>
      <div className="preset-form">
        <p className="muted">Delete “{deleting.name}”? Undo cannot bring it back. Clips that already use it keep their effects.</p>
        <div className="modal-actions">
          <Button variant="primary" onClick={() => { useTimelineStore.getState().deleteEffectPreset(deleting.id); setDeleting(undefined); }}>Delete</Button>
          <Button onClick={() => setDeleting(undefined)}>Cancel</Button>
        </div>
      </div>
    </Modal>}
    {target && <FilterPanel clipId={target.id} />}
  </div>;
}
