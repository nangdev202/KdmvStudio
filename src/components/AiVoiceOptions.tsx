import { useAiStore } from '../store/useAiStore';
import { useTranslatorStore } from '../store/useTranslatorStore';
import { useT } from '../i18n';
import type { AiSettings, VoxCpmSettings } from '../types/ai';

/** How AI translators should write. */
export function TranslationOptions() {
  const tr = useT();
  const translation = useAiStore((s) => s.settings.translation);
  const save = useAiStore((s) => s.save);
  const set = (patch: Partial<AiSettings['translation']>) => void save({ translation: { ...translation, ...patch } });
  return (
    <div className="stg-grid-2">
      <label className="stg-input-group">
        <span>{tr('Translation tone')}</span>
        <select className="stg-select" value={translation.tone} onChange={(e) => set({ tone: e.target.value as AiSettings['translation']['tone'] })}>
          <option value="natural">{tr('Natural conversation')}</option>
          <option value="formal">{tr('Formal and polite')}</option>
          <option value="casual">{tr('Casual speech')}</option>
        </select>
      </label>
      <label className="stg-input-group">
        <span>{tr('Extra instructions for AI translators')}</span>
        <input
          className="stg-input"
          maxLength={500}
          key={translation.instructions}
          defaultValue={translation.instructions}
          placeholder={tr('e.g. Keep lines short. Do not translate brand names.')}
          onBlur={(e) => set({ instructions: e.target.value.trim() })}
        />
      </label>
    </div>
  );
}

/** Where online VoxCPM2 runs. */
export function VoxCpmServerType() {
  const tr = useT();
  const voxcpm = useAiStore((s) => s.settings.voxcpm);
  const save = useAiStore((s) => s.save);
  return (
    <>
      <label className="stg-input-group">
        <span>{tr('Online server type')}</span>
        <select className="stg-select" value={voxcpm.remoteType} onChange={(e) => void save({ voxcpm: { ...voxcpm, remoteType: e.target.value as VoxCpmSettings['remoteType'] } })}>
          <option value="custom">{tr('My own server')}</option>
          <option value="hf_space">{tr('Hugging Face demo (OpenBMB, free)')}</option>
          <option value="openai">vLLM-Omni (/v1/audio/speech)</option>
        </select>
      </label>
      {voxcpm.remoteType === 'hf_space' && (
        <p className="muted">{tr('Your text and any voice sample are sent to a public demo run by OpenBMB. Leave the URL empty. A Hugging Face token (hf_…) as the API key is optional. Voice cloning works; the free demo can be slow or limited.')}</p>
      )}
      {voxcpm.remoteType === 'openai' && <p className="muted">{tr('Speech and voice design only. Voice cloning is not available through this server type.')}</p>}
    </>
  );
}

/** Generation settings shared by local and online VoxCPM2. */
export function VoxCpmOptions() {
  const tr = useT();
  const voxcpm = useAiStore((s) => s.settings.voxcpm);
  const save = useAiStore((s) => s.save);
  const set = (patch: Partial<VoxCpmSettings>) => void save({ voxcpm: { ...voxcpm, ...patch } });
  // the Translator panel keeps its own copy of these two
  const patchTranslator = useTranslatorStore((s) => s.patchSettings);
  const toggle = (key: 'normalize' | 'denoise' | 'retryBadcase', label: string) => (
    <label className="vts-check">
      <input type="checkbox" checked={voxcpm[key]} onChange={(e) => set({ [key]: e.target.checked })} />
      <span>{tr(label)}</span>
    </label>
  );
  return (
    <>
      <div className="stg-grid-2">
        <label className="stg-input-group">
          <span>{tr('Compute device (local)')}</span>
          <select
            className="stg-select"
            value={voxcpm.device}
            onChange={(e) => {
              const device = e.target.value as VoxCpmSettings['device'];
              set({ device });
              patchTranslator({ voxcpmDevice: device });
            }}
          >
            <option value="auto">Auto (CUDA → MPS → CPU)</option>
            <option value="cuda">CUDA (NVIDIA GPU)</option>
            <option value="mps">MPS (Apple Silicon)</option>
            <option value="cpu">CPU</option>
          </select>
        </label>
        <label className="stg-input-group">
          <span>{tr('Inference steps (4–30)')}</span>
          <input
            className="stg-input"
            type="number"
            min={4}
            max={30}
            value={voxcpm.steps}
            onChange={(e) => {
              const steps = Math.max(4, Math.min(30, Number(e.target.value) || 10));
              set({ steps });
              patchTranslator({ voxcpmSteps: steps });
            }}
          />
        </label>
      </div>
      <label className="stg-input-group">
        <span>{tr('Guidance (CFG)')} · {voxcpm.cfgValue.toFixed(1)}</span>
        <input type="range" min={1} max={3} step={0.1} value={voxcpm.cfgValue} onChange={(e) => set({ cfgValue: Number(e.target.value) })} />
      </label>
      {toggle('normalize', 'Read numbers and dates as words')}
      {toggle('denoise', 'Clean noise from the voice sample')}
      {toggle('retryBadcase', 'Retry when a line comes out wrong (local)')}
    </>
  );
}
