import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Play, Sparkles, Volume2 } from 'lucide-react';
import { SliderInput } from '../ui/SliderInput';
import { Button } from '../ui/Button';
import { useTimelineStore } from '../../store/useTimelineStore';
import { useMediaStore } from '../../store/useMediaStore';
import {
  TTS_LANGUAGE_LABELS,
  TTS_VOICES,
  type SubtitleAudioSyncMode,
  type SubtitleTtsItem,
  type TtsLanguage,
} from '../../types/audioGen';
import type { TimelineClipState } from '../../types/editor';
import { planSubtitleAudioTrack } from '../../utils/subtitleAudio';
import { mediaUrl } from '../../utils/media';

interface Props {
  captions: TimelineClipState[];
  targets?: ReadonlySet<string>;
  scope?: string;
  onStatus?: (text: string) => void;
  onComplete?: () => void;
}

const LANGUAGES = Object.keys(TTS_LANGUAGE_LABELS) as TtsLanguage[];

export function SubtitleVoiceoverTab({ captions, targets, scope, onStatus, onComplete }: Props) {
  const activeCaptions = useMemo(
    () => (targets ? captions.filter((c) => targets.has(c.id)) : captions),
    [captions, targets]
  );
  const hasSecondary = activeCaptions.some((c) => Boolean(c.secondaryText?.trim()));
  const speakers = useMemo(
    () => [...new Set(activeCaptions.map((c) => c.speakerId).filter((s): s is string => Boolean(s)))].sort(),
    [activeCaptions]
  );

  const [textSource, setTextSource] = useState<'primary' | 'secondary'>('primary');
  const [language, setLanguage] = useState<TtsLanguage>('km');
  const [voiceId, setVoiceId] = useState<string>('km-KH-PisethNeural');
  const [speakerVoices, setSpeakerVoices] = useState<Record<string, string>>({});
  const [speed, setSpeed] = useState(1);
  const [pitch, setPitch] = useState(0);
  const [syncMode, setSyncMode] = useState<SubtitleAudioSyncMode>('match-timestamps');
  const [fitToSlot, setFitToSlot] = useState(true);
  const [dedicatedTrack, setDedicatedTrack] = useState(true);
  const [enableDucking, setEnableDucking] = useState(true);
  const [muteOriginalVideo, setMuteOriginalVideo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [progress, setProgress] = useState<{ completed: number; total: number } | null>(null);
  const [message, setMessage] = useState('');
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  const voicesForLang = useMemo(() => TTS_VOICES.filter((v) => v.language === language), [language]);

  useEffect(() => {
    return () => {
      previewAudioRef.current?.pause();
    };
  }, []);

  const report = (text: string) => {
    setMessage(text);
    onStatus?.(text);
  };

  const changeLang = (next: TtsLanguage) => {
    setLanguage(next);
    const first = TTS_VOICES.find((v) => v.language === next);
    if (first) setVoiceId(first.id);
  };

  const textFor = (c: TimelineClipState) =>
    (textSource === 'secondary' ? c.secondaryText || c.name : c.name).replace(/\s+/g, ' ').trim();

  const voiceFor = (c: TimelineClipState) =>
    (c.speakerId && speakerVoices[c.speakerId]) || voiceId;

  const previewVoice = async () => {
    if (!window.kdmv) return report('Voice preview works only in the desktop app.');
    const sampleClip = activeCaptions.find((c) => textFor(c));
    const sampleText = sampleClip ? textFor(sampleClip).slice(0, 140) : language === 'km' ? 'សួស្តី! នេះជាសំឡេងសាកល្បង។' : 'Hello! This is a voiceover preview.';
    setPreviewing(true);
    report('Generating voice preview…');
    try {
      const res = await window.kdmv.generateAudio({
        mode: 'tts',
        text: sampleText,
        language,
        voiceId,
        speed,
        pitchSemitones: pitch,
      });
      if (!res.ok || !res.filePath) throw new Error(res.error ?? 'Preview failed.');
      previewAudioRef.current?.pause();
      const audio = new Audio(mediaUrl(res.filePath));
      previewAudioRef.current = audio;
      await audio.play();
      report('Playing voice preview.');
    } catch (err) {
      report(err instanceof Error ? err.message : String(err));
    } finally {
      setPreviewing(false);
    }
  };

  const generateAll = async () => {
    if (!window.kdmv) return report('Subtitle voiceover works only in the desktop app.');
    const items: SubtitleTtsItem[] = activeCaptions
      .map((c) => ({
        clipId: c.id,
        text: textFor(c),
        voiceId: voiceFor(c),
        language,
        speed,
        pitchSemitones: pitch,
      }))
      .filter((item) => item.text.length > 0);

    if (!items.length) return report('No subtitle text found to speak.');

    setBusy(true);
    setProgress({ completed: 0, total: items.length });
    report(`Synthesizing ${items.length} subtitle${items.length === 1 ? '' : 's'}…`);
    const stopProgress = window.kdmv.onSubtitleTtsProgress((p) => {
      setProgress({ completed: p.completed, total: p.total });
      report(`Synthesizing subtitle ${p.completed} of ${p.total}…`);
    });

    try {
      const batch = await window.kdmv.generateSubtitlesAudio({ items });
      if (!batch.ok) throw new Error(batch.error ?? 'Voice generation failed.');

      const okItems = batch.items.filter((i) => i.ok && i.filePath);
      const paths = okItems.map((i) => i.filePath!);
      await useMediaStore.getState().importPaths(paths);
      const mediaItems = useMediaStore.getState().items;
      const probedDurations = new Map<string, number>();
      for (const res of okItems) {
        const found = mediaItems.find((m) => m.path === res.filePath);
        if (found?.duration) probedDurations.set(res.clipId, found.duration);
      }

      const timeline = useTimelineStore.getState();
      const targetTrackId = dedicatedTrack
        ? timeline.ensureTrack('audio', 'Voiceover')
        : timeline.tracks.find((t) => t.type === 'audio' && !t.locked)?.id ?? timeline.ensureTrack('audio', 'Voiceover');

      const planned = planSubtitleAudioTrack(activeCaptions, batch.items, {
        trackId: targetTrackId,
        syncMode,
        fitToSlot,
        probedDurations,
      });

      timeline.applySubtitleVoiceover(planned.audioClips, planned.subtitleUpdates, {
        enableDucking,
        muteVideoTracks: muteOriginalVideo,
      });

      const failed = batch.items.length - okItems.length;
      const summary = `Generated ${planned.audioClips.length} synced voiceover clip${planned.audioClips.length === 1 ? '' : 's'}${failed ? ` (${failed} failed)` : ''}.`;
      report(summary);
      onComplete?.();
    } catch (err) {
      report(err instanceof Error ? err.message : String(err));
    } finally {
      stopProgress();
      setBusy(false);
      setProgress(null);
    }
  };

  if (!captions.length) {
    return (
      <div className="empty-state-card">
        <div className="empty-state-icon">
          <Volume2 size={22} />
        </div>
        <h3>No subtitles yet</h3>
        <p className="muted">
          Transcribe Khmer or English audio first (or import an .srt file), then generate synced neural voiceover audio for every line here.
        </p>
      </div>
    );
  }

  return (
    <div className="studio-stack">
      <div className="studio-card">
        <div className="studio-card-head">
          <span>Voice & Delivery</span>
          <span className="studio-pill">{scope ?? `${activeCaptions.length} subtitles`}</span>
        </div>

        {hasSecondary && (
          <label className="studio-field" style={{ marginBottom: 10 }}>
            <span>Speak text from</span>
            <select
              className="design-select"
              value={textSource}
              onChange={(e) => setTextSource(e.target.value as 'primary' | 'secondary')}
            >
              <option value="primary">Primary subtitle line</option>
              <option value="secondary">Secondary translated line (AI Dubbing)</option>
            </select>
          </label>
        )}

        <div className="studio-grid-2">
          <label className="studio-field">
            <span>Language</span>
            <select className="design-select" value={language} onChange={(e) => changeLang(e.target.value as TtsLanguage)}>
              {LANGUAGES.map((code) => (
                <option key={code} value={code}>
                  {TTS_LANGUAGE_LABELS[code]}
                </option>
              ))}
            </select>
          </label>
          <label className="studio-field">
            <span>Neural voice</span>
            <select className="design-select" value={voiceId} onChange={(e) => setVoiceId(e.target.value)}>
              {voicesForLang.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {speakers.length > 0 && (
          <div className="speaker-voice-list">
            <small className="muted">Per-speaker voice assignment:</small>
            <div className="studio-grid-2">
              {speakers.map((sp) => (
                <label className="studio-field" key={sp}>
                  <span>Speaker {sp}</span>
                  <select
                    className="design-select"
                    value={speakerVoices[sp] ?? ''}
                    onChange={(e) => setSpeakerVoices((prev) => ({ ...prev, [sp]: e.target.value }))}
                  >
                    <option value="">Default ({voicesForLang.find((v) => v.id === voiceId)?.label ?? voiceId})</option>
                    {TTS_VOICES.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </div>
        )}

        <SliderInput label="Speed" value={speed} min={0.6} max={1.6} step={0.05} suffix="x" onChange={setSpeed} />
        <SliderInput label="Pitch" value={pitch} min={-6} max={6} step={1} suffix=" st" onChange={setPitch} />
      </div>

      <div className="studio-card">
        <div className="studio-card-head">
          <span>Timing & Mix</span>
        </div>
        <label className="studio-field" style={{ marginBottom: 10 }}>
          <span>Sync mode</span>
          <select
            className="design-select"
            value={syncMode}
            onChange={(e) => setSyncMode(e.target.value as SubtitleAudioSyncMode)}
          >
            <option value="match-timestamps">Match subtitle timestamps (keep video pacing)</option>
            <option value="retime-subtitles">Adjust subtitle durations to fit voiceover</option>
          </select>
        </label>
        <div className="studio-toggles">
          {syncMode === 'match-timestamps' && (
            <label className={`toggle-card ${fitToSlot ? 'checked' : ''}`}>
              <input type="checkbox" checked={fitToSlot} onChange={(e) => setFitToSlot(e.target.checked)} />
              <div className="toggle-copy">
                <strong>Auto-fit overflow speed (up to 1.4x)</strong>
                <span>Prevents spoken lines from overlapping the next subtitle.</span>
              </div>
            </label>
          )}
          <label className={`toggle-card ${dedicatedTrack ? 'checked' : ''}`}>
            <input type="checkbox" checked={dedicatedTrack} onChange={(e) => setDedicatedTrack(e.target.checked)} />
            <div className="toggle-copy">
              <strong>Dedicated Voiceover track</strong>
              <span>Links each generated audio clip to its subtitle via groupId.</span>
            </div>
          </label>
          <label className={`toggle-card ${enableDucking ? 'checked' : ''}`}>
            <input type="checkbox" checked={enableDucking} onChange={(e) => setEnableDucking(e.target.checked)} />
            <div className="toggle-copy">
              <strong>Auto-duck background music</strong>
              <span>Automatically lowers BGM tracks whenever voiceover speaks.</span>
            </div>
          </label>
          <label className={`toggle-card ${muteOriginalVideo ? 'checked' : ''}`}>
            <input type="checkbox" checked={muteOriginalVideo} onChange={(e) => setMuteOriginalVideo(e.target.checked)} />
            <div className="toggle-copy">
              <strong>Mute original video audio (Dubbing mode)</strong>
              <span>Replaces original speech with the newly synthesized voiceover.</span>
            </div>
          </label>
        </div>
      </div>

      {progress && (
        <div className="transcribe-progress-card">
          <div className="transcribe-progress-head">
            <span className="transcribe-progress-title">
              <Loader2 size={14} className="spin" />
              Synthesizing subtitle {progress.completed} of {progress.total}
            </span>
            <span className="timecode">{Math.round((progress.completed / Math.max(1, progress.total)) * 100)}%</span>
          </div>
          <div className="progress-track">
            <i style={{ width: `${Math.round((progress.completed / Math.max(1, progress.total)) * 100)}%` }} />
          </div>
        </div>
      )}

      {!onStatus && message && <p className="muted" role="status">{message}</p>}

      <div className="studio-primary-bar">
        <Button disabled={busy || previewing} onClick={() => void previewVoice()}>
          <Play size={13} />
          {previewing ? 'Loading…' : 'Preview Voice'}
        </Button>
        <Button variant="primary" className="studio-cta" disabled={busy || !activeCaptions.length} onClick={() => void generateAll()}>
          {busy ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
          {busy ? 'Generating…' : `Generate Audio (${activeCaptions.length})`}
        </Button>
      </div>
    </div>
  );
}
