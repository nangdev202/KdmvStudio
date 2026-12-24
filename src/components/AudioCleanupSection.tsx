/** Noise reduction, de-reverb and stem separation for the selected clip, run on this computer. */
import { useEffect, useState } from 'react';
import { Button } from './ui/Button';
import { useTimelineStore } from '../store/useTimelineStore';
import { useTranslatorStore } from '../store/useTranslatorStore';
import { songRanges } from '../utils/songs';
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

  const start = async (mode: CleanupMode, mute = false) => {
    setBusy(mode);
    setPercent(0);
    setMessage('');
    const source = clip.src;
    let result;
    try {
      const { video, segments } = useTranslatorStore.getState();
      result = await window.kdmv!.audioCleanRun({ mode, source, ...(mute && video?.filePath === source ? { keep: songRanges(segments) } : {}) });
    } catch (error) {
      setBusy(undefined);
      return setMessage(String(error));
    }
    setBusy(undefined);
    if (!result.ok || !result.files) return setMessage(result.canceled ? 'Cancelled.' : result.error ?? 'It did not work.');
    if (mute) {
      const vocals = result.files.find(f => f.role === 'vocals')?.path;
      const music = result.files.find(f => f.role === 'music')?.path;
      if (!vocals || !music) return setMessage('Demucs did not produce both stems.');
      useTimelineStore.getState().editClips(list => list.map(c =>
        c.id === clipId && c.src === source
          ? { ...c, dialogueMuted: true, dialogueStems: { source, vocals, music } }
          : c));
      return;
    }
    // The new files are as long as the source, so each takes the clip's own trim and speed; the original goes quiet.
    const { editClips, tracks, ensureTrack } = useTimelineStore.getState();
    const trackId = tracks.some((t) => t.id === 'audio-1') ? 'audio-1' : ensureTrack('audio', 'Audio');
    editClips((list) => {
      const original = list.find((c) => c.id === clipId);
      if (!original || original.src !== source) return list;
      const made: TimelineClipState[] = result.files!.map((file) => ({
        ...original,
        dialogueMuted: undefined,
        dialogueStems: undefined,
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
        <Button disabled={!!busy || (!clip.dialogueMuted && clip.dialogueStems?.source !== clip.src && !status?.stems.available)}
          onClick={() => {
            if (clip.dialogueMuted || clip.dialogueStems?.source === clip.src) {
              useTimelineStore.getState().updateProperties(clipId, { dialogueMuted: !clip.dialogueMuted });
            } else void start('stems', true);
          }}>
          {clip.dialogueMuted ? 'Restore dialogue' : 'Mute dialogue / Keep music + SFX'}
        </Button>
        {MODES.map(([mode, label]) => (
          <Button key={mode} disabled={Boolean(busy) || !status?.[mode].available} title={status?.[mode].install && `Needs: ${status[mode].install}`} onClick={() => void start(mode)}>
            {busy === mode ? `${label}… ${percent}%` : label}
          </Button>
        ))}
        {busy && <Button onClick={() => void window.kdmv?.audioCleanCancel()}>Cancel</Button>}
      </div>
      <small>The separator also removes singing. Mark song lines with ♪ on the Translate page before muting, or keep songs on separate Music clips.</small>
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
