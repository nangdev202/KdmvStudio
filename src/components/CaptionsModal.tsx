import { useState } from 'react';
import {
  AlertCircle,
  AudioLines,
  CheckCircle2,
  Clock,
  FileText,
  Film,
  Languages,
  Loader2,
  Mic,
  Palette,
  Sparkles,
  Volume2,
} from 'lucide-react';
import { Modal } from './ui/Modal';
import { Tabs } from './ui/Tabs';
import { PanelSection } from './ui/PanelSection';
import { SliderInput } from './ui/SliderInput';
import { EditTab } from './captions/EditTab';
import { TimingTab } from './captions/TimingTab';
import { StyleTab } from './captions/StyleTab';
import { TranslateTab } from './captions/TranslateTab';
import { SubtitleVoiceoverTab } from './captions/SubtitleVoiceoverTab';
import { ImportExport } from './captions/ImportExport';
import { isCaption, splitCaption } from '../utils/captionEdit';
import { applyPreset, captionPresets } from '../utils/captionPresets';
import type { CaptionLayout } from '../types/timeline';
import { Button } from './ui/Button';
import { useTimelineStore } from '../store/useTimelineStore';
import { useMediaStore } from '../store/useMediaStore';
import { readAudio, runAi } from '../utils/ai';
import { toLines, type Chunk, type Line } from '../utils/captions';
import type { TimelineClipState } from '../types/editor';
import type { AsrLanguageCode, WhisperModelSize } from '../types/captionsPipeline';
import { speedOf } from '../utils/trim';
import { isLocalPath, mediaKind } from '../utils/media';
import { segmentKhmerWords, segmentsToCaptions } from '../utils/khmerCaptions';
import { clipSpeech, scriptCaptions, speechRanges } from '../utils/scriptCaptions';

const ASR_LANGUAGES: Array<[AsrLanguageCode, string]> = [
  ['km', 'Khmer (ខ្មែរ)'],
  ['en', 'English'],
  ['auto', 'Auto-detect language'],
  ['th', 'Thai (ไทย)'],
  ['vi', 'Vietnamese (Tiếng Việt)'],
  ['zh', 'Chinese (中文)'],
  ['ja', 'Japanese (日本語)'],
  ['ko', 'Korean (한국어)'],
  ['fr', 'French (Français)'],
];

const WHISPER_MODELS: Array<[WhisperModelSize, string, string]> = [
  ['large-v3-turbo', 'Large v3 Turbo', 'Best speed & Khmer accuracy'],
  ['large-v3', 'Large v3', 'Highest Khmer accuracy (~3 GB)'],
  ['medium', 'Medium', 'Balanced (~1.5 GB)'],
  ['small', 'Small', 'Faster (~500 MB)'],
  ['base', 'Base', 'Fastest (~150 MB)'],
];

type CaptionsTabId = 'generate' | 'edit' | 'timing' | 'style' | 'translate' | 'voiceover';
type TranscribeStage = 'extract' | 'separate' | 'transcribe';

export function CaptionsModal({ onClose, initialTab }: { onClose: () => void; initialTab?: CaptionsTabId }) {
  const all = useTimelineStore((s) => s.clips);
  const clips = all.filter((c) => c.type !== 'text' && isLocalPath(c.src) && mediaKind(c.src) !== 'image' && !c.freeze && !c.reversed);
  const captions = all.filter(isCaption).sort((a, b) => a.startTime - b.startTime);
  const [tab, setTab] = useState<CaptionsTabId>(initialTab ?? (captions.length ? 'edit' : 'generate'));
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => {
    const id = useTimelineStore.getState().selectedClipId;
    return new Set(captions.filter((c) => c.id === id).map((c) => c.id));
  });
  const picked = captions.filter((c) => checked.has(c.id));
  const targets = new Set((picked.length ? picked : captions).map((c) => c.id));
  const scope = picked.length ? `${picked.length} checked caption${picked.length === 1 ? '' : 's'}` : `all ${captions.length} captions`;

  const [layout, setLayout] = useState<CaptionLayout>({ maxCharsPerLine: 32, maxLines: 2 });
  const [source, setSource] = useState('all');
  const [language, setLanguage] = useState<AsrLanguageCode>('km');
  const [model, setModel] = useState<'base' | 'small'>('base');
  const [whisperModel, setWhisperModel] = useState<WhisperModelSize>('large-v3-turbo');
  const [karaoke, setKaraoke] = useState(true);
  const [separateStems, setSeparateStems] = useState(false);
  const [engine, setEngine] = useState<'whisper' | 'builtin'>(window.kdmv ? 'whisper' : 'builtin');
  const useWhisper = Boolean(window.kdmv) && (engine === 'whisper' || (language !== 'en' && language !== 'km'));
  const [method, setMethod] = useState<'listen' | 'script'>('listen');
  const [script, setScript] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [statusKind, setStatusKind] = useState<'info' | 'success' | 'error'>('info');
  const [progress, setProgress] = useState<{ stage: TranscribeStage; percent: number; clipLabel?: string } | null>(null);
  const chosen = source === 'all' ? clips : clips.filter((c) => c.id === source);

  const report = (text: string, kind: 'info' | 'success' | 'error' = 'info') => {
    setStatus(text);
    setStatusKind(kind);
  };

  const transcribeWhisper = async (sources: TimelineClipState[]) => {
    const bridge = window.kdmv!;
    let clipLabel = '';
    const stop = bridge.onKhmerTranscribeProgress(({ stage, percent }) => {
      setProgress({ stage, percent: Math.round(percent), clipLabel });
      report(
        (clipLabel ? `${clipLabel} · ` : '') +
          (stage === 'extract'
            ? 'Extracting 16kHz audio…'
            : stage === 'separate'
            ? 'Separating vocals from background music…'
            : `Transcribing speech… ${Math.round(percent)}%`),
        'info'
      );
    });
    let added = 0;
    let stemsAdded = 0;
    const preset = captionPresets[karaoke ? 1 : 0];
    try {
      for (const [number, clip] of sources.entries()) {
        clipLabel = sources.length > 1 ? `Clip ${number + 1}/${sources.length}` : clip.name;
        setProgress({ stage: 'extract', percent: 10, clipLabel });
        const result = await bridge.transcribeKhmerKeepMix({
          clipId: clip.id,
          sourcePath: clip.src,
          language,
          model: whisperModel,
          preserveOriginalAudio: true,
          createAccompanimentTrack: separateStems,
        });
        if (!result.ok) throw new Error(result.error);
        const capLang = language === 'km' || language === 'en' ? language : 'auto';
        const made = segmentsToCaptions(clip, result.segments, undefined, capLang).flatMap((c) =>
          splitCaption(applyPreset(c, preset), layout)
        );
        if (made.length) useTimelineStore.getState().addCaptions(made, clip.startTime, clip.startTime + clip.duration);
        added += made.length;

        if (separateStems && result.stems?.accompanimentPath) {
          await useMediaStore.getState().importPaths([result.stems.accompanimentPath]);
          const bgmTrackId = useTimelineStore.getState().ensureTrack('audio', 'BGM Stem');
          useTimelineStore.getState().addClip({
            trackId: bgmTrackId,
            type: 'audio',
            src: result.stems.accompanimentPath,
            name: `${clip.name} (BGM)`,
            startTime: clip.startTime,
            duration: clip.duration,
            inPoint: clip.inPoint,
            outPoint: clip.outPoint,
            transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
            color: '#2F6F4E',
            audioRole: 'music',
          });
          useTimelineStore.getState().setAutoDucking({ enabled: true });
          stemsAdded++;
        }
      }
    } finally {
      stop();
    }
    return { added, stemsAdded };
  };

  const fromScript = async () => {
    const clip = chosen[0];
    setBusy(true);
    setProgress({ stage: 'extract', percent: 35, clipLabel: clip.name });
    report('Detecting speech pauses in audio…', 'info');
    try {
      const audio = await readAudio(clip.src, clip.inPoint, clip.duration * speedOf(clip));
      setProgress({ stage: 'transcribe', percent: 80, clipLabel: clip.name });
      const speech = clipSpeech(clip, speechRanges(audio));
      const made = scriptCaptions(clip, script, speech).flatMap((c) => splitCaption(applyPreset(c, captionPresets[0]), layout));
      useTimelineStore.getState().addCaptions(made, clip.startTime, clip.startTime + clip.duration);
      setTab('edit');
      report(
        `Added ${made.length} caption${made.length === 1 ? '' : 's'} from your script.${
          speech.length ? '' : ' No speech pauses detected, so captions were spaced evenly.'
        }`,
        'success'
      );
    } catch (error) {
      report(`Captions failed. ${error instanceof Error ? error.message : error}`, 'error');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const generate = async () => {
    const sources = chosen.length ? chosen : clips;
    setBusy(true);
    let added = 0;
    let stemsAdded = 0;
    try {
      if (useWhisper) {
        const res = await transcribeWhisper(sources);
        added = res.added;
        stemsAdded = res.stemsAdded;
      } else {
        const builtinLang = language === 'km' ? 'km' : 'en';
        for (const [number, clip] of sources.entries()) {
          const clipLabel = sources.length > 1 ? `Clip ${number + 1}/${sources.length}` : clip.name;
          setProgress({ stage: 'extract', percent: 20, clipLabel });
          report(`${clipLabel} · Reading audio…`, 'info');
          const speed = speedOf(clip);
          let audio: Float32Array;
          try {
            audio = await readAudio(clip.src, clip.inPoint, clip.duration * speed);
          } catch (error) {
            if (sources.length > 1) continue;
            throw error;
          }
          setProgress({ stage: 'transcribe', percent: 55, clipLabel });
          const chunks = await runAi<Chunk[]>({ task: 'transcribe', audio, model, language: builtinLang }, (text) =>
            report(`${clipLabel} · ${text}`, 'info')
          );
          const made = toLines(
            chunks,
            clip.duration * speed,
            builtinLang === 'km' ? { maxWords: 1, maxChars: 80 } : { maxChars: layout.maxCharsPerLine * layout.maxLines }
          ).flatMap((line) => splitCaption(toClip(clip, line, speed, builtinLang), layout));
          if (made.length) useTimelineStore.getState().addCaptions(made, clip.startTime, clip.startTime + clip.duration);
          added += made.length;
        }
      }
      if (added) {
        // Open the editable list immediately after generation. Users can
        // correct wording, split lines, set speakers, translate, and retime
        // without having to find the captions again on the timeline.
        setTab('edit');
        report(
          `Added ${added} caption${added === 1 ? '' : 's'}${stemsAdded ? ` + ${stemsAdded} BGM stem${stemsAdded === 1 ? '' : 's'}` : ''}. Edit them below or directly on the Captions timeline track.`,
          'success'
        );
      } else {
        report('No speech was detected in the selected clip.', 'info');
      }
    } catch (error) {
      report(`Transcription failed. ${error instanceof Error ? error.message : error}`, 'error');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const toClip = (clip: TimelineClipState, line: Line, speed: number, lang: 'en' | 'km'): TimelineClipState => {
    const startTime = clip.startTime + line.start / speed;
    const duration = Math.max(0.3, (line.end - line.start) / speed);
    const words = karaoke
      ? lang === 'km'
        ? segmentKhmerWords(line.text, startTime, startTime + duration)
        : line.words.map((w) => ({
            word: w.word,
            start: clip.startTime + w.start / speed,
            end: clip.startTime + w.end / speed,
          }))
      : undefined;
    const made: TimelineClipState = {
      id: crypto.randomUUID(),
      trackId: useTimelineStore.getState().ensureTrack('text', 'Captions'),
      type: 'text',
      src: '',
      name: line.text,
      startTime,
      duration,
      inPoint: 0,
      outPoint: duration,
      transform: { x: 0, y: 380, scale: 1, rotation: 0, opacity: 1 },
      color: '#B85D19',
      captionLanguage: lang,
      captionWords: words,
    };
    return applyPreset(made, captionPresets[karaoke ? 1 : 0]);
  };

  const resplit = () => {
    useTimelineStore.getState().editClips((list) => list.flatMap((c) => (targets.has(c.id) ? splitCaption(c, layout) : [c])));
    report(`Split ${scope} to ${layout.maxLines} line${layout.maxLines === 1 ? '' : 's'} of ${layout.maxCharsPerLine} characters.`, 'success');
  };

  const activeWhisperMeta = WHISPER_MODELS.find(([id]) => id === whisperModel);

  return (
    <Modal title="Captions & Khmer Transcribe Studio" onClose={onClose}>
      <div className="captions captions-studio">
        <div className="studio-tabs-bar">
          <Tabs
            variant="underline"
            value={tab}
            onChange={(next) => {
              setTab(next);
              setStatus('');
            }}
            items={[
              { id: 'generate', label: 'Transcribe', icon: <AudioLines size={13} /> },
              { id: 'edit', label: `Edit${captions.length ? ` (${captions.length})` : ''}`, icon: <FileText size={13} /> },
              { id: 'translate', label: 'Translate', icon: <Languages size={13} /> },
              { id: 'voiceover', label: 'Voiceover', icon: <Volume2 size={13} /> },
              { id: 'timing', label: 'Timing', icon: <Clock size={13} /> },
              { id: 'style', label: 'Style', icon: <Palette size={13} /> },
            ]}
          />
        </div>

        <div className="studio-body">
          {tab === 'generate' && (
            <>
              {clips.length === 0 ? (
                <div className="empty-state-card">
                  <div className="empty-state-icon">
                    <Film size={22} />
                  </div>
                  <h3>No video or audio on timeline</h3>
                  <p className="muted">
                    Import a video or audio clip and place it on the timeline to auto-transcribe Khmer or English subtitles, or import an existing .srt file below.
                  </p>
                  <div className="modal-actions">
                    <Button
                      variant="primary"
                      onClick={() => {
                        onClose();
                        void useMediaStore.getState().pickFiles();
                      }}
                    >
                      Import Media
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="studio-stack">
                  <div className="segmented-control" role="tablist" aria-label="Subtitle creation method">
                    <button
                      type="button"
                      className={method === 'listen' ? 'active' : ''}
                      onClick={() => {
                        setMethod('listen');
                        setStatus('');
                      }}
                    >
                      <Mic size={14} />
                      <span>Auto-Transcribe Audio</span>
                    </button>
                    <button
                      type="button"
                      className={method === 'script' ? 'active' : ''}
                      onClick={() => {
                        setMethod('script');
                        setStatus('');
                      }}
                    >
                      <FileText size={14} />
                      <span>Align From Script</span>
                    </button>
                  </div>

                  <div className="studio-card">
                    <div className="studio-card-head">
                      <span>Source & Language</span>
                      <span className="studio-pill">{clips.length} clip{clips.length === 1 ? '' : 's'} ready</span>
                    </div>
                    <div className="studio-grid-2">
                      <label className="studio-field">
                        <span>Target clip</span>
                        <select className="design-select" value={source} onChange={(e) => setSource(e.target.value)}>
                          <option value="all">All clips on timeline ({clips.length})</option>
                          {clips.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      {method === 'listen' ? (
                        <label className="studio-field">
                          <span>Spoken language</span>
                          <select className="design-select" value={language} onChange={(e) => setLanguage(e.target.value as AsrLanguageCode)}>
                            {ASR_LANGUAGES.map(([code, label]) => (
                              <option key={code} value={code}>
                                {label}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : (
                        <div className="studio-field">
                          <span>Alignment mode</span>
                          <div className="studio-static-value">Auto-sync lines to speech pauses</div>
                        </div>
                      )}
                    </div>
                  </div>

                  {method === 'script' ? (
                    <div className="studio-card">
                      <div className="studio-card-head">
                        <span>Transcript / Script</span>
                        <span className="muted">1 line = 1 caption</span>
                      </div>
                      <textarea
                        className="text-words studio-textarea"
                        rows={6}
                        value={script}
                        onChange={(e) => setScript(e.target.value)}
                        placeholder="សួស្តីអ្នកទាំងអស់គ្នា…&#10;Paste your Khmer or English script here. Each new line becomes a timed caption."
                      />
                      {chosen.length > 1 && (
                        <p className="studio-hint-warn">Choose a single clip above — script alignment applies to one clip at a time.</p>
                      )}
                    </div>
                  ) : (
                    <>
                      <div className="studio-card">
                        <div className="studio-card-head">
                          <span>Recognition Engine</span>
                          {useWhisper && <span className="studio-badge-accent">Local AI · Offline</span>}
                        </div>
                        <div className="studio-grid-2">
                          {window.kdmv && (language === 'km' || language === 'en') && (
                            <label className="studio-field">
                              <span>Engine</span>
                              <select className="design-select" value={engine} onChange={(e) => setEngine(e.target.value as 'whisper' | 'builtin')}>
                                <option value="whisper">Faster-Whisper (Best for Khmer)</option>
                                <option value="builtin">Built-in Browser Engine</option>
                              </select>
                            </label>
                          )}
                          {useWhisper ? (
                            <label className="studio-field">
                              <span>Whisper model</span>
                              <select
                                className="design-select"
                                value={whisperModel}
                                onChange={(e) => setWhisperModel(e.target.value as WhisperModelSize)}
                              >
                                {WHISPER_MODELS.map(([id, title, note]) => (
                                  <option key={id} value={id}>
                                    {title} — {note}
                                  </option>
                                ))}
                              </select>
                            </label>
                          ) : (
                            <label className="studio-field">
                              <span>Accuracy</span>
                              <select className="design-select" value={model} onChange={(e) => setModel(e.target.value as 'base' | 'small')}>
                                <option value="base">Faster (~210 MB)</option>
                                <option value="small">Better (~590 MB)</option>
                              </select>
                            </label>
                          )}
                        </div>
                        {useWhisper && activeWhisperMeta && (
                          <p className="studio-subnote">
                            Model <b>{activeWhisperMeta[1]}</b>: {activeWhisperMeta[2]}. Runs locally on your computer; downloaded once on first use.
                          </p>
                        )}
                      </div>

                      <div className="studio-toggles">
                        <label className={`toggle-card ${karaoke ? 'checked' : ''}`}>
                          <input type="checkbox" checked={karaoke} onChange={(e) => setKaraoke(e.target.checked)} />
                          <div className="toggle-copy">
                            <strong>Word-by-word Karaoke Highlight</strong>
                            <span>Segments Khmer & English phrases so each spoken word highlights in sync.</span>
                          </div>
                        </label>
                        {useWhisper && (
                          <label className={`toggle-card ${separateStems ? 'checked' : ''}`}>
                            <input type="checkbox" checked={separateStems} onChange={(e) => setSeparateStems(e.target.checked)} />
                            <div className="toggle-copy">
                              <strong>Separate Vocals & Keep BGM Stem</strong>
                              <span>Extracts background music onto a ducked audio track (uses Demucs if installed).</span>
                            </div>
                          </label>
                        )}
                      </div>
                    </>
                  )}

                  {busy && progress && (
                    <div className="transcribe-progress-card">
                      <div className="transcribe-progress-head">
                        <span className="transcribe-progress-title">
                          <Loader2 size={14} className="spin" />
                          {progress.clipLabel ? `${progress.clipLabel}` : 'Transcribing…'}
                        </span>
                        <span className="timecode">{progress.percent}%</span>
                      </div>
                      <div className="progress-track">
                        <i style={{ width: `${Math.max(6, progress.percent)}%` }} />
                      </div>
                      <div className="stage-pills">
                        <span className={progress.stage === 'extract' ? 'active' : 'done'}>1. Extract Audio</span>
                        {separateStems && (
                          <span className={progress.stage === 'separate' ? 'active' : progress.stage === 'transcribe' ? 'done' : ''}>
                            2. Vocal Isolation
                          </span>
                        )}
                        <span className={progress.stage === 'transcribe' ? 'active' : ''}>
                          {separateStems ? '3.' : '2.'} Transcribe Speech
                        </span>
                      </div>
                    </div>
                  )}

                  <div className="studio-primary-bar">
                    {method === 'script' ? (
                      <Button
                        variant="primary"
                        className="studio-cta"
                        disabled={busy || !script.trim() || chosen.length !== 1}
                        onClick={() => void fromScript()}
                      >
                        <Sparkles size={14} />
                        {busy ? 'Aligning Script…' : 'Create Timed Captions'}
                      </Button>
                    ) : (
                      <Button variant="primary" className="studio-cta" disabled={busy} onClick={() => void generate()}>
                        {busy ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
                        {busy ? 'Transcribing…' : language === 'km' ? 'Transcribe Khmer Subtitles' : 'Generate Subtitles'}
                      </Button>
                    )}
                    {captions.length > 0 && !busy && (
                      <Button onClick={() => setTab('voiceover')}>
                        <Volume2 size={14} /> Dub / Voiceover
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </>
          )}

          {tab === 'edit' && <EditTab captions={captions} checked={checked} setChecked={setChecked} targets={targets} scope={scope} onStatus={(t) => report(t, 'info')} />}
          {tab === 'translate' && <TranslateTab captions={captions} targets={targets} scope={scope} onStatus={(t) => report(t, t.toLowerCase().includes('fail') || t.toLowerCase().includes('could not') ? 'error' : 'success')} />}
          {tab === 'voiceover' && <SubtitleVoiceoverTab captions={captions} targets={targets} scope={scope} onStatus={(t) => report(t, t.toLowerCase().includes('fail') ? 'error' : 'info')} />}
          {tab === 'timing' && (
            <TimingTab captions={captions} targets={targets} scope={scope} onStatus={(t) => report(t, 'info')}>
              <PanelSection title="Line length">
                <SliderInput label="Characters per line" value={layout.maxCharsPerLine} min={16} max={60} onChange={(maxCharsPerLine) => setLayout({ ...layout, maxCharsPerLine })} />
                <SliderInput label="Lines per caption" value={layout.maxLines} min={1} max={2} onChange={(v) => setLayout({ ...layout, maxLines: v === 1 ? 1 : 2 })} />
                <p className="muted">Used for new captions. Long captions already made can be split now.</p>
                <Button disabled={!captions.length} onClick={resplit}>
                  Auto-split {scope}
                </Button>
              </PanelSection>
            </TimingTab>
          )}
          {tab === 'style' && <StyleTab captions={captions} targets={targets} scope={scope} onStatus={(t) => report(t, 'success')} />}

          {status && (
            <div className={`studio-status studio-status-${busy ? 'working' : statusKind}`} role="status">
              {busy ? (
                <Loader2 size={14} className="spin" />
              ) : statusKind === 'error' ? (
                <AlertCircle size={14} />
              ) : (
                <CheckCircle2 size={14} />
              )}
              <span>{status}</span>
            </div>
          )}
        </div>

        <footer className="studio-footer">
          <ImportExport layout={layout} onStatus={(t) => report(t, t.toLowerCase().includes('not') ? 'error' : 'success')} preset={captionPresets[0]} />
          <span className="muted timecode">{captions.length} subtitle{captions.length === 1 ? '' : 's'}</span>
        </footer>
      </div>
    </Modal>
  );
}
