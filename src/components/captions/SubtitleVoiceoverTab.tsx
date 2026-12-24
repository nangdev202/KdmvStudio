import { tr, trMessage, plural } from '../../i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Play, Sparkles, Volume2 } from 'lucide-react';
import { SliderInput } from '../ui/SliderInput';
import { Button } from '../ui/Button';
import { useTimelineStore } from '../../store/useTimelineStore';
import { useMediaStore } from '../../store/useMediaStore';
import {
  TTS_LANGUAGE_LABELS,
  TTS_VOICES,
  type DetectedGender,
  type SubtitleAudioSyncMode,
  type SubtitleTtsItem,
  type SubtitleTtsItemResult,
  type TtsLanguage,
  type TtsProviderId,
} from '../../types/audioGen';
import { useProjectStore } from '../../store/useProjectStore';
import type { TimelineClipState } from '../../types/editor';
import type { SpeakerVoiceProfile } from '../../types/audioGen';
import { NATURAL_SPEED, planSubtitleAudioTrack, type DurationFitMode } from '../../utils/subtitleAudio';
import { realign, spokenText, stampVoiceClips, voiceFor as settingsVoice, type DubSettings } from '../../utils/cueTiming';
import { effectiveSettings, projectKey, useDubSync } from '../../hooks/useDubSync';
import { DEFAULT_SPEAKER, dubCues, keptVoiceEnds } from '../../utils/dubbing';
import { duckingForTimeline, DEFAULT_DUCKING, unmarkedMusicIds } from '../../utils/audioDucking';
import { providerChain } from '../../utils/aiRouter';
import { speak } from '../../utils/speak';
import { isCaption } from '../../utils/captionEdit';
import { useAiStore } from '../../store/useAiStore';
import { useDubStore } from '../../store/useDubStore';
import { VoiceProviderSelect } from '../AiProviderControls';
import { AutoPipelineButton } from './AutoPipelineButton';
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

  const project = useProjectStore(projectKey);
  const chosen = useDubStore((s) => s.settings[project]);
  const detectedSpeakers = useDubStore((s) => s.detectedSpeakers[project]);
  const timelineClips = useTimelineStore((s) => s.clips);
  const settings = effectiveSettings(timelineClips, chosen);
  const { textSource, language, voiceId, speakerVoices, speed, pitch, fitMode, minSpeed, maxSpeed } = settings;
  const change = (patch: Partial<DubSettings>) => useDubStore.getState().setSettings(project, { ...settings, ...patch });
  const provider = useAiStore((s) => s.settings.voiceover);
  const speakerProfiles = useProjectStore(s => s.speakerVoiceProfiles);
  const setSpeakerProfile = useProjectStore(s => s.setSpeakerVoiceProfile);
  const [syncMode, setSyncMode] = useState<SubtitleAudioSyncMode>('match-timestamps');
  const [duckAmount, setDuckAmount] = useState(DEFAULT_DUCKING.amount);
  const [dedicatedTrack, setDedicatedTrack] = useState(true);
  const [enableDucking, setEnableDucking] = useState(true);
  const [muteOriginalVideo, setMuteOriginalVideo] = useState(false);
  const progress = useDubStore((s) => s.progress);
  const failed = useDubStore((s) => s.failed);
  const busy = progress !== null;
  const failedCaptions = activeCaptions.filter((c) => failed[c.id]);
  const hasUnlabelled = activeCaptions.some((c) => !c.speakerId);
  const usesVoxCpm = provider.startsWith('voxcpm2');
  // lines without a speaker label share one voice, which only VoxCPM2 needs to be told about
  const rows = usesVoxCpm && hasUnlabelled ? [...speakers, DEFAULT_SPEAKER] : speakers;
  const [previewing, setPreviewing] = useState(false);
  const [message, setMessage] = useState('');
  const [providerHealth, setProviderHealth] = useState('');
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  const voicesForLang = useMemo(() => TTS_VOICES.filter((v) => v.language === language), [language]);

  // the health check loads the model, so only ask when local VoxCPM2 is chosen
  useEffect(() => {
    setProviderHealth('');
    if (provider === 'voxcpm2_local' && window.kdmv?.ttsHealth) void window.kdmv.ttsHealth().then(h => setProviderHealth(h.ok ? `Local VoxCPM2 ready · ${h.device}` : `Local VoxCPM2 unavailable · ${h.error ?? 'weights or runtime missing'}`)).catch(()=>setProviderHealth('VoxCPM2 status unavailable.'));
  }, [provider]);

  useEffect(() => () => previewAudioRef.current?.pause(), []);

  const report = (text: string) => {
    setMessage(text);
    onStatus?.(text);
  };

  const changeLang = (next: TtsLanguage) => {
    const first = TTS_VOICES.find((v) => v.language === next);
    change({ language: next, ...(first ? { voiceId: first.id } : {}) });
  };

  const textFor = (c: TimelineClipState) => spokenText(c, textSource);
  const voiceFor = (c: TimelineClipState) => settingsVoice(c, settings);

  const sync = useDubSync();
  const staleCaptions = activeCaptions.filter((c) => sync.has(c.id));
  const retimable = activeCaptions.filter((c) => sync.get(c.id) !== 'content' && timelineClips.some((v) => v.id === `vo-${c.id}`));

  /** Places the audio already made against its cues again, as one undoable step. */
  const realignLines = (mode: 'fit' | 'ripple') => {
    const { clips, tracks, editClips } = useTimelineStore.getState();
    const { patches, aligned } = realign(clips.filter(isCaption), clips, {
      settings,
      profiles: useProjectStore.getState().speakerVoiceProfiles,
      provider,
      ids: new Set(activeCaptions.map((c) => c.id)),
      mode,
    });
    if (!aligned) return report('Nothing to re-align: every voiceover already sits in its cue.');
    if (clips.some((c) => patches.has(c.id) && tracks.find((t) => t.id === c.trackId)?.locked)) return report('Unlock the subtitle and voiceover tracks first.');
    editClips((list) => list.map((c) => (patches.has(c.id) ? { ...c, ...patches.get(c.id) } : c)));
    report(`Re-aligned ${aligned} voiceover clip${aligned === 1 ? '' : 's'}${mode === 'ripple' ? ' and moved the lines after' : ''}. Undo puts it back.`);
  };

  /** Gives the chosen lines one voice. It is stored on the captions, so it is saved and can be undone. */
  const assignVoice = (value: string) => {
    const everyone = [...new Set(captions.map((c) => c.speakerId).filter(Boolean))];
    let next: string | undefined = value === 'none' ? undefined : value;
    if (value === 'new') next = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].find((letter) => !everyone.includes(letter)) ?? `S${everyone.length + 1}`;
    const ids = new Set(activeCaptions.map((c) => c.id));
    useTimelineStore.getState().editClips((list) => list.map((c) => (ids.has(c.id) ? { ...c, speakerId: next } : c)));
  };

  /** Changing how a speaker sounds drops the sample their earlier lines were copied from. */
  const changeProfile = (speaker: string, patch: Partial<SpeakerVoiceProfile>) =>
    setSpeakerProfile(speaker, {
      mode: 'preset',
      voiceId: speakerVoices[speaker] || voiceId,
      ...speakerProfiles[speaker],
      referenceAudioPath: undefined,
      referenceTranscript: undefined,
      provider,
      ...patch,
    });

  const previewVoice = async () => {
    if (!window.kdmv) return report('Voice preview works only in the desktop app.');
    const sampleClip = activeCaptions.find((c) => textFor(c));
    const sampleText = sampleClip ? textFor(sampleClip).slice(0, 140) : language === 'km' ? 'សួស្តី! នេះជាសំឡេងសាកល្បង។' : 'Hello! This is a voiceover preview.';
    setPreviewing(true);
    report('Generating voice preview…');
    try {
      const { value: res } = await speak({
        mode: 'tts',
        text: sampleText,
        language,
        voiceId,
        provider,
        speed,
        pitchSemitones: pitch,
        voiceProfile: sampleClip?.speakerId ? speakerProfiles[sampleClip.speakerId] : undefined,
      });
      previewAudioRef.current?.pause();
      const audio = new Audio(mediaUrl(res.filePath!));
      previewAudioRef.current = audio;
      await audio.play();
      report('Playing voice preview.');
    } catch (err) {
      report(err instanceof Error ? err.message : String(err));
    } finally {
      setPreviewing(false);
    }
  };

  const generate = async (lines: TimelineClipState[]) => {
    const bridge = window.kdmv;
    if (!bridge) return report('Subtitle voiceover works only in the desktop app.');
    if (useDubStore.getState().progress) return;
    const cues = lines
      .map((c) => ({
        speaker: c.speakerId,
        item: {
          clipId: c.id,
          text: textFor(c),
          voiceId: voiceFor(c),
          language,
          speed,
          pitchSemitones: pitch,
          targetDurationMs: Math.round(c.duration*1000),
          fitMode,
        } satisfies SubtitleTtsItem,
      }))
      .filter((cue) => cue.item.text.length > 0);

    if (!cues.length) return report('No subtitle text found to speak.');

    const profiles = useProjectStore.getState().speakerVoiceProfiles;
    const unready = cues.find((cue) => {
      const profile = profiles[cue.speaker ?? DEFAULT_SPEAKER];
      return usesVoxCpm && profile?.mode === 'clone' && !profile.referenceAudioPath;
    });
    if (unready) return report('Choose the reference audio for every voice set to clone.');

    const job = useDubStore.getState();
    job.start(cues.length);
    report(`Synthesizing ${cues.length} subtitle${cues.length === 1 ? '' : 's'}…`);

    let results: SubtitleTtsItemResult[] = [];
    try {
      await useAiStore.getState().refresh();
      const ai = useAiStore.getState().settings;
      results = await dubCues(cues, {
        chain: providerChain('voiceover', { preferred: provider, allowCloudFallback: ai.allowCloudFallback, fallbackOrder: ai.voiceFallbackOrder }) as TtsProviderId[],
        profiles,
        generate: async (item) => {
          const project=useProjectStore.getState();const batch = await bridge.generateSubtitlesAudio({ items: [item],projectCacheId:project.filePath||project.title });
          return batch.items[0] ?? { clipId: item.clipId, ok: false, error: batch.error };
        },
        onProfile: setSpeakerProfile,
        onProgress: (completed, total) => {
          job.step(completed, total);
          report(`Synthesized subtitle ${completed} of ${total}…`);
        },
        isCancelled: () => useDubStore.getState().cancelled,
      });

      const okItems = results.filter((i) => i.ok && i.filePath);
      const firstError = results.find((i) => !i.ok)?.error;
      if (!okItems.length) {
        report(useDubStore.getState().cancelled ? 'Cancelled.' : firstError ?? 'Voice generation failed.');
        return;
      }
      await useMediaStore.getState().importPaths(okItems.map((i) => i.filePath!));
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

      // every line is planned against its neighbours, including the ones left as they are
      const { clips } = useTimelineStore.getState();
      const planned = planSubtitleAudioTrack(clips.filter(isCaption), okItems, {
        trackId: targetTrackId,
        syncMode,
        fitMode,
        minSpeed,
        maxSpeed,
        probedDurations,
        keptEnds: keptVoiceEnds(clips, new Set(okItems.map((i) => i.clipId))),
      });

      // stamped against the cues as they will be, since retiming changes their length
      const audioClips = stampVoiceClips(
        planned.audioClips,
        clips.filter(isCaption).map((c) => ({ ...c, ...planned.subtitleUpdates.get(c.id) })),
        new Map(okItems.map((i) => [i.clipId, i.durationSec ?? probedDurations.get(i.clipId) ?? 0]).filter(([, s]) => s) as [string, number][]),
        { settings, profiles: useProjectStore.getState().speakerVoiceProfiles, provider }
      );
      useTimelineStore.getState().applySubtitleVoiceover(audioClips, planned.subtitleUpdates, {
        enableDucking,
        muteVideoTracks: muteOriginalVideo,
      });
      if (enableDucking) {
        // music that was only recognised by its name is marked, so it stays ducked if renamed or moved
        const music = new Set(unmarkedMusicIds(useTimelineStore.getState().tracks, useTimelineStore.getState().clips));
        if (music.size) useTimelineStore.setState((s) => ({ clips: s.clips.map((c) => (music.has(c.id) ? { ...c, audioRole: 'music' as const } : c)) }));
        useTimelineStore.getState().setAutoDucking(duckingForTimeline({ amount: duckAmount }), false);
      }

      const fits = [...planned.fits.values()];
      const over = fits.filter((f) => f.overflowSec > 0.05).length;
      const trimmed = fits.filter((f) => f.trimmedSec > 0).length;
      const bad = results.length - okItems.length;
      report(
        `Generated ${planned.audioClips.length} voiceover clip${planned.audioClips.length === 1 ? '' : 's'}` +
          (trimmed ? `, ${trimmed} trimmed` : '') +
          (over ? `, ${over} still longer than the slot` : '') +
          (bad ? `. ${bad} failed: ${firstError}` : '') +
          (useDubStore.getState().cancelled ? '. Cancelled before the rest.' : '.')
      );
      // stay open when something failed, so it can be regenerated
      if (!bad && !useDubStore.getState().cancelled) onComplete?.();
    } catch (err) {
      report(err instanceof Error ? err.message : String(err));
    } finally {
      useDubStore.getState().finish(results);
    }
  };

  if (!captions.length) {
    return (
      <div className="studio-stack">
        <AutoPipelineButton />
        <div className="empty-state-card">
        <div className="empty-state-icon">
          <Volume2 size={22} />
        </div>
        <h3>{tr("No subtitles yet")}</h3>
        <p className="muted">
          {tr("Transcribe Khmer or English audio first (or import an .srt file), then generate synced neural voiceover audio for every line here.")}
        </p>
      </div>
      </div>
    );
  }

  return (
    <div className="studio-stack">
      <AutoPipelineButton />
      <div className="studio-card">
        <div className="studio-card-head">
          <span>{tr("Voice & Delivery")}</span>
          <span className="studio-pill">{trMessage(scope ?? `${activeCaptions.length} subtitles`)}</span>
        </div>

        {hasSecondary && (
          <label className="studio-field" style={{ marginBottom: 10 }}>
            <span>{tr("Speak text from")}</span>
            <select
              className="design-select"
              value={textSource}
              onChange={(e) => change({ textSource: e.target.value as 'primary' | 'secondary' })}
            >
              <option value="primary">{tr("Primary subtitle line")}</option>
              <option value="secondary">{tr("Secondary translated line (AI Dubbing)")}</option>
            </select>
          </label>
        )}

        <div className="studio-grid-2">
          <label className="studio-field">
            <span>{tr("TTS provider")}</span>
            <VoiceProviderSelect className="design-select" />
          </label>
          <label className="studio-field">
            <span>{tr("Language")}</span>
            <select className="design-select" value={language} onChange={(e) => changeLang(e.target.value as TtsLanguage)}>
              {LANGUAGES.map((code) => (
                <option key={code} value={code}>
                  {TTS_LANGUAGE_LABELS[code]}
                </option>
              ))}
            </select>
          </label>
          <label className="studio-field">
            <span>{tr("Neural voice")}</span>
            <select className="design-select" value={voiceId} onChange={(e) => change({ voiceId: e.target.value })}>
              {voicesForLang.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {providerHealth && <small className="muted">{providerHealth}</small>}

        <label className="studio-field" style={{ marginTop: 10 }}>
          <span>{tr("Assign a voice to")}{' '}{activeCaptions.length === 1 ? tr("this line") : `these ${activeCaptions.length} lines`}</span>
          <select className="design-select" value="" disabled={busy || !activeCaptions.length} onChange={(e) => assignVoice(e.target.value)}>
            <option value="">{tr("Choose…")}</option>
            {[...new Set(captions.map((c) => c.speakerId).filter((s): s is string => Boolean(s)))].sort().map((s) => (
              <option key={s} value={s}>{tr("Speaker")}{' '}{s}</option>
            ))}
            <option value="new">{tr("New voice")}</option>
            <option value="none">{tr("No speaker")}</option>
          </select>
        </label>

        {rows.length > 0 && (
          <div className="speaker-voice-list">
            <small className="muted">{tr("Per-speaker voice assignment:")}</small>
            <div className="studio-grid-2">
              {rows.map((sp) => {
                const profile = speakerProfiles[sp];
                const det = detectedSpeakers?.[sp];
                const clipSample = activeCaptions.find((c) => c.speakerId === sp && c.detectedGender);
                const detectedGender = det?.gender ?? clipSample?.detectedGender ?? 'unknown';
                const detectedConf = det?.confidence ?? clipSample?.genderConfidence ?? 0;
                const confBadge = detectedConf > 0 ? ` (${Math.round(detectedConf * 100)}%)` : '';
                const name = sp === DEFAULT_SPEAKER ? 'Lines without a speaker' : `Speaker ${sp}`;
                return (
                  <div className="studio-field" key={sp}>
                    <span>
                      {name}
                      {sp !== DEFAULT_SPEAKER && confBadge}
                      {det?.manualOverride ? ` · ${tr('Manual override')}` : ''}
                    </span>
                    {sp !== DEFAULT_SPEAKER && (
                      <>
                        <select
                          className="design-select"
                          aria-label={`${name} gender`}
                          value={detectedGender}
                          onChange={(e) => {
                            const nextGender = e.target.value as DetectedGender;
                            useDubStore.getState().overrideSpeakerGender(project, sp, { gender: nextGender });
                            const updatedVoice = useDubStore.getState().settings[project]?.speakerVoices[sp];
                            if (profile && updatedVoice) changeProfile(sp, { voiceId: updatedVoice, gender: nextGender, manualOverride: true });
                          }}
                        >
                          <option value="male">{tr('Male')}</option>
                          <option value="female">{tr('Female')}</option>
                          <option value="child">{tr('Child')}</option>
                          <option value="unknown">{tr('Unknown')}</option>
                        </select>
                        <select
                          className="design-select"
                          aria-label={`${name} voice`}
                          value={speakerVoices[sp] ?? ''}
                          onChange={(e) => {
                            useDubStore.getState().overrideSpeakerGender(project, sp, { voiceId: e.target.value });
                            if (profile) changeProfile(sp, { voiceId: e.target.value || voiceId });
                          }}
                        >
                          <option value="">{tr("Default (")}{voicesForLang.find((v) => v.id === voiceId)?.label ?? voiceId})</option>
                          {TTS_VOICES.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.label}
                            </option>
                          ))}
                        </select>
                      </>
                    )}
                    {usesVoxCpm && (
                      <>
                        <select
                          className="design-select"
                          aria-label={`${name} VoxCPM2 voice profile`}
                          value={profile?.mode ?? 'preset'}
                          onChange={(e) => {
                            const mode = e.target.value as 'preset' | 'design' | 'clone';
                            changeProfile(sp, { mode, designPrompt: mode === 'design' ? profile?.designPrompt || 'Warm, natural Khmer voice' : undefined });
                          }}
                        >
                          <option value="preset">{tr("VoxCPM2 default")}</option>
                          <option value="design">{tr("Voice design")}</option>
                          <option value="clone">{tr("Clone reference audio")}</option>
                        </select>
                        {profile?.mode === 'design' && (
                          <input
                            className="design-input"
                            aria-label={`${name} voice description`}
                            placeholder={tr("Warm, calm voice…")}
                            value={profile.designPrompt ?? ''}
                            onChange={(e) => changeProfile(sp, { designPrompt: e.target.value })}
                          />
                        )}
                        {profile?.mode === 'clone' && (
                          <Button
                            onClick={async () => {
                              const referenceAudioPath = await window.kdmv?.pickVoiceReference();
                              if (referenceAudioPath) changeProfile(sp, { referenceAudioPath });
                            }}
                          >
                            {profile.referenceAudioPath ? tr("Change reference audio") : tr("Choose reference audio")}
                          </Button>
                        )}
                        {profile?.mode !== 'clone' && profile?.referenceAudioPath && (
                          <Button onClick={() => changeProfile(sp, {})}>{tr("Reset voice sample")}</Button>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <SliderInput label={tr("Speed")} value={speed} min={0.6} max={1.6} step={0.05} suffix="x" onChange={(v) => change({ speed: v })} />
        <SliderInput label={tr("Pitch")} value={pitch} min={-6} max={6} step={1} suffix=" st" onChange={(v) => change({ pitch: v })} />
      </div>

      <div className="studio-card">
        <div className="studio-card-head">
          <span>{tr("Timing & Mix")}</span>
        </div>
        <label className="studio-field" style={{ marginBottom: 10 }}>
          <span>{tr("Sync mode")}</span>
          <select
            className="design-select"
            value={syncMode}
            onChange={(e) => setSyncMode(e.target.value as SubtitleAudioSyncMode)}
          >
            <option value="match-timestamps">{tr("Match subtitle timestamps (keep video pacing)")}</option>
            <option value="retime-subtitles">{tr("Adjust subtitle durations to fit voiceover")}</option>
          </select>
        </label>
        {syncMode === 'match-timestamps' && (
          <>
            <label className="studio-field" style={{ marginBottom: 10 }}>
              <span>{tr("Fit to subtitle duration")}</span>
              <select className="design-select" value={fitMode} onChange={(e) => change({ fitMode: e.target.value as DurationFitMode })}>
                <option value="pad-silence">{tr("Pad with silence (natural speed, may push later lines)")}</option>
                <option value="trim-soft">{tr("Trim softly (natural speed, fade out long lines)")}</option>
                <option value="tempo-stretch">{tr("Tempo stretch (within the speed limits)")}</option>
              </select>
            </label>
            {fitMode === 'tempo-stretch' && (
              <>
                <SliderInput label={tr("Slowest")} value={minSpeed} min={NATURAL_SPEED.min} max={1} step={0.05} suffix="x" onChange={(v) => change({ minSpeed: v })} />
                <SliderInput label={tr("Fastest")} value={maxSpeed} min={1} max={NATURAL_SPEED.max} step={0.05} suffix="x" onChange={(v) => change({ maxSpeed: v })} />
              </>
            )}
          </>
        )}
        <div className="studio-toggles">
          <label className={`toggle-card ${dedicatedTrack ? 'checked' : ''}`}>
            <input type="checkbox" checked={dedicatedTrack} onChange={(e) => setDedicatedTrack(e.target.checked)} />
            <div className="toggle-copy">
              <strong>{tr("Dedicated Voiceover track")}</strong>
              <span>{tr("Links each generated audio clip to its subtitle via groupId.")}</span>
            </div>
          </label>
          <label className={`toggle-card ${enableDucking ? 'checked' : ''}`}>
            <input type="checkbox" checked={enableDucking} onChange={(e) => setEnableDucking(e.target.checked)} />
            <div className="toggle-copy">
              <strong>{tr("Auto-duck background music")}</strong>
              <span>{tr("Automatically lowers BGM tracks whenever voiceover speaks.")}</span>
            </div>
          </label>
          <label className={`toggle-card ${muteOriginalVideo ? 'checked' : ''}`}>
            <input type="checkbox" checked={muteOriginalVideo} onChange={(e) => setMuteOriginalVideo(e.target.checked)} />
            <div className="toggle-copy">
              <strong>{tr("Mute original video audio (Dubbing mode)")}</strong>
              <span>{tr("Replaces original speech with the newly synthesized voiceover.")}</span>
            </div>
          </label>
        </div>
        {enableDucking && (
          <SliderInput label={tr("Music lowered by")} value={duckAmount} min={10} max={80} step={5} suffix="%" onChange={setDuckAmount} />
        )}
      </div>

      {failedCaptions.length > 0 && !busy && (
        <p className="muted" role="status">
          {failedCaptions.length}{' '}{tr("line")}{plural(failedCaptions.length)} {tr('failed:')} {trMessage(failed[failedCaptions[0].id])}
        </p>
      )}

      {progress && (
        <div className="transcribe-progress-card">
          <div className="transcribe-progress-head">
            <span className="transcribe-progress-title">
              <Loader2 size={14} className="spin" />
              {tr("Synthesizing subtitle")}{' '}{progress.completed}{' '}{tr("of")}{' '}{progress.total}
            </span>
            <span className="timecode">{Math.round((progress.completed / Math.max(1, progress.total)) * 100)}%</span>
          </div>
          <div className="progress-track">
            <i style={{ width: `${Math.round((progress.completed / Math.max(1, progress.total)) * 100)}%` }} />
          </div>
        </div>
      )}

      {!onStatus && message && <p className="muted" role="status">{trMessage(message)}</p>}

      <div className="studio-primary-bar">
        {busy && (
          <Button
            onClick={() => {
              useDubStore.getState().cancel();
              void window.kdmv?.cancelTts();
            }}
          >
            {tr("Cancel")}
          </Button>
        )}
        {!busy && failedCaptions.length > 0 && (
          <Button onClick={() => void generate(failedCaptions)}>{tr("Regenerate failed (")}{failedCaptions.length})</Button>
        )}
        {!busy && staleCaptions.length > 0 && (
          <Button onClick={() => void generate(staleCaptions)} title={tr("Lines whose text, voice or timing changed since they were spoken")}>
            {tr("Regenerate Stale Only (")}{staleCaptions.length})
          </Button>
        )}
        {!busy && retimable.length > 0 && (
          <>
            <Button onClick={() => realignLines('fit')} title={tr("Fit the audio already made to its cues again. Subtitles stay where they are.")}>
              {tr("Re-fit to cues")}
            </Button>
            <Button onClick={() => realignLines('ripple')} title={tr("Play at natural speed, resize each cue to its audio and move later lines. Video is not moved.")}>
              {tr("Ripple later lines")}
            </Button>
          </>
        )}
        <Button disabled={busy || previewing} onClick={() => void previewVoice()}>
          <Play size={13} />
          {previewing ? tr("Loading…") : tr("Preview Voice")}
        </Button>
        <Button disabled={busy || !activeCaptions.length} onClick={() => void generate(activeCaptions)}>
          {busy ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
          {busy ? tr("Generating…") : `${tr(activeCaptions.length < captions.length ? 'Generate Selected' : 'Generate Audio')} (${activeCaptions.length})`}
        </Button>
      </div>
    </div>
  );
}
