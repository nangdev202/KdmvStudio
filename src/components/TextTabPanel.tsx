import { Button } from './ui/Button';
import { useTimelineStore } from '../store/useTimelineStore';
import { textClip, textPresets, type TextPresetName } from '../utils/textPresets';

export function TextTabPanel() {
  const addClip = useTimelineStore(s => s.addClip);
  const time = useTimelineStore(s => s.playheadTime);
  return <div className="text-tab">{(Object.keys(textPresets) as TextPresetName[]).map(name =>
    <Button key={name} onClick={() => addClip(textClip(name, time))}>Add {name.toLowerCase()}</Button>)}
    <small className="muted">Text is added at the playhead. Select it to edit the words.</small></div>;
}
