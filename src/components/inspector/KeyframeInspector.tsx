import { PanelSection } from '../ui/PanelSection';
import { SliderInput } from '../ui/SliderInput';
import { Button } from '../ui/Button';
import { useTimelineStore } from '../../store/useTimelineStore';
import { evaluateKeyframes, type TransformKeyframeProperty } from '../../types/timeline';

const props: [TransformKeyframeProperty, string, number, number][] = [['x', 'Position X', -1000, 1000], ['y', 'Position Y', -1000, 1000], ['scale', 'Scale', 0.1, 4], ['rotation', 'Rotation', -360, 360], ['opacity', 'Opacity', 0, 1]];

export function KeyframeInspector({ clipId }: { clipId: string }) {
  const clip = useTimelineStore(s => s.clips.find(c => c.id === clipId))!;
  const time = useTimelineStore(s => s.currentTime);
  const { toggleKeyframeAtPlayhead: toggle, setTransformValue: setValue, stepToKeyframe: step } = useTimelineStore.getState();
  const local = time - clip.startTime;
  const inside = local >= 0 && local <= clip.duration;
  return <PanelSection title="Keyframes">
    <small className="muted">{inside ? 'Press ◆ to set a point, move the playhead, then change the value.' : 'Move the playhead onto this clip to add keyframes.'}</small>
    {props.map(([prop, label, min, max]) => {
      const points = (clip.transform.keyframes ?? []).filter(k => k.property === prop);
      const value = Math.round(evaluateKeyframes(points, local, clip.transform[prop]) * 100) / 100;
      const here = points.some(k => Math.abs(k.time - local) < 0.04);
      return <div className="keyframe-control" key={prop}>
        <SliderInput label={label} value={value} min={min} max={max} step={prop === 'opacity' || prop === 'scale' ? 0.01 : 1} onChange={v => setValue(clipId, prop, v)} />
        <Button variant="icon" className={here ? 'keyframe-active' : ''} disabled={!inside} title={here ? 'Remove keyframe' : 'Add keyframe'} onClick={() => toggle(clipId, prop, value)}>◆</Button>
        <Button variant="icon" title="Previous keyframe" onClick={() => step(clipId, prop, 'prev')}>‹</Button>
        <Button variant="icon" title="Next keyframe" onClick={() => step(clipId, prop, 'next')}>›</Button>
      </div>;
    })}
  </PanelSection>;
}
