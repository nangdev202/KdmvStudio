import { profileFromModel, usable } from '../utils/voiceModels';
import { useVoiceLibraryStore } from '../store/useVoiceLibraryStore';
import { useT } from '../i18n';
import { useMemo, useRef, useState } from 'react';
import { AudioLines, Loader2, Mic, Music2, Play, Sparkles, Volume2 } from 'lucide-react';
import { Modal } from './ui/Modal';
import { Tabs } from './ui/Tabs';
import { SliderInput } from './ui/SliderInput';
import { Button } from './ui/Button';
import { useTimelineStore } from '../store/useTimelineStore';
import {
  TTS_LANGUAGE_LABELS,
  TTS_VOICES,
  type AudioGenMode,
  type TtsLanguage,
} from '../types/audioGen';
import { useMediaStore } from '../store/useMediaStore';
import { isCaption } from '../utils/captionEdit';
import { SubtitleVoiceoverTab } from './captions/SubtitleVoiceoverTab';
import { mediaUrl } from '../utils/media';
import { speak } from '../utils/speak';
import { VoiceProviderSelect } from './AiProviderControls';
import { useAiStore } from '../store/useAiStore';
import { useProjectStore } from '../store/useProjectStore';
import { PROVIDERS } from '../utils/aiRouter';

const LANGUAGES = Object.keys(TTS_LANGUAGE_LABELS) as TtsLanguage[];

export function AudioGenerateModal({ onClose, initialMode = 'tts' }: { onClose: () => void; initialMode?: AudioGenMode }) {
  const allClips = useTimelineStore((s) => s.clips);
  const captions = useMemo(
    () => allClips.filter(isCaption).sort((a, b) => a.startTime - b.startTime),
    [allClips]
  );

  const tr = useT();
  const provider = useAiStore((s) => s.settings.voiceover);
  // VoxCPM2 speaks in its own voice: the Edge voice list, speed and pitch do not apply to it.
  const vox = provider !== 'edge_tts';
  const [mode, setMode] = useState<AudioGenMode>(initialMode);
  const [text, setText] = useState('');
  const [lang, setLang] = useState<TtsLanguage>('km');
  const [voice, setVoice] = useState<string>('km-KH-PisethNeural');
  const [speed, setSpeed] = useState(1);
  const [pitch, setPitch] = useState(0);
  const [prompt, setPrompt] = useState('');
  const [duration, setDuration] = useState(10);
  const [mood, setMood] = useState<'calm' | 'upbeat' | 'cinematic' | 'classroom'>('calm');
  const [busy, setBusy] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState('');
  const [captionsToggle, setCaptionsToggle] = useState(true);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  const projectModels = useProjectStore((s) => s.voiceModels);
  const libraryModels = useVoiceLibraryStore((s) => s.models);
  const models = Object.values({ ...libraryModels, ...projectModels }).filter(usable);
  const [modelId, setModelId] = useState('');
  const model = models.find((m) => m.id === modelId);
  const voiceProfile = vox && model ? profileFromModel(model) : undefined;

  const voicesForLang = useMemo(() => TTS_VOICES.filter((v) => v.language === lang), [lang]);

  const changeLang = (next: TtsLanguage) => {
    setLang(next);
    const first = TTS_VOICES.find((v) => v.language === next);
    if (first) setVoice(first.id);
  };

  /** Says so when another engine had to stand in for the chosen one. */
  const speakAndReport = async (request: Parameters<typeof speak>[0]) => {
    const spoken = await speak(request);
    const failed = spoken.attempts[0];
    if (failed) useProjectStore.setState({ notice: `Voice made with ${PROVIDERS[spoken.provider].label}: ${PROVIDERS[failed.provider].label} failed (${failed.error})` });
    return spoken.value;
  };

  const previewVoice = async () => {
    if (!window.kdmv) return setError('Voice preview works only in the desktop app.');
    const sample = text.trim().slice(0, 120) || (lang === 'km' ? 'សួស្តី! នេះជាសំឡេងសាកល្បង។' : 'Hello! This is a voiceover preview.');
    setPreviewing(true);
    setError('');
    try {
      const result = await speakAndReport({ mode: 'tts', text: sample, language: lang, voiceId: voice, speed, pitchSemitones: pitch, voiceProfile });
      previewAudioRef.current?.pause();
      const audio = new Audio(mediaUrl(result.filePath!));
      previewAudioRef.current = audio;
      await audio.play();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPreviewing(false);
    }
  };

  const generate = async () => {
    if (!window.kdmv) return setError('Audio generation works only in the desktop app.');
    if (mode === 'subtitles') return;
    setBusy(true);
    setError('');
    try {
      const result =
        mode === 'tts'
          ? await speakAndReport({ mode, text, language: lang, voiceId: voice, speed, pitchSemitones: pitch, voiceProfile })
          : await window.kdmv.generateAudio({ mode, prompt, durationSec: duration, mood, role: mode });
      if (!result.ok || !result.filePath) throw new Error(result.error ?? 'No audio was made.');
      await useMediaStore.getState().importPaths([result.filePath]);
      const item = useMediaStore.getState().items.find((i) => i.path === result.filePath);
      if (!item) throw new Error(useMediaStore.getState().error || 'The new file could not be read.');
      const t = useTimelineStore.getState();
      let start = t.playheadTime;
      for (const c of t.clips.filter((c) => c.trackId === 'audio-1').sort((a, b) => a.startTime - b.startTime)) {
        if (c.startTime < start + item.duration && c.startTime + c.duration > start) start = c.startTime + c.duration;
      }
      const clipDuration = result.durationSec ?? item.duration;
      const clip = {
        trackId: 'audio-1',
        type: 'audio' as const,
        src: item.path,
        name: result.suggestedName,
        startTime: start,
        duration: clipDuration,
        inPoint: 0,
        outPoint: clipDuration,
        transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
        color: '#2F6F4E',
        audioRole: result.role,
      };
      if (mode === 'tts') {
        const capLang = lang === 'km' || lang === 'en' ? lang : 'auto';
        t.insertTtsWithCaptions({ ...clip, captionLanguage: capLang }, text, captionsToggle, result.words);
      } else {
        t.addClip(clip);
      }
      if (mode !== 'sfx') t.setAutoDucking({ enabled: true });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="AI Audio & Voiceover Studio" onClose={onClose}>
      <div className="captions captions-studio">
        <div className="studio-tabs-bar">
          <Tabs
            variant="underline"
            value={mode}
            onChange={(m) => {
              setMode(m);
              setError('');
            }}
            items={[
              { id: 'tts', label: 'Text-to-Speech', icon: <Mic size={13} /> },
              { id: 'subtitles', label: `From Subtitles (${captions.length})`, icon: <Volume2 size={13} /> },
              { id: 'music', label: 'Music', icon: <Music2 size={13} /> },
              { id: 'sfx', label: 'SFX', icon: <AudioLines size={13} /> },
            ]}
          />
        </div>

        <div className="studio-body">
          {mode === 'subtitles' ? (
            <SubtitleVoiceoverTab captions={captions} onComplete={onClose} />
          ) : mode === 'tts' ? (
            <div className="studio-stack">
              <div className="studio-card">
                <div className="studio-card-head">
                  <span>Voice & Script</span>
                  <span className="studio-badge-accent">{PROVIDERS[provider].label}</span>
                </div>
                <label className="studio-field" style={{ marginBottom: 10 }}>
                  <span>Voice engine</span>
                  <VoiceProviderSelect className="design-select" />
                </label>
                <div className="studio-grid-2">
                  <label className="studio-field">
                    <span>Language</span>
                    <select className="design-select" value={lang} onChange={(e) => changeLang(e.target.value as TtsLanguage)}>
                      {LANGUAGES.map((code) => (
                        <option key={code} value={code}>
                          {TTS_LANGUAGE_LABELS[code]}
                        </option>
                      ))}
                    </select>
                  </label>
                  {!vox && (
                    <label className="studio-field">
                      <span>Voice</span>
                      <select className="design-select" value={voice} onChange={(e) => setVoice(e.target.value)}>
                        {voicesForLang.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
                {vox && models.length > 0 && (
                  <label className="studio-field" style={{ marginTop: 10 }}>
                    <span>{tr('Voice model')}</span>
                    <select className="design-select" value={modelId} onChange={(e) => setModelId(e.target.value)}>
                      <option value="">{tr('Voice from Settings')}</option>
                      {models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <textarea
                  className="text-words studio-textarea"
                  style={{ marginTop: 10 }}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="សួស្តីអ្នកទាំងអស់គ្នា / Type your voiceover script…"
                />
                {vox ? (
                  <p className="studio-subnote">VoxCPM2 takes its voice style from Settings → Voice. The first line also loads the model, so it takes longer.</p>
                ) : (
                  <>
                    <SliderInput label="Speed" value={speed} min={0.6} max={1.6} step={0.05} suffix="x" onChange={setSpeed} />
                    <SliderInput label="Pitch" value={pitch} min={-6} max={6} suffix=" st" onChange={setPitch} />
                  </>
                )}
              </div>

              <label className={`toggle-card ${captionsToggle ? 'checked' : ''}`}>
                <input type="checkbox" checked={captionsToggle} onChange={(e) => setCaptionsToggle(e.target.checked)} />
                <div className="toggle-copy">
                  <strong>Add matching karaoke captions</strong>
                  <span>{vox ? 'Adds captions for the script.' : 'Syncs generated subtitle words to exact Edge TTS word timings.'}</span>
                </div>
              </label>

              {error && <div className="studio-status studio-status-error">{error}</div>}

              <div className="studio-primary-bar">
                <Button disabled={busy || previewing} onClick={() => void previewVoice()}>
                  <Play size={13} /> {previewing ? 'Loading…' : 'Preview Voice'}
                </Button>
                <Button variant="primary" className="studio-cta" disabled={busy || !text.trim()} onClick={() => void generate()}>
                  {busy ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
                  {busy ? 'Generating…' : 'Generate Voiceover'}
                </Button>
              </div>
            </div>
          ) : (
            <div className="studio-stack">
              <div className="studio-card">
                <div className="studio-card-head">
                  <span>{mode === 'music' ? 'Background Music' : 'Sound Effect'}</span>
                </div>
                <label className="studio-field" style={{ marginBottom: 10 }}>
                  <span>Prompt</span>
                  <input className="design-select" value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Describe the sound…" />
                </label>
                <SliderInput label="Duration" value={duration} min={3} max={60} suffix="s" onChange={setDuration} />
                <label className="studio-field" style={{ marginTop: 8 }}>
                  <span>Mood</span>
                  <select className="design-select" value={mood} onChange={(e) => setMood(e.target.value as typeof mood)}>
                    <option value="calm">Calm</option>
                    <option value="upbeat">Upbeat</option>
                    <option value="cinematic">Cinematic</option>
                    <option value="classroom">Classroom</option>
                  </select>
                </label>
                <p className="studio-subnote">Uses your configured MUSIC_API_URL when set, or inserts a timed placeholder clip to mark the spot.</p>
              </div>
              {error && <div className="studio-status studio-status-error">{error}</div>}
              <div className="studio-primary-bar">
                <Button variant="primary" className="studio-cta" disabled={busy} onClick={() => void generate()}>
                  {busy ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
                  {busy ? 'Generating…' : 'Generate Audio'}
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
