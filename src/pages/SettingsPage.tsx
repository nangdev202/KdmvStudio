import { VoiceCloneOptions } from '../components/VoiceCloneOptions';
import { TranslationOptions, VoxCpmOptions, VoxCpmServerType } from '../components/AiVoiceOptions';
import { OPEN_SETUP } from '../components/SetupScreen';
import { useCallback, useEffect, useState } from 'react';
import {
  Captions,
  Check,
  ChevronDown,
  Cpu,
  Download,
  FileText,
  FolderOpen,
  HardDrive,
  Languages,
  Mic,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { PageShell } from './PageShell';
import { SliderInput } from '../components/ui/SliderInput';
import { SavedInput } from '../components/ui/SavedInput';
import { useSettingsStore, type ExportDefaults } from '../store/useSettingsStore';
import { useTranslatorStore } from '../store/useTranslatorStore';
import { useEditorStore } from '../store/editorStore';
import { useTimelineStore } from '../store/useTimelineStore';
import { useT } from '../i18n';
import { LanguageSwitch } from '../components/LanguageSwitch';
import { useAiStore } from '../store/useAiStore';
import { KeyField, TestButton, TestLocalVoxButton, Tuning, VoiceProviderSelect } from '../components/AiProviderControls';
import { DEFAULT_GEMINI_MODEL, estimateTranslation, formatEstimate, GEMINI_MODELS } from '../utils/aiCost';
import type { AspectRatio } from '../types/editor';
import type { AiCapability, AiProvider } from '../types/aiRouter';
import { MediaCacheManager } from '../components/MediaCacheManager';
import { WhisperModels } from '../components/WhisperModels';

type SettingsSection = 'general' | 'captions' | 'translate' | 'voice' | 'export' | 'system';

const SECTIONS: Array<{ id: SettingsSection; label: string; desc: string; icon: React.ElementType }> = [
  { id: 'general', label: 'General & Editor', desc: 'Canvas, timeline & autosave', icon: SlidersHorizontal },
  { id: 'captions', label: 'Whisper & Captions', desc: 'Speech-to-text & styling', icon: Captions },
  { id: 'translate', label: 'AI Translation', desc: 'AI keys, tone & prompt', icon: Languages },
  { id: 'voice', label: 'Khmer Voice & VoxCPM2', desc: 'Edge TTS, local AI & mix', icon: Mic },
  { id: 'export', label: 'Export Defaults', desc: 'Resolution, FPS & quality', icon: Download },
  { id: 'system', label: 'System & Hardware', desc: 'GPU encoder, FFmpeg & cache', icon: HardDrive },
];

const VOICES_BY_PROVIDER: Record<'edge_tts' | 'gtts' | 'voxcpm2' | 'voxcpm2_remote', Array<{ id: string; label: string }>> = {
  edge_tts: [
    { id: 'km-KH-PisethNeural', label: 'Piseth (Khmer Male)' },
    { id: 'km-KH-SreymomNeural', label: 'Sreymom (Khmer Female)' },
  ],
  gtts: [{ id: 'km-gtts-standard', label: 'Google Khmer (Standard)' }],
  voxcpm2: [
    { id: 'voxcpm2-default', label: 'VoxCPM2 Default / Cloned' },
    { id: 'voxcpm2-male', label: 'VoxCPM2 Narrator (Male)' },
    { id: 'voxcpm2-female', label: 'VoxCPM2 Narrator (Female)' },
  ],
  voxcpm2_remote: [
    { id: 'voxcpm2-male', label: 'VoxCPM2 Narrator (Male)' },
    { id: 'voxcpm2-female', label: 'VoxCPM2 Narrator (Female)' },
  ],
};

const PROVIDER_NAMES = { gemini: 'Gemini', openai: 'OpenAI', anthropic: 'Anthropic', openrouter: 'OpenRouter' };
const CAPABILITY_NAMES: Record<AiCapability, string> = {
  translate: 'Translation',
  transcribe: 'Transcription',
  tts: 'Voice (text to speech)',
  chat: 'Chat',
};

function ToggleRow({
  title,
  desc,
  checked,
  disabled,
  onChange,
}: {
  title: string;
  desc: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  const tr = useT();
  return (
    <div className="stg-row">
      <div className="stg-row-copy">
        <b>{tr(title)}</b>
        <span>{tr(desc)}</span>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        className={`stg-switch ${checked ? 'on' : ''}`}
        onClick={() => onChange(!checked)}
      >
        <i />
      </button>
    </div>
  );
}

/** A titled group of related settings. `advanced` folds it away until it is opened. */
function Card({ title, desc, advanced, children }: { title: string; desc?: string; advanced?: boolean; children: React.ReactNode }) {
  const tr = useT();
  const head = (
    <div className="stg-card-head">
      <h3>{tr(title)}</h3>
      {desc && <span>{tr(desc)}</span>}
    </div>
  );
  if (advanced) {
    return (
      <details className="stg-card stg-advanced">
        <summary>{head}<ChevronDown size={16} /></summary>
        <div className="stg-card-body">{children}</div>
      </details>
    );
  }
  return (
    <section className="stg-card">
      {head}
      <div className="stg-card-body">{children}</div>
    </section>
  );
}

function SegmentedPills<T extends string | number>({
  options,
  value,
  onChange,
}: {
  options: Array<{ value: T; label: string; sub?: string }>;
  value: T;
  onChange: (val: T) => void;
}) {
  return (
    <div className="stg-pills">
      {options.map((opt) => (
        <button
          key={String(opt.value)}
          type="button"
          className={`stg-pill-btn ${value === opt.value ? 'active' : ''}`}
          onClick={() => onChange(opt.value)}
        >
          <b>{opt.label}</b>
          {opt.sub && <span>{opt.sub}</span>}
        </button>
      ))}
    </div>
  );
}

export function SettingsPage() {
  const tr = useT();
  const settings = useSettingsStore();
  const translatorSettings = useTranslatorStore((s) => s.settings);
  const patchTranslator = useTranslatorStore((s) => s.patchSettings);
  const hydrateTranslator = useTranslatorStore((s) => s.hydrateConfig);
  const setRatio = useEditorStore((s) => s.setRatio);
  const timeline = useTimelineStore();

  const [section, setSection] = useState<SettingsSection>('general');
  const clips = useTimelineStore((s) => s.clips);
  const ai = useAiStore();
  const [ffmpegInfo, setFfmpegInfo] = useState<{
    checked: boolean;
    installed: boolean;
    version?: string;
    canDrawText?: boolean;
    path?: string;
  }>({ checked: false, installed: false });
  const [deviceInfo, setDeviceInfo] = useState<Awaited<ReturnType<NonNullable<typeof window.kdmv>['deviceProfile']>> | null>(
    null
  );
  const [cacheMsg, setCacheMsg] = useState('');
  const [savedNotice, setSavedNotice] = useState('');

  const checkFfmpeg = useCallback(async () => {
    if (!window.kdmv?.ffmpegStatus) {
      setFfmpegInfo({ checked: true, installed: false });
      return;
    }
    const status = await window.kdmv.ffmpegStatus();
    setFfmpegInfo({ checked: true, ...status });
    if (window.kdmv.deviceProfile) {
      const prof = await window.kdmv.deviceProfile(true);
      setDeviceInfo(prof);
    }
  }, []);

  useEffect(() => {
    void hydrateTranslator();
    void checkFfmpeg();
    void useAiStore.getState().refresh();
  }, [hydrateTranslator, checkFfmpeg]);

  const flashSaved = (msg = 'Changes saved') => {
    setSavedNotice(msg);
    window.setTimeout(() => setSavedNotice(''), 2000);
  };

  const applyDeviceAutoTune = () => {
    if (!deviceInfo) return;
    const rec = deviceInfo.recommended;
    settings.update({
      hardwareAcceleration: rec.hardwareAcceleration,
      preset: rec.exportPreset,
    });
    patchTranslator({
      asrModel: rec.whisperModel,
      voxcpmDevice: rec.voxcpmDevice,
    });
    flashSaved(`Auto-tuned for ${deviceInfo.cpuModel} (${deviceInfo.tier.toUpperCase()})`);
  };

  const clearCache = async () => {
    if (!window.kdmv?.clearProxyCache) return;
    const { freedBytes } = await window.kdmv.clearProxyCache();
    setCacheMsg(`Freed ${(freedBytes / 1e6).toFixed(1)} MB of cached preview proxies.`);
  };

  const handleResetAll = () => {
    settings.resetDefaults();
    patchTranslator({
      sourceLanguage: 'auto',
      asrModel: 'large-v3',
      geminiModel: DEFAULT_GEMINI_MODEL,
      batchSize: 25,
      ttsProvider: 'voxcpm2',
      khmerVoice: 'voxcpm2-male',
      speechSpeed: 1.0,
      bgAudioVolume: 0.2,
      muteOriginalAudio: false,
      burnSubtitles: false,
      voxcpmModelPath: 'openbmb/VoxCPM2',
      voxcpmDevice: 'auto',
      voxcpmSteps: 10,
      voxcpmStylePrompt: '',
      voxcpmRefWav: '',
    });
    flashSaved('All settings reset to defaults (API key preserved)');
  };

  const voices = VOICES_BY_PROVIDER[translatorSettings.ttsProvider] ?? VOICES_BY_PROVIDER.edge_tts;

  return (
    <PageShell title="Settings">
      <div className="stg-layout">
        {/* Left Category Rail */}
        <aside className="stg-nav" aria-label="Settings categories">
          <div className="stg-nav-list">
            {SECTIONS.map(({ id, label, desc, icon: Icon }) => (
              <button
                key={id}
                className={`stg-nav-btn ${section === id ? 'active' : ''}`}
                onClick={() => setSection(id)}
              >
                <div className="stg-nav-icon">
                  <Icon size={16} />
                </div>
                <div className="stg-nav-copy">
                  <b>{tr(label)}</b>
                  <span>{tr(desc)}</span>
                </div>
              </button>
            ))}
          </div>

          {deviceInfo && (
            <button
              type="button"
              className="stg-nav-device"
              onClick={() => setSection('system')}
              title="View hardware & performance tuning"
            >
              <div className="stg-nav-device-top">
                <Cpu size={13} />
                <span>{deviceInfo.cpuModel}</span>
                <em className="stg-tier-pill">{deviceInfo.tier.toUpperCase()}</em>
              </div>
              <small>
                {deviceInfo.cpuCores} cores · {deviceInfo.ramGb} GB · {deviceInfo.hwEncoder}
              </small>
            </button>
          )}
        </aside>

        {/* Right Content Area */}
        <div className="stg-content">
          {savedNotice && (
            <div className="stg-toast" role="status">
              <Check size={14} /> {savedNotice}
            </div>
          )}

          {section === 'general' && (
            <section className="stg-panel">
              <header className="stg-panel-head">
                <div className="stg-panel-icon">
                  <SlidersHorizontal size={18} />
                </div>
                <div>
                  <h2>{tr('General & Editor Workspace')}</h2>
                  <p>{tr('Default canvas framing, timeline intelligence, and automatic project backups.')}</p>
                </div>
              </header>

              <Card title="Workspace" desc="Language and the frame shape for new projects.">
              <div className="stg-block">
                <span className="stg-field-label">{tr('Interface language')}</span>
                <LanguageSwitch />
              </div>

              <div className="stg-block">
                <span className="stg-field-label">{tr('Default Canvas Aspect Ratio')}</span>
                <SegmentedPills<AspectRatio>
                  value={settings.defaultAspectRatio}
                  options={[
                    { value: '16:9', label: '16:9', sub: 'YouTube' },
                    { value: '9:16', label: '9:16', sub: 'TikTok / Reels' },
                    { value: '1:1', label: '1:1', sub: 'Square' },
                    { value: '4:3', label: '4:3', sub: 'Classic' },
                  ]}
                  onChange={(r) => {
                    settings.update({ defaultAspectRatio: r });
                    setRatio(r);
                    flashSaved();
                  }}
                />
              </div>

              </Card>

              <Card title="Editing behaviour" desc="How the timeline reacts while you work.">
              <div className="stg-rows">
                <ToggleRow
                  title="Auto-Add Subtitles to Timeline"
                  desc="Stream transcribed & translated Khmer subtitles live onto the Timeline track."
                  checked={settings.autoSyncSubtitlesToTimeline}
                  onChange={(v) => {
                    settings.update({ autoSyncSubtitlesToTimeline: v });
                    flashSaved();
                  }}
                />
                <ToggleRow
                  title="Magnetic Timeline Snapping"
                  desc="Snap clips, trims, and captions cleanly to playhead, edges, and beat markers."
                  checked={settings.defaultSnapEnabled}
                  onChange={(v) => {
                    settings.update({ defaultSnapEnabled: v });
                    if (timeline.snapEnabled !== v) timeline.toggleSnap();
                    flashSaved();
                  }}
                />
                <ToggleRow
                  title="Ripple All Tracks"
                  desc="Cutting video also cuts and moves captions, voiceover and music."
                  checked={timeline.syncRipple}
                  onChange={() => {
                    timeline.toggleSyncRipple();
                    flashSaved();
                  }}
                />
                <ToggleRow
                  title="Auto-Duck Background Music"
                  desc="Automatically lower music tracks whenever dialogue or Khmer voiceover speaks."
                  checked={settings.defaultAutoDucking}
                  onChange={(v) => {
                    settings.update({ defaultAutoDucking: v });
                    timeline.setAutoDucking({ enabled: v });
                    flashSaved();
                  }}
                />
                <ToggleRow
                  title="Autosave Project File (.capproj)"
                  desc="Keep your saved project file updated automatically as you edit."
                  checked={settings.autosaveFile}
                  onChange={(v) => {
                    settings.update({ autosaveFile: v });
                    flashSaved();
                  }}
                />
              </div>
              </Card>
            </section>
          )}

          {section === 'captions' && (
            <section className="stg-panel">
              <header className="stg-panel-head">
                <div className="stg-panel-icon">
                  <Captions size={18} />
                </div>
                <div>
                  <h2>Whisper Speech-to-Text &amp; Captions</h2>
                  <p>Tune local Whisper transcription speed/accuracy and on-screen Khmer subtitle layout.</p>
                </div>
              </header>

              <Card title="Speech recognition" desc="Which model listens, and what language it expects.">
              <div className="stg-block">
                <span className="stg-field-label">Whisper ASR Model</span>
                <SegmentedPills<typeof translatorSettings.asrModel>
                  value={translatorSettings.asrModel}
                  options={[
                    { value: 'tiny', label: 'Tiny', sub: '~6× Fast' },
                    { value: 'base', label: 'Base', sub: '~3× Fast' },
                    { value: 'small', label: 'Small', sub: 'Balanced' },
                    { value: 'medium', label: 'Medium', sub: 'Better' },
                    { value: 'large-v3-turbo', label: 'Turbo', sub: '1.6 GB' },
                    { value: 'large-v3', label: 'Large v3', sub: 'Best · 3 GB' },
                  ]}
                  onChange={(m) => {
                    patchTranslator({ asrModel: m });
                    flashSaved();
                  }}
                />
              </div>

              <WhisperModels />

              <div className="stg-grid-2">
                <label className="stg-input-group">
                  <span>Default Speech Language</span>
                  <select
                    className="stg-select"
                    value={translatorSettings.sourceLanguage}
                    onChange={(e) => {
                      const val = e.target.value;
                      patchTranslator({ sourceLanguage: val });
                      if (val === 'auto' || val === 'en' || val === 'km') settings.update({ sourceLanguage: val });
                      flashSaved();
                    }}
                  >
                    <option value="auto">Auto-detect</option>
                    <option value="en">English (en)</option>
                    <option value="km">Khmer (km)</option>
                    <option value="zh">Chinese (zh)</option>
                    <option value="th">Thai (th)</option>
                    <option value="vi">Vietnamese (vi)</option>
                    <option value="ja">Japanese (ja)</option>
                    <option value="ko">Korean (ko)</option>
                  </select>
                </label>

                <label className="stg-input-group">
                  <span>Captions Modal Engine</span>
                  <select
                    className="stg-select"
                    value={settings.engine}
                    onChange={(e) => {
                      settings.update({ engine: e.target.value as 'builtin' | 'gemini' });
                      flashSaved();
                    }}
                  >
                    <option value="builtin">On-device (Private)</option>
                    <option value="gemini">Gemini API</option>
                  </select>
                </label>
              </div>

              <TestButton provider="faster_whisper" label="Test Faster-Whisper" />
              </Card>

              <Card title="Captions on screen" desc="What each new caption shows and how long its lines are.">
              <div className="stg-rows">
                <ToggleRow
                  title="Translate Captions to Khmer"
                  desc="Automatically generate Khmer translations when creating timeline captions."
                  checked={settings.translateToKhmer}
                  onChange={(v) => settings.update({ translateToKhmer: v })}
                />
                <ToggleRow
                  title="Bilingual Subtitles"
                  desc="Display both Khmer and the original source line stacked on screen."
                  checked={settings.bilingual}
                  onChange={(v) => settings.update({ bilingual: v })}
                />
                <ToggleRow
                  title="Karaoke Word Highlighting"
                  desc="Highlight each spoken word as the playhead advances."
                  checked={settings.karaokeHighlight}
                  onChange={(v) => settings.update({ karaokeHighlight: v })}
                />
                <ToggleRow
                  title="Speaker Detection"
                  desc="Label different speakers automatically in multi-person videos."
                  checked={settings.speakerDetection}
                  onChange={(v) => settings.update({ speakerDetection: v })}
                />
              </div>

              <div className="stg-sliders">
                <SliderInput
                  label="Chars / line"
                  value={settings.maxCharsPerLine}
                  min={18}
                  max={42}
                  onChange={(value) => settings.update({ maxCharsPerLine: value })}
                />
                <SliderInput
                  label="Max lines"
                  value={settings.maxLines}
                  min={1}
                  max={2}
                  step={1}
                  onChange={(value) => settings.update({ maxLines: value === 1 ? 1 : 2 })}
                />
              </div>
              </Card>
            </section>
          )}

          {section === 'translate' && (
            <section className="stg-panel">
              <header className="stg-panel-head">
                <div className="stg-panel-icon">
                  <Languages size={18} />
                </div>
                <div>
                  <h2>AI Translation</h2>
                  <p>Natural, conversational spoken Khmer timed to each subtitle segment. Keys are stored encrypted.</p>
                </div>
              </header>

              <Card title="API keys" desc="Only the services you want to use need a key.">
                <div className="stg-grid-2">
                  <KeyField provider="gemini" label="Gemini API Key" />
                  <KeyField provider="openai" label="OpenAI API Key" />
                  <KeyField provider="anthropic" label="Anthropic API Key" />
                  <KeyField provider="openrouter" label="OpenRouter API Key" />
                </div>
              </Card>

              <Card title="How captions are translated" desc="Which service goes first and how the Khmer should sound.">
                <label className="stg-input-group">
                  <span>{tr('Caption translation')}</span>
                  <select className="stg-select" value={ai.settings.translate} onChange={(e) => void ai.save({ translate: e.target.value as typeof ai.settings.translate })}>
                    <option value="auto">AI with a saved key, then Google Translate</option>
                    <option value="gemini">Gemini first</option>
                    <option value="openai">OpenAI first</option>
                    <option value="anthropic">Claude first</option>
                    <option value="openrouter">OpenRouter first</option>
                    <option value="google">Google Translate only</option>
                    <option value="nllb">NLLB on this computer</option>
                  </select>
                </label>
                <TranslationOptions />
                <div className="stg-rows">
                  <ToggleRow
                    title="Allow online fallback"
                    desc="If an on-computer provider fails, send the text to an online service instead. Transcription also sends short audio clips of speech it could not read to Gemini or OpenAI."
                    checked={ai.settings.allowCloudFallback}
                    onChange={(v) => void ai.save({ allowCloudFallback: v })}
                  />
                </div>
                <div className="stg-callout">
                  <div>
                    <b>{tr('Custom Translation Prompt')}</b>
                    <span>Edit <code>prompts/translate.txt</code> anytime to customize Khmer tone, slang, or formality.</span>
                  </div>
                  <button
                    type="button"
                    className="stg-btn-secondary"
                    onClick={() => void window.kdmv?.translatorOpenPrompt()}
                  >
                    <FileText size={14} /> Open Prompt File
                  </button>
                </div>
              </Card>

              <Card title="Gemini" desc="Model, request size and connection.">
                <div className="stg-grid-2">
                  <label className="stg-input-group">
                    <span>{tr('Gemini Model')}</span>
                    <select
                      className="stg-select"
                      value={translatorSettings.geminiModel}
                      onChange={(e) => {
                        patchTranslator({ geminiModel: e.target.value });
                        flashSaved();
                      }}
                    >
                      {GEMINI_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="stg-input-group">
                    <span>{tr('Batch Size (segments per call)')}</span>
                    <input
                      className="stg-input"
                      type="number"
                      min={5}
                      max={50}
                      value={translatorSettings.batchSize}
                      onChange={(e) =>
                        patchTranslator({ batchSize: Math.max(5, Math.min(50, Number(e.target.value) || 25)) })
                      }
                    />
                  </label>
                </div>

                <Tuning provider="gemini" />
                <TestButton provider="gemini" model={translatorSettings.geminiModel} />
                <p className="stg-note">
                  Current captions: {formatEstimate(estimateTranslation(clips.filter((c) => c.type === 'text').map((c) => c.name), translatorSettings.geminiModel, translatorSettings.batchSize))}. An estimate, not a bill.
                </p>
              </Card>

              <Card advanced title="Advanced: endpoints and models" desc="Leave blank to use each service's own defaults.">
                <div className="stg-grid-2">
                  {(['gemini', 'openai', 'anthropic', 'openrouter'] as const).map((provider) => {
                    const override = ai.settings.providerOverrides[provider];
                    const saveOverride = (patch: { endpoint?: string; model?: string }) =>
                      ai.save({ providerOverrides: { ...ai.settings.providerOverrides, [provider]: { ...override, ...patch } } });
                    return (
                      <div className="stg-mini" key={provider}>
                        <b>{PROVIDER_NAMES[provider]}</b>
                        <label className="stg-input-group">
                          <span>{tr('Endpoint')}</span>
                          <SavedInput className="stg-input" aria-label={`${provider} endpoint override`} placeholder="Default endpoint" value={override?.endpoint || ''} onSave={(v) => saveOverride({ endpoint: v })} />
                        </label>
                        <label className="stg-input-group">
                          <span>{tr('Model')}</span>
                          <SavedInput className="stg-input" aria-label={`${provider} model override`} placeholder="Default model" value={override?.model || ''} onSave={(v) => saveOverride({ model: v })} />
                        </label>
                      </div>
                    );
                  })}
                </div>
              </Card>

              <Card advanced title="Advanced: provider order" desc="For each job: who is asked first, who is next, and how long to wait.">
                <div className="stg-grid-2">
                  {(['translate', 'transcribe', 'tts', 'chat'] as AiCapability[]).map((capability) => {
                    const route = ai.settings.routes[capability];
                    const saveRoute = (patch: Partial<typeof route>) =>
                      ai.save({ routes: { ...ai.settings.routes, [capability]: { ...route, ...patch } } });
                    return (
                      <div className="stg-mini" key={capability}>
                        <b>{tr(CAPABILITY_NAMES[capability])}</b>
                        <label className="stg-input-group">
                          <span>{tr('First choice')}</span>
                          <SavedInput className="stg-input" aria-label={`${capability} primary provider`} value={route.primaryProvider} onSave={(v) => saveRoute({ primaryProvider: v as typeof route.primaryProvider })} />
                        </label>
                        <label className="stg-input-group">
                          <span>{tr('Then try (comma separated)')}</span>
                          <SavedInput className="stg-input" aria-label={`${capability} fallback order`} value={route.fallbackOrder.join(', ')} onSave={(v) => saveRoute({ fallbackOrder: v.split(',').map((x) => x.trim()).filter(Boolean) as typeof route.fallbackOrder })} />
                        </label>
                        <div className="stg-grid-2">
                          <label className="stg-input-group">
                            <span>{tr('Timeout (ms)')}</span>
                            <SavedInput className="stg-input" aria-label={`${capability} timeout ms`} type="number" min={1000} max={600000} value={route.timeoutMs} onSave={(v) => saveRoute({ timeoutMs: Math.max(1000, Math.min(600000, Number(v) || 1000)) })} />
                          </label>
                          <label className="stg-input-group">
                            <span>{tr('Retries')}</span>
                            <SavedInput className="stg-input" aria-label={`${capability} retries`} type="number" min={0} max={5} value={route.retries} onSave={(v) => saveRoute({ retries: Math.max(0, Math.min(5, Number(v) || 0)) })} />
                          </label>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Card>
            </section>
          )}

          {section === 'voice' && (
            <section className="stg-panel">
              <header className="stg-panel-head">
                <div className="stg-panel-icon">
                  <Mic size={18} />
                </div>
                <div>
                  <h2>Khmer Voice, Dubbing &amp; Local VoxCPM2</h2>
                  <p>Switch between cloud neural Khmer voices or local VoxCPM2 voice synthesis &amp; cloning.</p>
                </div>
              </header>

              <Card title="Translator panel voice" desc="The voice and sound mix used when you dub a video.">
              <div className="stg-block">
                <span className="stg-field-label">TTS Engine Provider</span>
                <SegmentedPills<typeof translatorSettings.ttsProvider>
                  value={translatorSettings.ttsProvider}
                  options={[
                    { value: 'edge_tts', label: 'Edge TTS', sub: 'Cloud Neural' },
                    { value: 'voxcpm2', label: 'VoxCPM2', sub: 'Local AI + Clone' },
                    { value: 'voxcpm2_remote', label: 'VoxCPM2 Online', sub: 'Your server' },
                    { value: 'gtts', label: 'gTTS', sub: 'Google' },
                  ]}
                  onChange={(nextP) => {
                    patchTranslator({ ttsProvider: nextP, khmerVoice: VOICES_BY_PROVIDER[nextP][0].id });
                    flashSaved();
                  }}
                />
              </div>

              <label className="stg-input-group">
                <span>Default Voice</span>
                <select
                  className="stg-select"
                  value={translatorSettings.khmerVoice}
                  onChange={(e) => {
                    patchTranslator({ khmerVoice: e.target.value });
                    flashSaved();
                  }}
                >
                  {voices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </label>

              <div className="stg-sliders">
                <SliderInput
                  label="Base Speed (%)"
                  value={Math.round(translatorSettings.speechSpeed * 100)}
                  min={75}
                  max={130}
                  step={5}
                  onChange={(v) => patchTranslator({ speechSpeed: Number((v / 100).toFixed(2)) })}
                />
                <SliderInput
                  label="Original BGM (%)"
                  value={Math.round(translatorSettings.bgAudioVolume * 100)}
                  min={0}
                  max={100}
                  step={5}
                  onChange={(v) => patchTranslator({ bgAudioVolume: Number((v / 100).toFixed(2)) })}
                />
              </div>

              <div className="stg-rows">
                <ToggleRow
                  title="Mute Original Video Audio"
                  desc="Replace original soundtrack completely with the generated Khmer voiceover."
                  checked={translatorSettings.muteOriginalAudio}
                  onChange={(v) => patchTranslator({ muteOriginalAudio: v })}
                />
                <ToggleRow
                  title="Burn-in Khmer Subtitles (Kantumruy Pro)"
                  desc="Hardcode styled Khmer subtitles into exported dubbed MP4 videos."
                  checked={translatorSettings.burnSubtitles}
                  onChange={(v) => patchTranslator({ burnSubtitles: v })}
                />
              </div>
              </Card>

              <Card title="Caption voiceover and online VoxCPM2" desc="Used by Captions → Voiceover and Generate Audio.">

                <label className="stg-input-group">
                  <span>Voiceover provider</span>
                  <VoiceProviderSelect className="stg-select" />
                </label>
                <TestButton provider="edge_tts" label="Test Edge TTS" />

                <VoxCpmServerType />
                <label className="stg-input-group">
                  <span>Remote VoxCPM2 URL{ai.remoteUrlFromEnv ? ' (VOXCPM2_API_URL is used while this is empty)' : ''}</span>
                  <input
                    className="stg-input"
                    type="url"
                    placeholder="https://your-server/v1/audio/speech"
                    key={ai.settings.providers.voxcpm2_remote.url}
                    defaultValue={ai.settings.providers.voxcpm2_remote.url}
                    onBlur={(e) => void ai.save({ providers: { voxcpm2_remote: { url: e.target.value.trim() } } })}
                  />
                </label>
                <KeyField provider="voxcpm2_remote" label="Remote VoxCPM2 API Key" />
                <Tuning provider="voxcpm2_remote" />
                <TestButton provider="voxcpm2_remote" />
                <VoiceCloneOptions />
              </Card>

              <Card title="Local VoxCPM2 and voice cloning" desc="Runs privately on Apple MPS, NVIDIA CUDA, or CPU.">

                <label className="stg-input-group">
                  <span>Model ID or Local Folder Path</span>
                  <input
                    className="stg-input"
                    type="text"
                    placeholder="openbmb/VoxCPM2"
                    value={ai.settings.voxcpmModelPath || translatorSettings.voxcpmModelPath}
                    onChange={(e) => {patchTranslator({ voxcpmModelPath: e.target.value });useAiStore.setState(s=>({settings:{...s.settings,voxcpmModelPath:e.target.value}}));}}
                    onBlur={(e)=>void ai.save({voxcpmModelPath:e.target.value.trim()})}
                  />
                </label>
                <label className="stg-input-group"><span>Fallback order</span><select className="stg-select" value={ai.settings.voiceFallbackOrder.join(',')} onChange={e=>{const order=e.target.value.split(',') as typeof ai.settings.voiceFallbackOrder;void ai.save({voiceFallbackOrder:order});}}><option value="voxcpm2_local,voxcpm2_remote,edge_tts">Local → Remote → Edge TTS</option><option value="voxcpm2_local,edge_tts,voxcpm2_remote">Local → Edge TTS → Remote</option><option value="voxcpm2_remote,voxcpm2_local,edge_tts">Remote → Local → Edge TTS</option><option value="edge_tts,voxcpm2_local,voxcpm2_remote">Edge TTS → Local → Remote</option></select></label>
                <TestLocalVoxButton />

                <VoxCpmOptions />

                <label className="stg-input-group">
                  <span>Voice Design Style Prompt (optional)</span>
                  <input
                    className="stg-input"
                    type="text"
                    placeholder="e.g. A warm, clear Cambodian narrator"
                    value={translatorSettings.voxcpmStylePrompt}
                    onChange={(e) => patchTranslator({ voxcpmStylePrompt: e.target.value })}
                    onBlur={(e) => void ai.save({ voxcpm: { ...ai.settings.voxcpm, style: e.target.value.trim() } })}
                  />
                </label>

                <label className="stg-input-group">
                  <span>Reference Voice Clip for Cloning (optional)</span>
                  <div className="stg-input-action">
                    <input
                      className="stg-input"
                      type="text"
                      placeholder="Select .wav / .mp3 voice sample…"
                      value={translatorSettings.voxcpmRefWav}
                      onChange={(e) => patchTranslator({ voxcpmRefWav: e.target.value })}
                    />
                    <button
                      type="button"
                      className="stg-btn-secondary"
                      onClick={async () => {
                        const picked = await window.kdmv?.translatorPickAudio();
                        if (picked) patchTranslator({ voxcpmRefWav: picked });
                      }}
                    >
                      <FolderOpen size={13} /> Browse
                    </button>
                    {translatorSettings.voxcpmRefWav && (
                      <button
                        type="button"
                        className="stg-btn-ghost"
                        onClick={() => patchTranslator({ voxcpmRefWav: '' })}
                        title="Clear reference clip"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </label>

                <label className="stg-input-group">
                  <span>Custom Python Executable (optional)</span>
                  <input
                    className="stg-input"
                    type="text"
                    placeholder="Leave blank to use .venv (or path to Python 3.11 voxcpm env)"
                    value={translatorSettings.voxcpmPythonPath}
                    onChange={(e) => patchTranslator({ voxcpmPythonPath: e.target.value })}
                  />
                </label>
              </Card>
            </section>
          )}

          {section === 'export' && (
            <section className="stg-panel">
              <header className="stg-panel-head">
                <div className="stg-panel-icon">
                  <Download size={18} />
                </div>
                <div>
                  <h2>Export Defaults</h2>
                  <p>Default MP4 resolution, frame rate, and quality pre-loaded in the Export modal.</p>
                </div>
              </header>

              <Card title="Video output" desc="You can still change any of these in the Export window.">
              <div className="stg-block">
                <span className="stg-field-label">Default Resolution</span>
                <SegmentedPills<ExportDefaults['resolution']>
                  value={settings.resolution}
                  options={[
                    { value: '720p', label: '720p', sub: 'HD Draft' },
                    { value: '1080p', label: '1080p', sub: 'Full HD' },
                    { value: '4K', label: '4K', sub: 'Ultra HD' },
                  ]}
                  onChange={(resolution) => {
                    settings.update({ resolution });
                    flashSaved();
                  }}
                />
              </div>

              <div className="stg-block">
                <span className="stg-field-label">Default Frame Rate</span>
                <SegmentedPills<ExportDefaults['fps']>
                  value={settings.fps}
                  options={[
                    { value: 24, label: '24 fps', sub: 'Cinema' },
                    { value: 30, label: '30 fps', sub: 'Standard' },
                    { value: 60, label: '60 fps', sub: 'Smooth' },
                  ]}
                  onChange={(fps) => {
                    settings.update({ fps });
                    flashSaved();
                  }}
                />
              </div>

              <div className="stg-block">
                <span className="stg-field-label">Software Encoding Speed</span>
                <SegmentedPills<ExportDefaults['preset']>
                  value={settings.preset}
                  options={[
                    { value: 'veryfast', label: 'Fast', sub: 'veryfast' },
                    { value: 'medium', label: 'Balanced', sub: 'medium' },
                    { value: 'slow', label: 'Smallest', sub: 'slow' },
                  ]}
                  onChange={(preset) => {
                    settings.update({ preset });
                    flashSaved();
                  }}
                />
              </div>

              <div className="stg-sliders">
                <SliderInput
                  label="Quality (CRF)"
                  value={settings.crf}
                  min={16}
                  max={32}
                  onChange={(value) => settings.update({ crf: value })}
                />
              </div>
              <p className="stg-note">{tr('Lower CRF means better quality and a bigger file.')}</p>
              </Card>
            </section>
          )}

          {section === 'system' && (
            <div className="stg-stack">
              {/* Hardware Telemetry Hero Card */}
              <section className="stg-panel stg-hero-panel">
                <header className="stg-panel-head">
                  <div className="stg-panel-icon accent">
                    <Cpu size={18} />
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <h2>Device Hardware &amp; Performance</h2>
                      {deviceInfo && <span className="stg-tier-pill">{deviceInfo.tier.toUpperCase()} TIER</span>}
                    </div>
                    <p>Kdmv Studio automatically scales threads, GPU encoding, and concurrency to match your hardware.</p>
                  </div>
                  <button className="ui-btn ui-btn-secondary" style={{ padding: '0 12px' }} onClick={() => window.dispatchEvent(new Event(OPEN_SETUP))}>
                    Check requirements
                  </button>
                </header>

                {deviceInfo ? (
                  <>
                    <div className="stg-device-grid">
                      <div className="stg-device-stat">
                        <span>Processor</span>
                        <b>{deviceInfo.cpuModel}</b>
                      </div>
                      <div className="stg-device-stat">
                        <span>Cores &amp; Memory</span>
                        <b>
                          {deviceInfo.cpuCores} cores · {deviceInfo.ramGb} GB RAM
                        </b>
                      </div>
                      <div className="stg-device-stat">
                        <span>Graphics Card</span>
                        <b>{deviceInfo.gpu ? `${deviceInfo.gpu.name} · ${deviceInfo.gpu.vramGb} GB` : 'No NVIDIA card found'}</b>
                      </div>
                      <div className="stg-device-stat">
                        <span>Hardware Encoder</span>
                        <b className={deviceInfo.hasHwEncoder ? 'stg-ok-text' : ''}>{deviceInfo.hwEncoder}</b>
                      </div>
                      <div className="stg-device-stat">
                        <span>Active AI Scaling</span>
                        <b>
                          {deviceInfo.recommended.whisperThreads} Whisper · {deviceInfo.recommended.ttsWorkers}× TTS ·{' '}
                          {deviceInfo.recommended.geminiWorkers}× Gemini
                        </b>
                      </div>
                    </div>

                    <div className="stg-requirements">
                      <h3>Minimum requirements</h3>
                      <ul>
                        {deviceInfo.requirements.map((item) => (
                          <li key={item.id} className={item.ok ? 'ok' : 'short'}>
                            {item.ok ? <Check size={14} /> : <X size={14} />}
                            <b>{item.label}</b>
                            <span>{item.required}</span>
                            <em>{item.found}</em>
                          </li>
                        ))}
                      </ul>
                      <p className="muted">
                        {deviceInfo.meetsMinimum
                          ? 'This computer meets the minimum.'
                          : 'This computer is below the minimum: the app still runs, but transcription, voices and export will be slow.'}
                        {!deviceInfo.localVoiceFits && ' The local VoxCPM2 voice needs a 6 GB graphics card; use Edge TTS instead.'}
                      </p>
                    </div>

                    <div className="stg-rows">
                      <ToggleRow
                        title={`GPU Hardware Video Encoding (${deviceInfo.hwEncoder})`}
                        desc="Use your device's dedicated media engine for 5–10× faster exports and editing proxies."
                        checked={settings.hardwareAcceleration}
                        disabled={!deviceInfo.hasHwEncoder}
                        onChange={(v) => {
                          settings.update({ hardwareAcceleration: v });
                          flashSaved();
                        }}
                      />
                    </div>

                    <div className="stg-inline-actions">
                      <button type="button" className="stg-btn-primary" onClick={applyDeviceAutoTune}>
                        <Sparkles size={14} /> Auto-Tune All Settings for {deviceInfo.cpuModel}
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="muted">Detecting device hardware…</p>
                )}
              </section>

              {/* FFmpeg Diagnostics */}
              <section className="stg-panel">
                <header className="stg-panel-head">
                  <div className="stg-panel-icon">
                    <HardDrive size={18} />
                  </div>
                  <div>
                    <h2>FFmpeg Engine &amp; Storage</h2>
                    <p>Media engine diagnostics, proxy cache cleanup, and settings reset.</p>
                  </div>
                </header>

                <div className="stg-status-row">
                  <span className={`vts-pill ${ffmpegInfo.installed ? 'ok' : 'warn'}`}>
                    {!ffmpegInfo.checked
                      ? 'Checking FFmpeg…'
                      : ffmpegInfo.installed
                      ? `FFmpeg ${ffmpegInfo.version ?? 'Ready'}`
                      : 'FFmpeg Not Installed'}
                  </span>
                  {ffmpegInfo.installed && (
                    <span className={`vts-pill ${ffmpegInfo.canDrawText ? 'ok' : 'warn'}`}>
                      {ffmpegInfo.canDrawText ? 'libass Burn-in: Ready' : 'libass Burn-in: Install ffmpeg-full'}
                    </span>
                  )}
                </div>
                {ffmpegInfo.path && (
                  <p className="stg-path-line">
                    Resolved binary: <code>{ffmpegInfo.path}</code>
                  </p>
                )}

                <div className="stg-inline-actions">
                  <button type="button" className="stg-btn-secondary" onClick={() => void checkFfmpeg()}>
                    <RefreshCw size={13} /> Re-check FFmpeg
                  </button>
                  <button type="button" className="stg-btn-secondary" onClick={() => void clearCache()}>
                    <Trash2 size={13} /> Clear Preview Proxy Cache
                  </button>
                  <button type="button" className="stg-btn-danger-outline" onClick={handleResetAll}>
                    <RotateCcw size={13} /> Reset All Settings
                  </button>
                </div>
                {cacheMsg && <p className="stg-ok-text" style={{ margin: 0, fontSize: 12 }}>{cacheMsg}</p>}
                <MediaCacheManager />
              </section>
            </div>
          )}
        </div>
      </div>
    </PageShell>
  );
}
