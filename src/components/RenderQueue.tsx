import { tr, trMessage } from '../i18n';
/** Choose several outputs, add them to the queue, and follow each one. */
import { useEffect, useState } from 'react';
import { FolderOpen, X } from 'lucide-react';
import { Button } from './ui/Button';
import { PanelSection } from './ui/PanelSection';
import type { RenderJob, RenderPresetId, RenderQueueState } from '../types/renderQueue';

export interface QueueOutput {
  id: RenderPresetId;
  label: string;
  /** Why it cannot be chosen right now. */
  unavailable?: string;
}

const ACTIVE = ['queued', 'running', 'paused'];
const STATUS: Record<RenderJob['status'], string> = { queued: 'Waiting', running: 'Rendering', paused: 'Paused', done: 'Done', failed: 'Failed', canceled: 'Cancelled' };

export function RenderQueue({ outputs, disabled, onAdd }: { outputs: QueueOutput[]; disabled: boolean; onAdd: (ids: RenderPresetId[]) => Promise<void> }) {
  const [state, setState] = useState<RenderQueueState>({ paused: false, jobs: [] });
  const [chosen, setChosen] = useState<RenderPresetId[]>(['h264-master-1080p', 'h264-social-9x16']);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!window.kdmv?.renderQueueList) return;
    const stop = window.kdmv.onRenderQueueProgress(setState);
    void window.kdmv.renderQueueList().then(setState);
    return stop;
  }, []);

  const ready = outputs.filter((o) => chosen.includes(o.id) && !o.unavailable).map((o) => o.id);
  const add = async () => {
    setError('');
    setAdding(true);
    try {
      await onAdd(ready);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setAdding(false);
    }
  };

  const active = state.jobs.some((j) => ACTIVE.includes(j.status));

  return (
    <PanelSection title={tr("Render Queue")}>
      {outputs.map((o) => (
        <label className="check" key={o.id} title={o.unavailable}>
          <input
            type="checkbox"
            disabled={Boolean(o.unavailable)}
            checked={chosen.includes(o.id) && !o.unavailable}
            onChange={(e) => setChosen((list) => (e.target.checked ? [...list, o.id] : list.filter((id) => id !== o.id)))}
          />
          <span>
            {o.label}
            {o.unavailable && <small className="muted"> — {o.unavailable}</small>}
          </span>
        </label>
      ))}
      <div className="modal-actions">
        <Button onClick={() => void add()} disabled={disabled || adding || !ready.length}>
          {adding ? tr("Adding…") : trMessage(`Add ${ready.length} to queue`)}
        </Button>
        {active && (
          <Button onClick={() => void window.kdmv?.renderQueueControl({ action: state.paused ? 'resume' : 'pause' })}>
            {state.paused ? tr("Resume queue") : tr("Pause queue")}
          </Button>
        )}
        {state.jobs.some((j) => !ACTIVE.includes(j.status)) && <Button onClick={() => void window.kdmv?.renderQueueControl({ action: 'clear' })}>{tr("Clear finished")}</Button>}
      </div>
      {error && <p className="proxy-error">{trMessage(error)}</p>}

      {state.jobs.map((job) => (
        <div key={job.id} style={{ marginTop: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ flex: 1 }} title={job.output}>
              {tr(job.label)} <small className="muted">{tr(STATUS[job.status])}{job.status === 'running' || job.status === 'paused' ? ` · ${Math.round(job.progress)}%` : ''}</small>
            </span>
            {ACTIVE.includes(job.status) && (
              <Button variant="icon" title={tr("Cancel")} aria-label={`Cancel ${job.label}`} onClick={() => void window.kdmv?.renderQueueControl({ action: 'cancel', id: job.id })}>
                <X size={14} />
              </Button>
            )}
            {job.status === 'failed' && (
              <Button onClick={() => void window.kdmv?.renderQueueControl({ action: 'retry', id: job.id })}>{tr("Retry")}</Button>
            )}
            {job.status === 'done' && (
              <Button variant="icon" title={tr("Show file")} aria-label={`Show ${job.label}`} onClick={() => void window.kdmv?.openExportFolder(job.output)}>
                <FolderOpen size={14} />
              </Button>
            )}
          </div>
          {ACTIVE.includes(job.status) && (
            <div className="progress-track">
              <i style={{ width: `${job.progress}%` }} />
            </div>
          )}
          {job.error && <p className="proxy-error">{job.error}</p>}
        </div>
      ))}
    </PanelSection>
  );
}
