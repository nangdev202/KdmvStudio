import { useState } from 'react';
import { PanelSection } from '../ui/PanelSection';
import { Button } from '../ui/Button';
import { useTimelineStore } from '../../store/useTimelineStore';
import { useMediaStore } from '../../store/useMediaStore';
import { readAudio, runAi } from '../../utils/ai';
import { findSound } from '../../utils/silence';
import { speedOf } from '../../utils/trim';
import { isLocalPath, mediaKind, mediaUrl } from '../../utils/media';

export function SmartTools({ clipId }: { clipId: string }) {
  const clip = useTimelineStore(s => s.clips.find(c => c.id === clipId))!;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  if (!isLocalPath(clip.src)) return null;
  const image = mediaKind(clip.src) === 'image';

  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    try { setMessage(await work()); } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); } finally { setBusy(false); }
  };

  const cutSilence = () => run(async () => {
    if (clip.reversed || clip.freeze) return 'Turn off reverse or freeze first.';
    const span = clip.duration * speedOf(clip);
    const ranges = findSound(await readAudio(clip.src, clip.inPoint, span), 16000);
    if (!ranges.length) return 'The whole clip is quiet, so nothing was cut.';
    const kept = ranges.reduce((total, [a, b]) => total + b - a, 0);
    if (span - kept < 0.3) return 'No long silences found.';
    useTimelineStore.getState().keepRanges(clip.id, ranges);
    return `Cut ${((span - kept) / speedOf(clip)).toFixed(1)}s of silence. Undo brings it back.`;
  });

  const removeBackground = () => run(async () => {
    if (!window.kdmv) return 'Works only in the desktop app.';
    setMessage('Starting…');
    const png = await runAi<Blob>({ task: 'cutout', image: await (await fetch(mediaUrl(clip.src))).blob() }, setMessage);
    const path = await window.kdmv.saveCutout(await png.arrayBuffer());
    await useMediaStore.getState().importPaths([path]);
    useTimelineStore.getState().replaceSource(clip.id, path);
    return 'Background removed. Undo brings it back.';
  });

  return <PanelSection title="Smart tools">
    {image ? <><Button disabled={busy} onClick={() => void removeBackground()}>Remove background</Button><small className="muted">Works best on photos of people. Downloads a 26 MB model once.</small></>
      : <><Button disabled={busy} onClick={() => void cutSilence()}>Cut out silences</Button><small className="muted">Removes quiet gaps and closes them up. Captions already added do not move.</small></>}
    {message && <p className="muted">{message}</p>}
  </PanelSection>;
}
