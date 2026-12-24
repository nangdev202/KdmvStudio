/** Shown at startup when the last run did not close properly and left unsaved work. */
import { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { useProjectStore } from '../store/useProjectStore';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';

export function CrashRecoveryModal() {
  const snapshots = useProjectStore((s) => s.recovery);
  const restore = useProjectStore((s) => s.restoreRecovery);
  const dismiss = useProjectStore((s) => s.dismissRecovery);
  const [chosen, setChosen] = useState(0);
  if (!snapshots?.length) return null;
  return (
    <Modal title="Recover unsaved work" onClose={() => {}}>
      <div className="studio-stack">
        <p className="muted">Kdmv Studio did not close properly last time. Choose a version to bring back.</p>
        <label className="studio-field">
          <span>Autosaved version</span>
          <select className="design-select" value={chosen} onChange={(e) => setChosen(Number(e.target.value))}>
            {snapshots.map((s, i) => (
              <option key={`${s.createdAt}-${i}`} value={i}>
                {s.title || 'Untitled project'} · {new Date(s.createdAt).toLocaleString()}
                {i === 0 ? ' (newest)' : ''}
              </option>
            ))}
          </select>
        </label>
        <div className="studio-primary-bar">
          <Button onClick={() => window.confirm('Discard the unsaved work from last time?') && dismiss()}>Discard</Button>
          <Button variant="primary" onClick={() => restore(snapshots[chosen] ?? snapshots[0])}>
            <RotateCcw size={14} />
            Restore
          </Button>
        </div>
      </div>
    </Modal>
  );
}
