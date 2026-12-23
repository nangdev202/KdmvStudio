/** Saves a diagnostics bundle to attach to a support request. */
import { useState } from 'react';
import { LifeBuoy } from 'lucide-react';
import { Button } from './ui/Button';

export function DiagnosticsPanel() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const save = async () => {
    setBusy(true);
    setMessage('');
    try {
      const result = await window.kdmv!.exportDiagnostics();
      setMessage(result.ok ? `Saved to ${result.filePath}` : result.error ?? '');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="stg-panel">
      <header className="stg-panel-head">
        <div className="stg-panel-icon accent">
          <LifeBuoy size={18} />
        </div>
        <div>
          <h2>Diagnostics Bundle</h2>
          <p>Includes device profile, FFmpeg/Python/VoxCPM2 availability, and recent logs. Secrets and your home path are redacted.</p>
        </div>
      </header>
      <div className="modal-actions">
        <Button disabled={busy || !window.kdmv?.exportDiagnostics} onClick={() => void save()}>
          {busy ? 'Collecting…' : 'Export Diagnostics Bundle'}
        </Button>
      </div>
      {message && <p className="muted">{message}</p>}
    </section>
  );
}
