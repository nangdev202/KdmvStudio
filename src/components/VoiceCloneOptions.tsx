/** Settings for characters' copied voices: where they are spoken, and whether each engine can run. */
import { useState } from 'react';
import { useAiStore } from '../store/useAiStore';
import { useT } from '../i18n';
import type { CloneBackend, LocalCloneEngine } from '../types/audioGen';
import type { VoxCpmSettings } from '../types/ai';

interface Line {
  name: string;
  ready: boolean;
  note: string;
}

export function VoiceCloneOptions() {
  const tr = useT();
  const voxcpm = useAiStore((s) => s.settings.voxcpm);
  const save = useAiStore((s) => s.save);
  const set = (patch: Partial<VoxCpmSettings>) => void save({ voxcpm: { ...voxcpm, ...patch } });
  const [checking, setChecking] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);

  const check = async () => {
    if (!window.kdmv?.voiceCloneHealth) return setLines([{ name: '', ready: false, note: tr('Works only in the desktop app.') }]);
    setChecking(true);
    try {
      const { remote, local } = await window.kdmv.voiceCloneHealth();
      setLines([
        { name: tr('Online server'), ready: remote.online && remote.canClone, note: remote.error ?? (remote.canClone ? '' : tr('Cannot copy a voice from a sample.')) },
        ...(local.engines ?? []).map((e) => ({ name: e.id, ready: e.ready, note: e.problem ?? '' })),
        ...(local.ok ? [] : [{ name: tr('This computer'), ready: false, note: local.error ?? '' }]),
      ]);
    } catch (error) {
      setLines([{ name: '', ready: false, note: error instanceof Error ? error.message : String(error) }]);
    } finally {
      setChecking(false);
    }
  };

  return (
    <>
      <label className="stg-input-group">
        <span>{tr('Speak characters’ voices with')}</span>
        <select className="stg-select" value={voxcpm.cloneBackend} onChange={(e) => set({ cloneBackend: e.target.value as CloneBackend })}>
          <option value="auto">{tr('Automatic')}</option>
          <option value="voxcpm-remote">{tr('Online server')}</option>
          <option value="local-python">{tr('This computer')}</option>
        </select>
      </label>
      <p className="muted">{tr('Automatic uses the online server when one is set, and sends it the character’s voice sample. Otherwise it uses this computer.')}</p>
      <label className="stg-input-group">
        <span>{tr('Engine on this computer')}</span>
        <select className="stg-select" value={voxcpm.localCloneEngine} onChange={(e) => set({ localCloneEngine: e.target.value as LocalCloneEngine })}>
          <option value="voxcpm2">VoxCPM2</option>
          <option value="rvc">RVC</option>
          <option value="gpt-sovits">GPT-SoVITS ({tr('no Khmer')})</option>
          <option value="xtts">XTTS ({tr('no Khmer')})</option>
        </select>
      </label>
      {voxcpm.localCloneEngine === 'gpt-sovits' && (
        <label className="stg-input-group">
          <span>{tr('GPT-SoVITS server address')}</span>
          <input className="stg-input" key={voxcpm.gptSovitsUrl} defaultValue={voxcpm.gptSovitsUrl} placeholder="http://127.0.0.1:9880" onBlur={(e) => set({ gptSovitsUrl: e.target.value.trim() })} />
        </label>
      )}
      {voxcpm.localCloneEngine === 'rvc' && (
        <label className="stg-input-group">
          <span>{tr('RVC models folder')}</span>
          <input className="stg-input" key={voxcpm.rvcModelsDir} defaultValue={voxcpm.rvcModelsDir} placeholder="C:\RVC\models  (CHAR_01.pth …)" onBlur={(e) => set({ rvcModelsDir: e.target.value.trim() })} />
        </label>
      )}
      <button type="button" className="vts-btn-secondary" disabled={checking} onClick={() => void check()}>
        {tr(checking ? 'Checking…' : 'Check voice cloning')}
      </button>
      {lines.map((line) => (
        <p className="muted" key={line.name + line.note}>
          {line.ready ? '✓' : '✗'} <b>{line.name}</b> {line.note}
        </p>
      ))}
    </>
  );
}
