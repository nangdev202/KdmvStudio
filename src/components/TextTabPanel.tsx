import { Button } from './ui/Button';
import { useTimelineStore } from '../store/useTimelineStore';
import { textClip, textPresets, type TextPresetName } from '../utils/textPresets';

export function TextTabPanel() {
  const addClip = useTimelineStore(s => s.addClip);
  const time = useTimelineStore(s => s.playheadTime);
  return <div className="text-tab">
    <div className="caption-preset-grid">{(Object.keys(textPresets) as TextPresetName[]).map(name => {
      const { text, style } = textPresets[name];
      return <Button key={name} className="caption-preset-card" title={`Add ${name.toLowerCase()}`} onClick={() => addClip(textClip(name, time))}>
        <span className={style.backgroundPill ? 'text-sample boxed' : 'text-sample'} style={{ color: style.color, fontFamily: style.fontFamily }}>{text}</span>{name}
      </Button>;
    })}</div>
    <small className="muted">Text is added at the playhead. Select it to edit the words.</small>
  </div>;
}
