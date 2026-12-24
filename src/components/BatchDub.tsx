import { useProjectStore } from '../store/useProjectStore';
import { useEffect, useState } from 'react';
import { FolderOpen, Play, Square, Upload } from 'lucide-react';
import type { BatchState } from '../types/extras';

/** Dubs several videos in a row with the Translator's saved settings. */
export function BatchDub() {
  const [batch, setBatch] = useState<BatchState>({ running: false, folder: '', items: [] });
  const [files, setFiles] = useState<string[]>([]);
  const [folder, setFolder] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!window.kdmv?.batchState) return;
    void window.kdmv.batchState().then(setBatch);
    return window.kdmv.onBatchState(setBatch);
  }, []);

  const start = async () => {
    // voices copied from a video in this list are used again for that video
    const characters = Object.entries(useProjectStore.getState().speakerVoiceProfiles).flatMap(([speakerId, p]) =>
      p.character && p.referenceAudioPath ? [{ speakerId, refWav: p.referenceAudioPath, sourceVideo: p.character.sourceVideo, spans: p.character.spans }] : []
    );
    const result = await window.kdmv!.batchStart({ files, folder, characters });
    setError(result.ok ? '' : result.error ?? '');
    if (result.ok) setFiles([]);
  };

  return (
    <section className="tools-group batch-dub">
      <h3>Batch dubbing</h3>
      <p>Transcribe, translate, voice and export several videos, one after another. Uses your Translator settings.</p>
      <div className="batch-actions">
        <button type="button" className="stg-btn-secondary" disabled={batch.running} onClick={() => void window.kdmv?.batchPickVideos().then((picked) => picked.length && setFiles(picked))}>
          <Upload size={13} /> {files.length ? `${files.length} video(s) chosen` : 'Choose videos'}
        </button>
        <button type="button" className="stg-btn-secondary" disabled={batch.running} title={folder} onClick={() => void window.kdmv?.batchPickFolder().then((picked) => picked && setFolder(picked))}>
          <FolderOpen size={13} /> {folder ? folder.split(/[\\/]/).pop() : 'Output folder'}
        </button>
        {batch.running ? (
          <button type="button" className="stg-btn-danger-outline" onClick={() => void window.kdmv?.batchCancel()}>
            <Square size={13} /> Cancel
          </button>
        ) : (
          <button type="button" className="stg-btn-primary" disabled={!files.length || !folder} onClick={() => void start()}>
            <Play size={13} /> Start
          </button>
        )}
      </div>
      {error && <p className="batch-failed">{error}</p>}
      {batch.items.length > 0 && (
        <ul className="batch-list">
          {batch.items.map((item) => (
            <li key={item.path}>
              <b title={item.path}>{item.name}</b>
              <span className={item.status === 'failed' ? 'batch-failed' : ''}>
                {item.status === 'working' ? `${item.step} ${item.percent}%` : item.status}
                {item.message && ` · ${item.message}`}
              </span>
              {item.output && (
                <button type="button" className="stg-btn-ghost" onClick={() => void window.kdmv?.openExportFolder(item.output!)}>Show file</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
