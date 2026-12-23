import { useState } from 'react';
import { Modal } from './ui/Modal';
import { Tabs } from './ui/Tabs';
import { PanelSection } from './ui/PanelSection';
import { SliderInput } from './ui/SliderInput';
import { EditTab } from './captions/EditTab';
import { TimingTab } from './captions/TimingTab';
import { StyleTab } from './captions/StyleTab';
import { ImportExport } from './captions/ImportExport';
import { isCaption, splitCaption } from '../utils/captionEdit';
import { applyPreset, captionPresets } from '../utils/captionPresets';
import type { CaptionLayout } from '../types/timeline';
import { Button } from './ui/Button';
import { useTimelineStore } from '../store/useTimelineStore';
import { readAudio, runAi } from '../utils/ai';
import { toLines, type Chunk, type Line } from '../utils/captions';
import type { TimelineClipState } from '../types/editor';
import { speedOf } from '../utils/trim';
import { isLocalPath, mediaKind } from '../utils/media';

export function CaptionsModal({ onClose }: { onClose: () => void }) {
  const all = useTimelineStore(s => s.clips);
  const clips = all.filter(c => c.type !== 'text' && isLocalPath(c.src) && mediaKind(c.src) !== 'image' && !c.freeze && !c.reversed);
  const captions = all.filter(isCaption).sort((a, b) => a.startTime - b.startTime);
  const [tab, setTab] = useState<'generate' | 'edit' | 'timing' | 'style'>(captions.length ? 'edit' : 'generate');
  // checked captions limit find and replace, timing and style; none checked means all
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => {
    const id = useTimelineStore.getState().selectedClipId;
    return new Set(captions.filter(c => c.id === id).map(c => c.id));
  });
  const picked = captions.filter(c => checked.has(c.id));
  const targets = new Set((picked.length ? picked : captions).map(c => c.id));
  const scope = picked.length ? `${picked.length} checked caption${picked.length === 1 ? '' : 's'}` : `all ${captions.length} captions`;
  const [layout, setLayout] = useState<CaptionLayout>({ maxCharsPerLine: 32, maxLines: 2 });
  const [source, setSource] = useState('all');
  const [language, setLanguage] = useState<'en' | 'km'>('en');
  const [model, setModel] = useState<'base' | 'small'>('base');
  const [karaoke, setKaraoke] = useState(true);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const chosen = source === 'all' ? clips : clips.filter(c => c.id === source);

  const generate = async () => {
    const sources = chosen.length ? chosen : clips;
    setBusy(true);
    let added = 0;
    try {
      for (const [number, clip] of sources.entries()) {
        const prefix = sources.length > 1 ? `Clip ${number + 1} of ${sources.length}. ` : '';
        setStatus(`${prefix}Reading the audio…`);
        const speed = speedOf(clip);
        let audio: Float32Array;
        // a clip without sound is skipped when captioning several
        try { audio = await readAudio(clip.src, clip.inPoint, clip.duration * speed); } catch (error) { if (sources.length > 1) continue; throw error; }
        const chunks = await runAi<Chunk[]>({ task: 'transcribe', audio, model, language }, text => setStatus(prefix + text));
        const made = toLines(chunks, clip.duration * speed, language === 'km' ? { maxWords: 1, maxChars: 80 } : { maxChars: layout.maxCharsPerLine * layout.maxLines })
          .flatMap(line => splitCaption(toClip(clip, line, speed), layout));
        if (made.length) useTimelineStore.getState().addCaptions(made, clip.startTime, clip.startTime + clip.duration);
        added += made.length;
      }
      setStatus(added ? `Added ${added} caption${added === 1 ? '' : 's'}. Click one on the timeline to correct it.` : 'No speech was found.');
    } catch (error) {
      setStatus(`Captions failed. ${error instanceof Error ? error.message : error}`);
    } finally {
      setBusy(false);
    }
  };

  const toClip = (clip: TimelineClipState, line: Line, speed: number): TimelineClipState => {
    const duration = Math.max(0.3, (line.end - line.start) / speed);
    const highlight = karaoke && language === 'en';
    const made: TimelineClipState = {
      id: crypto.randomUUID(), trackId: 'text-1', type: 'text', src: '', name: line.text,
      startTime: clip.startTime + line.start / speed, duration, inPoint: 0, outPoint: duration,
      transform: { x: 0, y: 380, scale: 1, rotation: 0, opacity: 1 }, color: '#B85D19', captionLanguage: language,
      captionWords: highlight ? line.words.map(w => ({ word: w.word, start: clip.startTime + w.start / speed, end: clip.startTime + w.end / speed })) : undefined,
    };
    return applyPreset(made, captionPresets[highlight ? 1 : 0]);
  };

  const resplit = () => {
    useTimelineStore.getState().editClips(list => list.flatMap(c => (targets.has(c.id) ? splitCaption(c, layout) : [c])));
    setStatus(`Split ${scope} to ${layout.maxLines} line${layout.maxLines === 1 ? '' : 's'} of ${layout.maxCharsPerLine} characters.`);
  };

  return <Modal title="Captions" onClose={onClose}><div className="captions">
    <Tabs variant="underline" value={tab} onChange={next => { setTab(next); setStatus(''); }} items={[{ id: 'generate', label: 'Generate' }, { id: 'edit', label: `Edit (${captions.length})` }, { id: 'timing', label: 'Timing' }, { id: 'style', label: 'Style' }]} />
    {tab === 'generate' && <>
      {clips.length === 0 ? <p className="muted">Add a video or audio clip with speech to the timeline first.</p> : <>
        <label className="modal-field">Clip<select className="design-select" value={source} onChange={e => setSource(e.target.value)}><option value="all">All clips on the timeline</option>{clips.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className="modal-field">Spoken language<select className="design-select" value={language} onChange={e => setLanguage(e.target.value as 'en' | 'km')}><option value="en">English</option><option value="km">Khmer</option></select></label>
        <label className="modal-field">Accuracy<select className="design-select" value={model} onChange={e => setModel(e.target.value as 'base' | 'small')}><option value="base">Faster (about 210 MB download)</option><option value="small">Better (about 590 MB download)</option></select></label>
        {language === 'en' && <label className="check"><input type="checkbox" checked={karaoke} onChange={e => setKaraoke(e.target.checked)} /> Highlight each word as it is spoken</label>}
        {language === 'km' && <p className="muted">Khmer recognition makes many mistakes, even with "Better". Check every line.</p>}
        <p className="muted">Speech recognition runs on this computer. The model is downloaded once, from huggingface.co.</p>
        <div className="modal-actions"><Button variant="primary" disabled={busy} onClick={() => void generate()}>{busy ? 'Working…' : 'Generate captions'}</Button></div>
      </>}
    </>}
    {tab === 'edit' && <EditTab captions={captions} checked={checked} setChecked={setChecked} targets={targets} scope={scope} onStatus={setStatus} />}
    {tab === 'timing' && <TimingTab captions={captions} targets={targets} scope={scope} onStatus={setStatus}>
      <PanelSection title="Line length">
        <SliderInput label="Characters per line" value={layout.maxCharsPerLine} min={16} max={60} onChange={maxCharsPerLine => setLayout({ ...layout, maxCharsPerLine })} />
        <SliderInput label="Lines per caption" value={layout.maxLines} min={1} max={2} onChange={v => setLayout({ ...layout, maxLines: v === 1 ? 1 : 2 })} />
        <p className="muted">Used for new captions. Long captions already made can be split now.</p>
        <Button disabled={!captions.length} onClick={resplit}>Auto-split {scope}</Button>
      </PanelSection>
    </TimingTab>}
    {tab === 'style' && <StyleTab captions={captions} targets={targets} scope={scope} onStatus={setStatus} />}
    {status && <p className="muted" role="status">{status}</p>}
    <ImportExport layout={layout} onStatus={setStatus} preset={captionPresets[0]} />
  </div></Modal>;
}
