import { useState } from 'react';
import { Tabs } from '../ui/Tabs';
import { Button } from '../ui/Button';
import { FilterPanel } from '../FilterPanel';
import { useTimelineStore } from '../../store/useTimelineStore';
import { EFFECT_PRESETS, effectsOf } from '../../utils/effects';
import type { EffectCategory, EffectPreset } from '../../types/editor';

type Category = 'All' | 'Trending' | EffectCategory;
const categories: Category[] = ['All', 'Trending', 'Camera', 'Retro', 'Glow', 'Distortion'];

export function EffectsTab() {
  const [category, setCategory] = useState<Category>('All');
  const selected = useTimelineStore(s => s.clips.find(c => c.id === s.selectedClipId));
  // a selected effect clip takes more effects only while the playhead is on it, else a new one starts there
  const elsewhere = useTimelineStore(s => selected?.type === 'effect' && (s.playheadTime < selected.startTime || s.playheadTime >= selected.startTime + selected.duration));
  const target = selected && selected.type !== 'audio' && selected.type !== 'text' && !elsewhere ? selected : undefined;
  const applied = new Set(target ? effectsOf(target).filter(e => e.enabled).map(e => e.presetId) : []);
  const shown = EFFECT_PRESETS.filter(p => category === 'All' || (category === 'Trending' ? p.trending : p.category === category));

  const lockedTrack = useTimelineStore(s => s.tracks.find(t => (target ? t.id === target.trackId : t.type === 'effect') && t.locked)?.name);
  const add = (preset: EffectPreset) => {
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
    </Button>)}</div>
    {target && <FilterPanel clipId={target.id} />}
  </div>;
}
