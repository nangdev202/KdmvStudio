/** Noise reduction, de-reverb and stem separation for the selected clip, run on this computer. */
import { useEffect, useState } from 'react';
import { Button } from './ui/Button';
import { useTimelineStore } from '../store/useTimelineStore';
import type { TimelineClipState } from '../types/editor';
import type { CleanupMode, CleanupStatus } from '../types/audioCleanup';

const MODES: Array<[CleanupMode, string]> = [
  ['denoise', 'Remove noise'],
  ['dereverb', 'Reduce echo'],
  ['stems', 'Split voice / music'],
];
const ROLE = { vocals: 'dialogue', music: 'music' } as const;

export function AudioCleanupSection({ clipId }: { clipId: string }) {
  const clip = useTimelineStore((s) => s.clips.find((c) => c.id === clipId));
  const [status, setStatus] = useState<CleanupStatus>();
  const [busy, setBusy] = useState<CleanupMode>();
  const [percent, setPercent] = useState(0);
  const [message, setMessage] = useState('');

  useEffect(() => {
    void window.kdmv?.audioCleanStatus?.().then(setStatus);
    return window.kdmv?.onAudioCleanProgress?.((event) => setPercent(event.percent));
  }, []);

  if (!clip?.src || !window.kdmv?.audioCleanRun) return null;

  const start = async (mode: CleanupMode) => {
    setBusy(mode);
    setPercent(0);
    setMessage('');
    const source = clip.src;
    const result = await window.kdmv!.audioCleanRun({ mode, source });
    setBusy(undefined);
    if (!result.ok || !result.files) return setMessage(result.canceled ? 'Cancelled.' : result.error ?? 'It did not work.');
    // The new files are as long as the source, so each takes the clip's own trim and speed; the original goes quiet.
    const { editClips, tracks, ensureTrack } = useTimelineStore.getState();
    const trackId = tracks.some((t) => t.id === 'audio-1') ? 'audio-1' : ensureTrack('audio', 'Audio');
    editClips((list) => {
      const original = list.find((c) => c.id === clipId);
      if (!original || original.src !== source) return list;
      const made: TimelineClipState[] = result.files!.map((file) => ({
        ...original,
        id: crypto.randomUUID(),
        type: 'audio',
        trackId,
        src: file.path,
        proxySrc: undefined,
        proxyStatus: undefined,
        waveform: undefined,
        effects: undefined,
        lut: undefined,
        transitions: undefined,
        denoise: false,
        // cleaning a sound does not change what it is: a cleaned SFX stays SFX
        audioRole: file.role === 'clean' || file.role === 'dry' ? original.audioRole ?? 'dialogue' : ROLE[file.role],
        name: `${original.name} (${file.role})`,
      }));
      return [...list.map((c) => (c.id === clipId ? { ...c, volume: 0 } : c)), ...made];
    });
    setMessage('Added to the timeline. The original is muted; Undo puts it back.');
  };

  return (
    <>
      <div className="modal-actions">
        {MODES.map(([mode, label]) => (
          <Button key={mode} disabled={Boolean(busy) || !status?.[mode].available} title={status?.[mode].install && `Needs: ${status[mode].install}`} onClick={() => void start(mode)}>
            {busy === mode ? `${label}… ${percent}%` : label}
          </Button>
        ))}
        {busy && <Button onClick={() => void window.kdmv?.audioCleanCancel()}>Cancel</Button>}
      </div>
      {busy && (
        <div className="progress-track">
          <i style={{ width: `${percent}%` }} />
        </div>
      )}
      {MODES.filter(([mode]) => status && !status[mode].available).map(([mode, label]) => (
        <p className="muted" key={mode}>
          {label} needs <code>{status![mode].install}</code>. Its model is downloaded on first use; after that it works offline.
        </p>
      ))}
      {message && <p className="muted">{message}</p>}
    </>
  );
}
