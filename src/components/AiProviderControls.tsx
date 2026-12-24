/** API key entry, timeout, retries and connection test for one provider. */
import { useEffect, useState } from 'react';
import { tr, trMessage, useLanguage } from '../i18n';
import { Trash2 } from 'lucide-react';
import { useAiStore } from '../store/useAiStore';
import type { KeyedProvider, TunedProvider } from '../types/ai';
import type { TtsProviderId } from '../types/audioGen';
import { PROVIDERS } from '../utils/aiRouter';

/** A saved key is never shown again: you can only replace or remove it. */
export function KeyField({ provider, label, disabled }: { provider: KeyedProvider; label: string; disabled?: boolean }) {
  useLanguage((s) => s.language);
  const saved = useAiStore((s) => s.keys[provider]);
  const secure = useAiStore((s) => s.secureStorage);
  const { refresh, setKey, deleteKey } = useAiStore.getState();
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const save = async () => {
    try { await setKey(provider, draft); setDraft(''); setNotice('Saved, encrypted.'); }
    catch(error){setNotice(error instanceof Error?error.message:String(error));}
  };

  return (
    <label className="stg-input-group">
      <span>
        {tr(label)}
        {saved.saved && ` · ${tr('saved')} ${saved.hint}`}
      </span>
      <div className="stg-input-action">
        <input
          className="stg-input"
          type="password"
          autoComplete="off"
          placeholder={tr(saved.saved ? 'Type a new key to replace it' : 'Paste your key')}
          value={draft}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          // a first key is saved on leaving the field; replacing one takes Save or Enter, so a stray character cannot overwrite it
          onBlur={() => { if (!saved.saved && draft.trim()) void save(); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && draft.trim()) void save(); }}
        />
        <button type="button" className="stg-btn-secondary" disabled={disabled || !draft.trim()} onClick={() => void save()}>
          {tr('Save')}
        </button>
        {saved.saved && (
          <button type="button" className="stg-btn-ghost" disabled={disabled} title={tr('Remove key')} onClick={() => void deleteKey(provider)}>
            <Trash2 size={14} />
          </button>
        )}
      </div>
      {(notice || !secure) && <small className="muted">{trMessage(notice || 'This computer cannot encrypt keys, so they are not saved.')}</small>}
    </label>
  );
}

export function TestButton({ provider, model, label = 'Test Connection' }: { provider: string; model?: string; label?: string }) {
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const test = async () => {
    if (!window.kdmv?.testProvider) return setResult({ ok: false, message: 'Works only in the desktop app.' });
    setBusy(true);
    setResult(null);
    setResult(await window.kdmv.testProvider(provider, model).catch((e: Error) => ({ ok: false, message: e.message })));
    setBusy(false);
  };
  return (
    <div className="stg-inline-actions">
      <button type="button" className="stg-btn-secondary" disabled={busy} onClick={() => void test()}>
        {busy ? 'Testing…' : label}
      </button>
      {result && <span className={`vts-pill ${result.ok ? 'ok' : 'warn'}`}>{result.message}</span>}
    </div>
  );
}

export function TestLocalVoxButton(){
  const [busy,setBusy]=useState(false);const [result,setResult]=useState<{ok:boolean;message:string}|null>(null);
  const test=async()=>{if(!window.kdmv?.ttsHealthV2)return setResult({ok:false,message:'Works only in the desktop app.'});setBusy(true);setResult(null);try{const r=await window.kdmv.ttsHealthV2();setResult({ok:r.ok,message:r.ok?`Model ready on ${r.device??'device'}.`:`${r.errorCode??'WORKER_CRASHED'}: ${r.error??'Local model is unavailable.'}`});}catch(e){setResult({ok:false,message:e instanceof Error?e.message:String(e)});}finally{setBusy(false);}};
  return <div className="stg-inline-actions"><button type="button" className="stg-btn-secondary" disabled={busy} onClick={()=>void test()}>{busy?'Loading model…':'Test Local VoxCPM2'}</button>{result&&<span className={`vts-pill ${result.ok?'ok':'warn'}`}>{result.message}</span>}</div>;
}

/** The voiceover provider, shared by Settings, Captions and Generate Audio. */
export function VoiceProviderSelect({ className }: { className: string }) {
  const provider = useAiStore((s) => s.settings.voiceover);
  useEffect(() => {
    void useAiStore.getState().refresh();
  }, []);
  return (
    <select
      className={className}
      value={provider}
      onChange={(e) => {
        const voiceover = e.target.value as TtsProviderId;
        // shown at once; the desktop app then saves it
        useAiStore.setState((s) => ({ settings: { ...s.settings, voiceover } }));
        void useAiStore.getState().save({ voiceover });
      }}
    >
      {(['edge_tts', 'voxcpm2_local', 'voxcpm2_remote'] as const).map((id) => (
        <option key={id} value={id}>
          {PROVIDERS[id].label}
        </option>
      ))}
    </select>
  );
}

export function Tuning({ provider }: { provider: TunedProvider }) {
  const tuning = useAiStore((s) => s.settings.providers[provider]);
  const save = useAiStore((s) => s.save);
  const field = (label: string, key: 'timeoutSec' | 'retries', min: number, max: number) => (
    <label className="stg-input-group">
      <span>{label}</span>
      <input
        className="stg-input"
        type="number"
        min={min}
        max={max}
        key={tuning[key]}
        defaultValue={tuning[key]}
        onBlur={(e) => void save({ providers: { [provider]: { [key]: Number(e.target.value) } } })}
      />
    </label>
  );
  return (
    <div className="stg-grid-2">
      {field('Timeout (seconds)', 'timeoutSec', 5, 600)}
      {field('Retries, with backoff', 'retries', 0, 5)}
    </div>
  );
}
