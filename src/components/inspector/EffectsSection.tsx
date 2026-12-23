import { useRef, useState } from 'react';
import { PresetNameModal } from '../PresetNameModal';
import { Trash2 } from 'lucide-react';
import { PanelSection } from '../ui/PanelSection';
import { SliderInput } from '../ui/SliderInput';
import { Button } from '../ui/Button';
import { ColorPopover } from '../ui/ColorPopover';
import { useTimelineStore } from '../../store/useTimelineStore';
import { effectsOf, presetById } from '../../utils/effects';

export function EffectsSection({ clipId }: { clipId: string }) {
  const clip = useTimelineStore(s => s.clips.find(c => c.id === clipId))!;
  const { updateClipEffect, previewClipEffect, previewProperties, commitPreview, removeClipEffect, toggleClipEffect, updateProperties, zoomMotion } = useTimelineStore.getState();
  // the timeline as it was when a slider started moving
  const before = useRef<{ tracks: ReturnType<typeof useTimelineStore.getState>['tracks']; clips: ReturnType<typeof useTimelineStore.getState>['clips'] } | null>(null);
  const scrub = (show: () => void) => {
    const { tracks, clips } = useTimelineStore.getState();
    before.current ??= { tracks, clips };
    show();
  };
  const commit = () => {
    if (before.current) commitPreview(before.current);
    before.current = null;
  };
  const effects = effectsOf(clip);
  const [naming, setNaming] = useState(false);
  const locked = useTimelineStore(s => !!s.tracks.find(t => t.id === clip.trackId)?.locked);

  return <>
    <PanelSection title="Effects">
      {locked && <p className="muted">This track is locked. Unlock it to change its effects.</p>}
      <fieldset className="plain-fieldset" disabled={locked}>
      {!effects.length && <p className="muted">No effects yet. Pick one in the Effects tab on the left.</p>}
      {effects.map(effect => {
        const preset = presetById(effect.presetId);
        const name = preset?.name ?? effect.presetId;
        return <div className={`effect-item ${effect.enabled ? '' : 'off'}`} key={effect.id}>
          <div className="effect-head">
            <label><input type="checkbox" checked={effect.enabled} onChange={() => toggleClipEffect(clipId, effect.id)} />{name}</label>
            <Button variant="icon" aria-label={`Delete ${name}`} title="Delete" onClick={() => removeClipEffect(clipId, effect.id)}><Trash2 size={14} /></Button>
          </div>
          <SliderInput label="Intensity" value={effect.intensity} suffix="%" onCommit={commit} onChange={intensity => scrub(() => previewClipEffect(clipId, effect.id, { intensity }))} />
          <SliderInput label="Speed" value={effect.speed} min={0.25} max={3} step={0.25} suffix="×" onCommit={commit} onChange={speed => scrub(() => previewClipEffect(clipId, effect.id, { speed }))} />
          {preset && !preset.animated && <small className="muted">This effect holds still, so speed changes nothing.</small>}
          {preset?.color && <ColorPopover label="Tint" value={effect.color ?? preset.color} onChange={color => updateClipEffect(clipId, effect.id, { color })} />}
        </div>;
      })}
      </fieldset>
      {effects.length > 0 && <Button onClick={() => setNaming(true)}>Save as Preset</Button>}
    </PanelSection>
    {naming && <PresetNameModal title="Save as preset" onClose={() => setNaming(false)} onSave={name => useTimelineStore.getState().saveEffectPreset(clipId, name)} />}
    {clip.type !== 'effect' && <PanelSection title="Motion & blur">
      <div className="preset-row"><Button onClick={() => zoomMotion(clipId, 'in')}>Slow zoom in</Button><Button onClick={() => zoomMotion(clipId, 'out')}>Slow zoom out</Button></div>
      <SliderInput label="Blur" value={clip.blur ?? 0} max={100} onCommit={commit} onChange={blur => scrub(() => previewProperties(clipId, { blur }))} />
      <Button variant={clip.mirror ? 'primary' : 'secondary'} onClick={() => updateProperties(clipId, { mirror: !clip.mirror })}>Mirror</Button>
    </PanelSection>}
  </>;
}
