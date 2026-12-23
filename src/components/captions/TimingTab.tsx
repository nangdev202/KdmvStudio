import { tr, trMessage, plural } from '../../i18n';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PanelSection } from '../ui/PanelSection';
import { SliderInput } from '../ui/SliderInput';
import { Button } from '../ui/Button';
import { useTimelineStore } from '../../store/useTimelineStore';
import { cutRanges, findPauses, PAUSE_SEC } from '../../utils/captionEdit';
import { formatTime } from '../../utils/formatTime';
import type { TimelineClipState } from '../../types/editor';

const KEEP_SEC = 0.2;
interface Props { captions: TimelineClipState[]; targets: ReadonlySet<string>; scope: string; onStatus: (text: string) => void; children: ReactNode; }

export function TimingTab({ captions, targets, scope, onStatus, children }: Props) {
  const [offset, setOffset] = useState(0);
  const [scanned, setScanned] = useState(false);
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  // the timeline as it was when the slider started moving
  const before = useRef<{ tracks: ReturnType<typeof useTimelineStore.getState>['tracks']; clips: TimelineClipState[] } | null>(null);
  const pauses = scanned ? findPauses(captions) : [];
  const keyOf = (start: number) => start.toFixed(2);
  const chosen = pauses.filter(p => !kept.has(keyOf(p.start)));

  const scrub = (value: number) => {
    const { tracks, clips, previewShift } = useTimelineStore.getState();
    before.current ??= { tracks, clips };
    setOffset(value);
    previewShift(before.current, targets, value);
  };
  const commit = () => {
    if (!before.current) return;
    useTimelineStore.getState().commitPreview(before.current);
    before.current = null;
    if (offset) onStatus(`Moved ${scope} ${offset > 0 ? 'later' : 'earlier'} by up to ${Math.abs(offset).toFixed(1)}s. Undo brings them back.`);
    setOffset(0);
  };
  // closing the dialog or changing tab in mid-drag still records the move
  useEffect(() => () => { if (before.current) useTimelineStore.getState().commitPreview(before.current); }, []);

  const cut = (keep: number) => {
    const { clips, tracks, editClips } = useTimelineStore.getState();
    const ranges = chosen.map(p => ({ start: p.start + keep / 2, end: p.end - keep / 2 }));
    const first = Math.min(...ranges.map(r => r.start));
    const locked = tracks.find(t => t.locked && clips.some(c => c.trackId === t.id && c.startTime + c.duration > first));
    if (locked) return onStatus(`Unlock the ${locked.name} track first, so everything stays in step.`);
    editClips(list => cutRanges(list, ranges));
    setKept(new Set());
    onStatus(`Cut ${ranges.reduce((n, r) => n + r.end - r.start, 0).toFixed(1)}s from the timeline. Undo brings it back.`);
  };

  return <>
    <PanelSection title={tr("Time offset")}>
      <SliderInput label={tr("Time offset")} value={offset} min={-5} max={5} step={0.1} suffix="s" onChange={scrub} onCommit={commit} />
      <p className="muted">{tr("Shifts")}{' '}{trMessage(scope)}{' '}{tr("when you let go of the slider.")}</p>
    </PanelSection>
    {children}
    <PanelSection title={tr("Pauses")}>
      <Button disabled={captions.length < 2} onClick={() => { setScanned(true); setKept(new Set()); onStatus(''); }}>{tr("Detect Pauses / Filler Words")}</Button>
      {scanned && !pauses.length && <p className="muted">{tr("No gaps longer than")}{' '}{PAUSE_SEC}{tr("s between captions. Filler words are listed in the Edit tab.")}</p>}
      {pauses.length > 0 && <>
        <p className="muted">{tr("A gap between captions can still hold music or unrecognised speech. Cutting removes that time from video and audio too. Filler words are listed in the Edit tab.")}</p>
        {pauses.map(p => <label className="speaker-row" key={keyOf(p.start)}>
          <span className="timecode">{formatTime(p.start)} · {(p.end - p.start).toFixed(1)}s</span>
          <input type="checkbox" checked={!kept.has(keyOf(p.start))} onChange={e => {
            const next = new Set(kept);
            if (e.target.checked) next.delete(keyOf(p.start)); else next.add(keyOf(p.start));
            setKept(next);
          }} />
        </label>)}
        <div className="modal-actions">
          <Button disabled={!chosen.length} onClick={() => cut(KEEP_SEC)}>{tr("Trim to")}{' '}{KEEP_SEC}s</Button>
          <Button disabled={!chosen.length} onClick={() => cut(0)}>{tr("Delete")}{' '}{chosen.length}{' '}{tr("pause")}{plural(chosen.length)}</Button>
        </div>
      </>}
    </PanelSection>
  </>;
}
