import { tr, trMessage, plural } from '../../i18n';
import { useState } from 'react';
import { Button } from '../ui/Button';
import { useTimelineStore } from '../../store/useTimelineStore';
import { removeFillers, replaceText, retext, countFillers } from '../../utils/captionEdit';
import { formatTime } from '../../utils/formatTime';
import type { TimelineClipState } from '../../types/editor';

export const SPEAKER_COLORS = ['#F4F4F6', '#00C4CC', '#B85D19', '#6B3FA0'];

interface Props {
  captions: TimelineClipState[];
  checked: ReadonlySet<string>;
  setChecked: (ids: ReadonlySet<string>) => void;
  targets: ReadonlySet<string>;
  scope: string;
  onStatus: (text: string) => void;
}

export function EditTab({ captions, checked, setChecked, targets, scope, onStatus }: Props) {
  const [find, setFind] = useState('');
  const [replacement, setReplacement] = useState('');
  const edit = useTimelineStore(s => s.editClips);
  const patch = (id: string, change: (c: TimelineClipState) => TimelineClipState) => edit(list => list.map(c => (c.id === id ? change(c) : c)));
  const fillers = captions.filter(c => targets.has(c.id)).reduce((n, c) => n + countFillers(c.name) + countFillers(c.secondaryText ?? ''), 0);

  const replaceAll = () => {
    const { clips, count } = replaceText(useTimelineStore.getState().clips, targets, find, replacement);
    edit(() => clips);
    onStatus(count ? `Replaced ${count} match${count === 1 ? '' : 'es'}. Undo brings them back.` : 'No matches found.');
  };

  // a speaker's captions share one color
  const setSpeaker = (id: string, speakerId: string) => edit(list => {
    const color = list.find(c => c.id !== id && c.speakerId === speakerId)?.textStyle?.color ?? SPEAKER_COLORS[Number(speakerId) - 1];
    return list.map(c => (c.id === id ? { ...c, speakerId: speakerId || undefined, textStyle: c.textStyle && { ...c.textStyle, color: speakerId ? color : SPEAKER_COLORS[0] } } : c));
  });

  if (!captions.length) return <p className="muted">{tr("No captions yet. Generate them, or import an .srt file.")}</p>;
  return <>
    <form className="replace-bar" onSubmit={e => { e.preventDefault(); replaceAll(); }}>
      <input type="text" aria-label={tr("Find")} placeholder={tr("Find")} value={find} onChange={e => setFind(e.target.value)} />
      <input type="text" aria-label={tr("Replace with")} placeholder={tr("Replace with")} value={replacement} onChange={e => setReplacement(e.target.value)} />
      <Button type="submit" disabled={!find}>{tr("Replace all")}</Button>
    </form>
    <p className="muted">{tr("Check captions to limit changes to them. Now changing")}{' '}{trMessage(scope)}.</p>
    {fillers > 0 && <div className="modal-actions">
      <span className="muted">{fillers}{' '}{tr("filler word")}{plural(fillers)}{' '}{tr("(um, uh, អឺ) in the text")}</span>
      <Button onClick={() => { edit(list => removeFillers(list, targets)); onStatus('Removed filler words from the text. The audio is unchanged.'); }}>{tr("Remove from captions")}</Button>
    </div>}
    <div className="caption-list">{captions.map(c => <div className="caption-row" key={c.id}>
      <input type="checkbox" aria-label={`Select caption at ${formatTime(c.startTime)}`} checked={checked.has(c.id)} onChange={e => {
        const next = new Set(checked);
        if (e.target.checked) next.add(c.id); else next.delete(c.id);
        setChecked(next);
      }} />
      <span className="timecode">
        {formatTime(c.startTime)}
        {c.asrConfidence !== undefined && c.asrConfidence < 0.5 && <small className="muted" title={tr("The recogniser was unsure of this line")}>{" "}{Math.round(c.asrConfidence * 100)}{tr("% sure")}</small>}
      </span>
      <div>
        <textarea aria-label={tr("Caption text")} key={`a${c.name}`} rows={Math.max(1, c.name.split('\n').length)} defaultValue={c.name} onBlur={e => { const text = e.target.value.trim(); patch(c.id, x => retext(x, text)); }} />
        <textarea aria-label={tr("Second language")} placeholder={tr("Second language (optional)")} key={`b${c.secondaryText}`} rows={c.secondaryText?.split('\n').length ?? 1} defaultValue={c.secondaryText ?? ''} onBlur={e => { const text = e.target.value.trim() || undefined; if (text !== c.secondaryText) patch(c.id, x => ({ ...x, secondaryText: text })); }} />
      </div>
      <select className="design-select" aria-label={tr("Speaker")} value={c.speakerId ?? ''} onChange={e => setSpeaker(c.id, e.target.value)}>
        <option value="">{tr("No speaker")}</option>
        {SPEAKER_COLORS.map((_, i) => <option key={i} value={String(i + 1)}>{tr("Speaker")}{' '}{i + 1}</option>)}
      </select>
    </div>)}</div>
  </>;
}
