import { useState } from 'react';
import { PanelSection } from './ui/PanelSection';
import { SliderInput } from './ui/SliderInput';
import { Button } from './ui/Button';
import { useTimelineStore } from '../store/useTimelineStore';
import type { TransitionType } from '../types/editor';

const types: TransitionType[] = ['Fade', 'Dissolve', 'Slide', 'Zoom', 'Wipe Left', 'Wipe Right', 'Flash'];

export function TransitionPanel() {
  const [duration, setDuration] = useState(0.6);
  const [message, setMessage] = useState('');
  const apply = (type: TransitionType) => {
    const { clips, selectedClipId, addTransition } = useTimelineStore.getState();
    const clip = clips.find((c) => c.id === selectedClipId);
    const previous =
      clip &&
      clips.find(
        (c) => c.id !== clip.id && c.trackId === clip.trackId && Math.abs(c.startTime + c.duration - clip.startTime) < 0.1
      );
    if (!clip || !previous || clip.type === 'audio' || clip.type === 'text')
      return setMessage('Select a video or image clip that starts where another one ends.');
    addTransition({ type, durationSec: duration, clipAId: previous.id, clipBId: clip.id });
    setMessage(`${type} added before ${clip.name}.`);
  };
  return (
    <PanelSection title="Transitions">
      <div className="transition-grid">
        {types.map((t) => (
          <Button
            key={t}
            draggable
            onDragStart={(e) => e.dataTransfer.setData('transition', JSON.stringify({ type: t, durationSec: duration }))}
            onClick={() => apply(t)}
          >
            <span className={`transition-thumb transition-${t.replace(/\s+/g, '-')}`} />
            {t}
          </Button>
        ))}
      </div>
      <SliderInput label="Duration" value={duration} min={0.2} max={2} step={0.1} suffix="s" onChange={setDuration} />
      <small className="muted">{message || 'Select the second of two touching clips (or drag onto a cut), then choose a transition.'}</small>
    </PanelSection>
  );
}
