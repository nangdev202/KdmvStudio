import { useEffect, useState } from 'react';
import { Check, Download, X } from 'lucide-react';
import type { ModelList } from '../types/extras';

const SIZES: Record<string, string> = { tiny: '75 MB', base: '145 MB', small: '485 MB', medium: '1.5 GB', 'large-v3-turbo': '1.6 GB', 'large-v3': '3 GB' };

/** Which speech models are on this computer, so a first run does not sit on a silent download. */
export function WhisperModels() {
  const [list, setList] = useState<ModelList | null>(null);
  const [busy, setBusy] = useState<{ name: string; percent: number } | null>(null);

  useEffect(() => {
    if (!window.kdmv?.modelsList) return;
    void window.kdmv.modelsList().then(setList);
    return window.kdmv.onModelProgress(setBusy);
  }, []);

  const download = async (name: string) => {
    setBusy({ name, percent: 0 });
    const result = await window.kdmv!.modelsDownload(name);
    setBusy(null);
    // a cancelled download answers with no list, so ask again
    setList(result.ok ? result : { ...(await window.kdmv!.modelsList()), error: result.error });
  };

  if (!window.kdmv?.modelsList) return null;
  return (
    <div className="stg-block">
      <span className="stg-field-label">Downloaded speech models</span>
      {!list && <p className="muted">Checking…</p>}
      {list?.error && <p className="batch-failed">{list.error}</p>}
      <ul className="batch-list">
        {list?.models?.map((model) => (
          <li key={model.name}>
            <b>{model.name}</b>
            <span>{busy?.name === model.name ? `Downloading ${busy.percent}%` : SIZES[model.name]}</span>
            {model.downloaded ? (
              <span className="vts-pill ok"><Check size={12} /> Ready</span>
            ) : busy?.name === model.name ? (
              <button type="button" className="stg-btn-ghost" onClick={() => void window.kdmv?.modelsCancel()}><X size={13} /> Cancel</button>
            ) : (
              <button type="button" className="stg-btn-secondary" disabled={Boolean(busy)} onClick={() => void download(model.name)}><Download size={13} /> Download</button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
