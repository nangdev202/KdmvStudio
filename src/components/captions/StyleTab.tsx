import { tr, trMessage } from '../../i18n';
import { PanelSection } from '../ui/PanelSection';
import { Button } from '../ui/Button';
import { ColorPopover } from '../ui/ColorPopover';
import { useTimelineStore } from '../../store/useTimelineStore';
import { applyPreset, captionPresets } from '../../utils/captionPresets';
import type { TextStyle, TimelineClipState } from '../../types/editor';

interface Props { captions: TimelineClipState[]; targets: ReadonlySet<string>; scope: string; onStatus: (text: string) => void; }

export function StyleTab({ captions, targets, scope, onStatus }: Props) {
  const edit = useTimelineStore(s => s.editClips);
  const first = captions.find(c => targets.has(c.id))?.textStyle;
  const speakers = [...new Set(captions.flatMap(c => c.speakerId ?? []))].sort();
  const colour = (match: (c: TimelineClipState) => boolean, key: 'color' | 'secondaryColor', value: string) =>
    edit(list => list.map(c => (match(c) && c.textStyle && c.textStyle[key] !== value ? { ...c, textStyle: { ...c.textStyle, [key]: value } as TextStyle } : c)));
  const row = (label: string, value: string, onChange: (hex: string) => void) =>
    <div className="speaker-row" key={label}><span>{tr(label)}</span><ColorPopover align="end" value={value} onChange={onChange} /></div>;

  if (!captions.length) return <p className="muted">{tr("No captions yet. Generate them, or import an .srt file.")}</p>;
  return <>
    <PanelSection title={tr("Presets")}>
      <p className="muted">{tr("Applies to")}{' '}{trMessage(scope)}.</p>
      <div className="modal-actions">{captionPresets.map(preset => <Button key={preset.name} onClick={() => {
        edit(list => list.map(c => (targets.has(c.id) ? applyPreset(c, preset) : c)));
        onStatus(`Applied ${preset.name}.`);
      }}>{preset.name}</Button>)}</div>
    </PanelSection>
    <PanelSection title={tr("Colors")}>
      {row(tr('First language'), first?.color ?? '#F4F4F6', hex => colour(c => targets.has(c.id), 'color', hex))}
      {row(tr('Second language'), first?.secondaryColor ?? '#00C4CC', hex => colour(c => targets.has(c.id), 'secondaryColor', hex))}
      {speakers.map(id => row(`Speaker ${id}`, captions.find(c => c.speakerId === id)?.textStyle?.color ?? '#F4F4F6', hex => colour(c => c.speakerId === id, 'color', hex)))}
    </PanelSection>
  </>;
}
