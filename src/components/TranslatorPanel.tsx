import { tr, trMessage, useLanguage } from '../i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Download,
  FileDown,
  FileText,
  FileUp,
  Languages,
  Loader2,
  Mic,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import { useMediaStore } from '../store/useMediaStore';
import { useSettingsStore } from '../store/useSettingsStore';
import { useTimelineStore } from '../store/useTimelineStore';
import { useProjectStore } from '../store/useProjectStore';
import { useTranslatorStore, type StatusFilter, type TranslatorTab } from '../store/useTranslatorStore';
import { attachSubtitleWriteback } from '../store/subtitleWriteback';
import { setSubtitlesShown } from '../store/subtitleVisibility';
import type { TranslatorSegment, TranslatorVideoMeta } from '../types/translator';
import { isLocalPath, mediaUrl } from '../utils/media';
import { generateSrtSubtitles, parseSrt } from '../utils/srtSubtitles';
import { useAiStore } from '../store/useAiStore';
import { PROVIDERS, providerChain, savedAiKeys, routeItems, runRoute } from '../utils/aiRouter';
import { translateCaptions } from '../utils/translate';
import { GEMINI_MODELS } from '../utils/aiCost';
import { KeyField } from './AiProviderControls';
import { useAutoPipeline, type PipelineRunOptions } from '../hooks/useAutoPipeline';
import { useAutoPipelineStore } from '../store/useAutoPipelineStore';
import type { PipelineCue, PipelineStage } from '../types/autoPipeline';
import type { TtsProviderId } from '../types/audioGen';
import { keepVoices } from '../utils/keepVoices';
import { onlinePatch, onlineRequest } from '../utils/onlineVoice';
import { slotVoices, VOICE_SLOTS, type VoiceSlot } from '../utils/voiceProfiles';

const onlineStop = { current: false, id: '' };

const PIPELINE_PERCENT: Record<PipelineStage, number> = { idle: 2, transcribing: 15, translating: 35, checking: 45, voicing: 45, inserting: 92, complete: 100, failed: 100, cancelled: 100 };
const CUE_STATUS = { pending: 'Transcribed', translated: 'Translated', voiced: 'Translated', inserted: 'OK', failed: 'error' } as const;

/** The pipeline's lines as the panel's subtitle list shows them. */
const asSegments = (cues: PipelineCue[]): TranslatorSegment[] =>
  cues.map((cue, index) => ({
    index: index + 1,
    startSec: cue.startSec,
    endSec: cue.endSec,
    originalText: cue.sourceText || cue.khmerText,
    khmerText: cue.khmerText,
    status: CUE_STATUS[cue.status],
    audioPath: cue.wavPath ?? null,
    audioDurationSec: cue.durationSec,
  }));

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

/** Tone and extra instructions from Settings, for the Gemini worker. */
function translationNote() {
  const { tone, instructions } = useAiStore.getState().settings.translation;
  return [tone === 'natural' ? '' : `Use a ${tone === 'formal' ? 'formal and polite' : 'casual spoken'} register.`, instructions].filter(Boolean).join(' ');
}

function voxcpmPayloadFields(settings: ReturnType<typeof useTranslatorStore.getState>['settings']) {
  const voiceStyleFallback =
    settings.khmerVoice === 'voxcpm2-male'
      ? 'A clear, natural male narrator voice'
      : settings.khmerVoice === 'voxcpm2-female'
      ? 'A clear, warm female narrator voice'
      : '';
  // Quality options live in Settings → Voice.
  const { cfgValue, normalize, denoise, retryBadcase } = useAiStore.getState().settings.voxcpm;
  return {
    voices: slotVoices('voxcpm2', settings.voiceRefs),
    voxcpmCfg: cfgValue,
    voxcpmNormalize: normalize,
    voxcpmDenoise: denoise,
    voxcpmRetry: retryBadcase,
    voxcpmModelPath: settings.voxcpmModelPath,
    voxcpmDevice: settings.voxcpmDevice,
    voxcpmRefWav: settings.voxcpmRefWav,
    voxcpmStylePrompt: settings.voxcpmStylePrompt.trim() || voiceStyleFallback,
    voxcpmSteps: settings.voxcpmSteps,
    voxcpmPythonPath: settings.voxcpmPythonPath,
  };
}

function fmtClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0
    ? `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function statusBucket(status: string): 'ok' | 'overflow' | 'error' | 'other' {
  const low = (status || '').toLowerCase();
  if (low === 'ok') return 'ok';
  if (low === 'overflow') return 'overflow';
  if (low === 'error') return 'error';
  return 'other';
}

attachSubtitleWriteback(useTimelineStore, useTranslatorStore);

/** Syncs Translator segments directly onto the Timeline's 'Khmer Subtitles' text track (live, zero duplicates). */
function syncTranslatorSubtitlesToTimeline(segments: TranslatorSegment[], force = false) {
  if (!force && !useSettingsStore.getState().autoSyncSubtitlesToTimeline) return;
  const tl = useTimelineStore.getState();
  const nonEmpty = segments.filter((s) => (s.khmerText.trim() || s.originalText.trim()).length > 0);
  if (!nonEmpty.length) {
    // Clear previous auto-synced translator subtitle clips when starting a fresh transcription
    useTimelineStore.setState((s) => ({
      clips: s.clips.filter((c) => !c.id.startsWith('vts-sub-')),
    }));
    return;
  }

  const textTrackId = tl.ensureTrack('text', 'Khmer Subtitles');
  const nextCaptionClips = nonEmpty.map((s) => {
    const dur = Math.max(0.2, Number((s.endSec - s.startSec).toFixed(3)));
    const hasKhmer = s.khmerText.trim().length > 0;
    return {
      id: `vts-sub-${s.index}`,
      trackId: textTrackId,
      type: 'text' as const,
      src: '',
      name: hasKhmer ? s.khmerText.trim() : s.originalText.trim(),
      secondaryText: hasKhmer ? s.originalText.trim() : undefined,
      captionLanguage: (hasKhmer ? 'km' : 'auto') as 'km' | 'auto',
      startTime: s.startSec,
      duration: dur,
      inPoint: 0,
      outPoint: dur,
      textStyle: {
        fontFamily: 'Kantumruy Pro' as const,
        fontSize: 38,
        color: '#F8FAFC',
        secondaryColor: '#00E0E8',
        stroke: 2,
        dropShadow: true,
        backgroundPill: true,
        animationIn: 'none' as const,
        animationOut: 'none' as const,
        animationLoop: 'none' as const,
        animationDuration: 0.25,
        karaoke: false,
        karaokeHighlight: false,
      },
      // counted from the middle of a 1080 frame: 380 is the caption line near the bottom
      transform: { x: 0, y: 380, scale: 1, rotation: 0, opacity: 1 },
      color: '#1e3a5f',
    };
  });

  useTimelineStore.setState((s) => {
    // A subtitle already on the timeline keeps the style and position it was given there.
    const placed = new Map(s.clips.filter((c) => c.id.startsWith('vts-sub-')).map((c) => [c.id, c]));
    return {
      clips: [
        ...s.clips.filter((c) => !c.id.startsWith('vts-sub-')),
        ...nextCaptionClips.map((next) => {
          const old = placed.get(next.id);
          return old ? { ...next, textStyle: old.textStyle, transform: old.transform, color: old.color } : next;
        }),
      ],
    };
  });
}

/** Shared event subscription & config hydration for the integrated Editor Translator. */
function useTranslatorBridge() {
  const {
    hydrateConfig,
    setProgress,
    appendLog,
    appendSegment,
    applyTranslations,
    updateSegmentDub,
  } = useTranslatorStore();

  useEffect(() => {
    void hydrateConfig();
  }, [hydrateConfig]);

  useEffect(() => {
    if (!window.kdmv?.onTranslatorEvent) return;
    return window.kdmv.onTranslatorEvent((evt) => {
      if (evt.type === 'progress') {
        setProgress(evt.percent, evt.message);
      } else if (evt.type === 'log') {
        appendLog(evt.level, evt.message);
      } else if (evt.type === 'segment') {
        appendSegment(evt.segment);
        syncTranslatorSubtitlesToTimeline(useTranslatorStore.getState().segments);
      } else if (evt.type === 'batch') {
        applyTranslations(evt.updates);
        syncTranslatorSubtitlesToTimeline(useTranslatorStore.getState().segments);
      } else if (evt.type === 'segment_dubbed') {
        updateSegmentDub(evt.index, {
          status: evt.status,
          audioPath: evt.audioPath || null,
          audioDurationSec: evt.audioDurationSec,
          appliedSpeed: evt.appliedSpeed,
        });
      }
    });
  }, [appendLog, appendSegment, applyTranslations, setProgress, updateSegmentDub]);
}

/** Left sidebar drawer for the integrated AI Khmer Translator inside Editor. */
export function TranslatorSidebar() {
  useTranslatorBridge();
  useLanguage((s) => s.language); // redraw when the language changes
  useEffect(() => { void useAiStore.getState().refresh(); }, []);
  const glossary = useProjectStore(s=>s.glossary);

  const {
    video,
    detectedLanguage,
    segments,
    settings,
    activeTab,
    busyAction,
    progress,
    statusMessage,
    setVideo,
    setDetectedLanguage,
    setExtractedAudioPath,
    setSegments,
    patchSettings,
    setActiveTab,
    setBusyAction,
    setProgress,
    appendLog,
  } = useTranslatorStore();

  const timelineClips = useTimelineStore((s) => s.clips);
  const selectedClipId = useTimelineStore((s) => s.selectedClipId);
  const [ffmpegInfo, setFfmpegInfo] = useState<{ installed: boolean; version?: string }>({ installed: false });
  const pipeline = useAutoPipeline();
  const cancelTranslate = useRef(false);

  const selectedTimelineVideo = useMemo(
    () => timelineClips.find((c) => c.id === selectedClipId && c.type === 'video' && isLocalPath(c.src)),
    [timelineClips, selectedClipId]
  );

  const refreshFfmpeg = () => {
    if (!window.kdmv?.ffmpegStatus) return;
    window.kdmv
      .ffmpegStatus()
      .then((res) => setFfmpegInfo({ installed: res.installed, version: res.version }))
      .catch(() => setFfmpegInfo({ installed: false }));
  };

  useEffect(() => {
    refreshFfmpeg();
  }, []);

  // Auto-detect first local video clip from timeline if no translator video is loaded yet
  const firstTimelineVideo = useMemo(
    () => timelineClips.find((c) => c.type === 'video' && isLocalPath(c.src)),
    [timelineClips]
  );

  const loadVideoFromPath = async (filePath: string, alsoAddToTimeline = false) => {
    if (!window.kdmv?.translatorRun) {
      appendLog('ERROR', 'Desktop bridge unavailable.');
      return;
    }
    try {
      setBusyAction('probe');
      setProgress(25, 'Probing video…');
      const meta = await window.kdmv.translatorRun<TranslatorVideoMeta>('probe', { filePath });
      setVideo(meta);
      setProgress(100, `Loaded: ${meta.fileName}`);
      appendLog(
        'SUCCESS',
        `Loaded '${meta.fileName}' (${meta.width}×${meta.height}, ${fmtClock(meta.durationSec)}).`
      );
      if (alsoAddToTimeline) {
        const mediaStore = useMediaStore.getState();
        await mediaStore.importPaths([meta.filePath]);
        const tl = useTimelineStore.getState();
        if (!tl.clips.some((c) => c.src === meta.filePath)) {
          const dur = meta.durationSec || 10;
          tl.addClip({
            trackId: 'video-1',
            type: 'video',
            src: meta.filePath,
            name: meta.fileName,
            startTime: 0,
            duration: dur,
            inPoint: 0,
            outPoint: dur,
            transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
            color: '#2b6570',
          });
        }
      }
    } catch (err) {
      appendLog('ERROR', `Failed to load video: ${(err as Error).message}`);
      setProgress(0, 'Import failed');
    } finally {
      setBusyAction(null);
    }
  };

  useEffect(() => {
    if (!video && firstTimelineVideo && !busyAction) {
      void loadVideoFromPath(firstTimelineVideo.src, false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstTimelineVideo?.src]);

  const handleImportVideo = async () => {
    if (!window.kdmv?.translatorPickVideo) return;
    const picked = await window.kdmv.translatorPickVideo();
    if (picked) await loadVideoFromPath(picked, true);
  };

  const hasVideo = Boolean(video);
  const translatedCount = useMemo(() => segments.filter((s) => s.khmerText.trim().length > 0).length, [segments]);
  const hasTranslated = translatedCount > 0;
  const dubbedCount = useMemo(() => segments.filter((s) => Boolean(s.audioPath)).length, [segments]);
  const hasDubbed = dubbedCount > 0;
  const redubNeededSegments = useMemo(
    () =>
      segments.filter((s) => {
        if (!s.khmerText.trim()) return false;
        const b = statusBucket(s.status);
        return !s.audioPath || b === 'overflow' || b === 'error' || s.status === 'Edited';
      }),
    [segments]
  );

  const handleTranscribe = async () => {
    if (!video || !window.kdmv?.translatorRun) {
      appendLog('WARN', 'Import a video first before transcribing.');
      return;
    }
    setSegments([]);
    syncTranslatorSubtitlesToTimeline([]);
    setDetectedLanguage(null);
    setBusyAction('transcribe');
    setProgress(2, 'Starting Whisper transcription…');
    try {
      const res = await window.kdmv.translatorRun<{
        canceled?: boolean;
        segments?: TranslatorSegment[];
        detectedLanguage?: string;
        extractedAudioPath?: string;
      }>('transcribe', {
        videoPath: video.filePath,
        modelSize: settings.asrModel,
        sourceLanguage: settings.sourceLanguage,
      });
      if (!res?.canceled) {
        if (res.detectedLanguage) setDetectedLanguage(res.detectedLanguage);
        if (res.extractedAudioPath) setExtractedAudioPath(res.extractedAudioPath);
        if (res.segments?.length) {
          setSegments(res.segments);
          syncTranslatorSubtitlesToTimeline(res.segments);
          setActiveTab('translate');
        }
      }
    } catch (err) {
      appendLog('ERROR', `Transcription failed: ${(err as Error).message}`);
      setProgress(0, 'Transcription failed');
    } finally {
      setBusyAction(null);
    }
  };

  /** Gemini runs in the Python worker with the custom prompt; the router falls back to the others. */
  const translateSegments = async (targets: TranslatorSegment[]): Promise<{ canceled?: boolean; translatedCount?: number }> => {
    await useAiStore.getState().refresh();
    const { settings: ai, keys } = useAiStore.getState();
    const chain = providerChain('translate', {
      preferred: ai.translate,
      allowCloudFallback: ai.allowCloudFallback,
      hasGeminiKey: keys.gemini.saved,
      aiKeys: savedAiKeys(keys),
    });
    let canceled = false;
    cancelTranslate.current = false;
    let failure = '';
    const { value } = await runRoute(
      chain,
      async (provider) => {
        // Say why the previous service was given up on, so a fallback is never silent.
        if (failure) appendLog('WARN', `${failure} Trying ${PROVIDERS[provider].label}…`);
        try {
          if (provider === 'gemini') {
            const res = await window.kdmv!.translatorRun<{ canceled?: boolean; translatedCount?: number }>('translate', {
              segments: targets,
              model: settings.geminiModel,
              batchSize: settings.batchSize,
              styleNote: translationNote(),
              glossary,
            });
            canceled = Boolean(res?.canceled);
            return res;
          }
          // Sent in parts, so finished lines show up at once and Cancel can stop between parts.
          const items = targets.map((s) => ({ id: String(s.index), text: s.originalText }));
          let count = 0;
          let firstError = '';
          for (let from = 0; from < items.length && !cancelTranslate.current; from += 40) {
            setProgress(Math.max(2, Math.round((from / items.length) * 100)), `Translating with ${PROVIDERS[provider].label}: ${from}/${items.length}…`);
            const { done, errors } = await translateCaptions(
              { items: items.slice(from, from + 40), sourceLang: 'auto', targetLang: 'km', geminiModel: settings.geminiModel, glossary },
              undefined,
              [provider]
            );
            useTranslatorStore.getState().applyTranslations([...done].map(([id, khmerText]) => ({ index: Number(id), khmerText })));
            count += done.size;
            firstError ||= errors.values().next().value ?? '';
            // A whole part failing means the service is not answering; do not send it the rest.
            if (!done.size) break;
          }
          canceled = cancelTranslate.current;
          if (!count && !canceled) throw new Error(firstError || 'Translation failed.');
          if (firstError) appendLog('WARN', `Translated ${count} of ${items.length} lines. ${firstError}`);
          setProgress(canceled ? 0 : 100, canceled ? 'Cancelled' : `Translation complete (${count}/${items.length} segments)`);
          return { translatedCount: count, canceled };
        } catch (error) {
          failure = `${PROVIDERS[provider].label}: ${(error as Error).message}`;
          throw error;
        }
      },
      () => canceled || cancelTranslate.current
    );
    return value;
  };

  const handleTranslate = async () => {
    if (!segments.length) {
      appendLog('WARN', 'Transcribe audio or import SRT first.');
      return;
    }
    if (!window.kdmv?.translatorRun) return;
    setBusyAction('translate');
    setProgress(2, 'Translating…');
    try {
      const res = await translateSegments(segments);
      if (!res?.canceled && (res?.translatedCount ?? 0) > 0) {
        setActiveTab('dub');
      }
    } catch (err) {
      appendLog('ERROR', `Translation failed: ${(err as Error).message}`);
      setProgress(0, 'Translation failed');
    } finally {
      setBusyAction(null);
    }
  };

  /** Online VoxCPM2 goes through the app's own speech service, a line at a time. Stops if the server keeps refusing. */
  const dubOnline = async (targets: TranslatorSegment[]): Promise<{ canceled?: boolean }> => {
    onlineStop.current = false;
    const lines = targets.filter((s) => s.khmerText.trim());
    let failed = 0;
    for (const [i, segment] of lines.entries()) {
      if (onlineStop.current) return { canceled: true };
      setProgress(Math.round((100 * i) / lines.length), `Online VoxCPM2: ${i + 1}/${lines.length}`);
      onlineStop.id = `translator-online-${segment.index}`;
      const result = await window.kdmv!.ttsSynthesize({ ...onlineRequest(segment, settings), requestId: onlineStop.id });
      if (onlineStop.current) return { canceled: true };
      useTranslatorStore.getState().updateSegmentDub(segment.index, onlinePatch(segment, result));
      failed = result.ok ? 0 : failed + 1;
      if (!result.ok) appendLog('ERROR', `Line #${segment.index}: ${result.error}`);
      if (failed >= 3) throw new Error('Online VoxCPM2 failed three lines in a row. Check the server in Settings → Voice.');
    }
    setProgress(100, `Online VoxCPM2: ${lines.length} line(s) done`);
    return {};
  };

  /** Lines VoxCPM2 cannot speak go to Edge TTS only when online fallback is allowed. */
  const dubSegments = async (targets: TranslatorSegment[]): Promise<{ canceled?: boolean }> => {
    const payload = (segments: TranslatorSegment[]) => ({
      segments,
      provider: settings.ttsProvider,
      voice: settings.khmerVoice,
      baseSpeed: settings.speechSpeed,
      ...voxcpmPayloadFields(settings),
      voices: slotVoices(settings.ttsProvider, settings.voiceRefs),
    });
    const run = (request: Record<string, unknown>) => window.kdmv!.translatorRun<{ canceled?: boolean }>('dub_all', request);
    if (settings.ttsProvider === 'voxcpm2_remote') return dubOnline(targets);
    if (settings.ttsProvider !== 'voxcpm2') return run(payload(targets));

    await useAiStore.getState().refresh();
    const chain = providerChain('voiceover', {
      preferred: 'voxcpm2_local',
      allowCloudFallback: useAiStore.getState().settings.allowCloudFallback,
    });
    const local = chain.filter((p) => p !== 'voxcpm2_remote');
    let canceled = false;
    const items = targets.map((segment) => ({ id: String(segment.index), segment }));
    const { errors } = await routeItems(local, items, async (provider, left) => {
      const segments = left.map((item) => item.segment);
      // after a cancel nothing more is sent
      if (canceled) return { done: new Map(left.map((item) => [item.id, true])) };
      let request: Record<string, unknown> = payload(segments);
      if (provider === 'edge_tts') {
        appendLog('WARN', `VoxCPM2 failed for ${segments.length} line(s). Using Edge TTS (online fallback is on).`);
        const voice = settings.khmerVoice === 'voxcpm2-female' ? 'km-KH-SreymomNeural' : 'km-KH-PisethNeural';
        request = { segments, provider: 'edge_tts', voice, voices: slotVoices('edge_tts'), baseSpeed: settings.speechSpeed };
      }
      canceled = Boolean((await run(request))?.canceled);
      const now = new Map(useTranslatorStore.getState().segments.map((s) => [String(s.index), s.status.toLowerCase()]));
      return { done: new Map(left.filter((item) => canceled || now.get(item.id) !== 'error').map((item) => [item.id, true])) };
    });
    if (errors.size) appendLog('ERROR', `Voice generation failed for ${errors.size} line(s).`);
    return { canceled };
  };

  const handleDubSegments = async (targetSegments: TranslatorSegment[], label: string) => {
    if (!targetSegments.length || !window.kdmv?.translatorRun) return;
    setBusyAction('dub_all');
    setProgress(2, label);
    try {
      // Subtitles go on the timeline first: voicing a long video can take hours.
      syncTranslatorSubtitlesToTimeline(useTranslatorStore.getState().segments, true);
      await dubSegments(targetSegments);
    } catch (err) {
      appendLog('ERROR', `Khmer voice generation failed: ${(err as Error).message}`);
      setProgress(0, 'TTS failed');
    } finally {
      setBusyAction(null);
    }
  };

  /** The original sound without its voices, or null when that is not wanted. Throws if it cannot be made. */
  const backgroundStem = async (filePath: string): Promise<string | null> => {
    if (!settings.keepBackground) return null;
    setProgress(3, 'Removing the original voices (keeping music and effects)…');
    const stop = window.kdmv!.onAudioCleanProgress(({ percent }) => setProgress(percent, 'Removing the original voices (keeping music and effects)…'));
    try {
      const res = await window.kdmv!.audioCleanRun({ mode: 'stems', source: filePath });
      const music = res.ok ? res.files?.find((f) => f.role === 'music') : undefined;
      if (!music) throw new Error(res.error || 'Voice removal failed.');
      return music.path;
    } finally {
      stop();
    }
  };

  /** Gives each line the male or female profile, by the pitch of the voice speaking it in the video. */
  const handleDetectVoices = async () => {
    if (!video || !segments.length || !window.kdmv?.translatorRun) return;
    setBusyAction('detect_voices');
    setProgress(3, 'Listening for male and female voices…');
    try {
      // voices without music are judged far better; without the voice remover the video itself is used
      const stems = await window.kdmv.audioCleanRun({ mode: 'stems', source: video.filePath });
      const audioPath = (stems.ok && stems.files?.find((f) => f.role === 'vocals')?.path) || video.filePath;
      const res = await window.kdmv.translatorRun<{ canceled?: boolean; speakers?: Array<{ index: number; speaker: VoiceSlot }> }>(
        'detect_voices', { segments: useTranslatorStore.getState().segments, audioPath });
      if (res.speakers) {
        useTranslatorStore.getState().applySpeakers(res.speakers);
        const women = res.speakers.filter((s) => s.speaker === 'female').length;
        appendLog('SUCCESS', `Voices matched: ${res.speakers.length - women} male, ${women} female line(s). Check them, then generate the voice again.`);
      }
    } catch (err) {
      appendLog('ERROR', `Voice matching failed: ${(err as Error).message}`);
    } finally {
      setBusyAction(null);
    }
  };

  /** A music track already on the timeline follows the slider, so it can be heard while adjusting. */
  const handleMusicVolume = (musicVolume: number) => {
    patchSettings({ musicVolume });
    const timeline = useTimelineStore.getState();
    timeline.clips
      .filter((c) => c.type === 'audio' && c.name.endsWith('(Music & Effects)'))
      .forEach((c) => timeline.previewProperties(c.id, { volume: musicVolume }));
  };

  const handleApplyToTimeline = async () => {
    if (!video) {
      appendLog('WARN', 'Import a video first.');
      return;
    }
    let musicPath: string | null = null;
    if (settings.keepBackground) {
      setBusyAction('mix_audio');
      try {
        musicPath = await backgroundStem(video.filePath);
      } catch (err) {
        appendLog('ERROR', `Nothing was applied: ${(err as Error).message}`);
        setBusyAction(null);
        return;
      }
      setBusyAction(null);
    }

    let mixedAudioPath: string | null = null;
    if (hasDubbed && window.kdmv?.translatorRun) {
      setBusyAction('mix_audio');
      try {
        const mixed = await window.kdmv.translatorRun<{ audioPath?: string }>('mix_audio', {
          segments,
          totalDurationSec: video.durationSec || 10,
        });
        mixedAudioPath = mixed?.audioPath ?? null;
      } catch (err) {
        appendLog('WARN', `Could not mix dubbed audio (${(err as Error).message}); applying captions.`);
      } finally {
        setBusyAction(null);
      }
    }

    const mediaStore = useMediaStore.getState();
    const timeline = useTimelineStore.getState();
    await mediaStore.importPaths([video.filePath, ...(mixedAudioPath ? [mixedAudioPath] : []), ...(musicPath ? [musicPath] : [])]);
    // Applying again replaces the earlier tracks instead of playing on top of them.
    timeline.editClips((list) => list.filter((c) => !(c.type === 'audio' && (
      (mixedAudioPath && c.name.endsWith('(Khmer Dub)')) || c.name.endsWith('(Music & Effects)')))));
    const title = video.fileName.replace(/\.[^.]+$/, '');

    const videoDur = video.durationSec || 10;
    // Timeline volume runs from 0 to 1 (100%), the same scale as the background setting.
    const background = musicPath || settings.muteOriginalAudio ? 0 : settings.bgAudioVolume;
    const existingVideo = timeline.clips.find((c) => c.src === video.filePath && c.type === 'video');
    // Sound that was split off the video is what plays, so the setting goes there.
    const splitAudio = timeline.clips.filter((c) => c.src === video.filePath && c.type === 'audio');
    if (splitAudio.length) {
      for (const clip of splitAudio) timeline.updateProperties(clip.id, { volume: background });
    } else if (existingVideo) {
      timeline.updateProperties(existingVideo.id, { volume: background });
    } else {
      timeline.addClip({
        trackId: 'video-1',
        type: 'video',
        src: video.filePath,
        name: video.fileName,
        startTime: 0,
        duration: videoDur,
        inPoint: 0,
        outPoint: videoDur,
        volume: background,
        transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
        color: '#2b6570',
      });
    }

    if (mixedAudioPath) {
      timeline.addClip({
        trackId: 'audio-1',
        type: 'audio',
        src: mixedAudioPath,
        name: `${title} (Khmer Dub)`,
        startTime: 0,
        duration: videoDur,
        inPoint: 0,
        outPoint: videoDur,
        volume: 1,
        audioRole: 'dialogue',
        transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
        color: '#0e7490',
      });
    }

    if (musicPath) {
      timeline.addClip({
        trackId: timeline.ensureTrack('audio', 'Music & Effects'),
        type: 'audio',
        src: musicPath,
        name: `${title} (Music & Effects)`,
        startTime: 0,
        duration: videoDur,
        inPoint: 0,
        outPoint: videoDur,
        volume: settings.musicVolume ?? 1,
        audioRole: 'music',
        transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
        color: '#5b4a8a',
      });
    }

    if (segments.length) {
      syncTranslatorSubtitlesToTimeline(segments, true);
    }

    appendLog('SUCCESS', 'Applied Khmer dub track & subtitles onto the Timeline!');
  };

  const handleExportMp4 = async () => {
    if (!video || !hasDubbed || !window.kdmv?.translatorPickExportPath || !window.kdmv?.translatorRun) {
      appendLog('WARN', 'Generate Khmer voice clips before exporting MP4.');
      return;
    }
    const stem = video.fileName.replace(/\.[^.]+$/, '');
    const outputPath = await window.kdmv.translatorPickExportPath(`${stem}_khmer_dub.mp4`);
    if (!outputPath) return;

    setBusyAction('export');
    setProgress(2, 'Exporting dubbed MP4…');
    try {
      const backgroundAudioPath = await backgroundStem(video.filePath);
      const res = await window.kdmv.translatorRun<{ canceled?: boolean; outputPath?: string }>('export', {
        backgroundAudioPath,
        musicVolume: settings.musicVolume ?? 1,
        video,
        segments,
        outputPath,
        bgAudioVolume: settings.bgAudioVolume,
        muteOriginalAudio: settings.muteOriginalAudio,
        burnSubtitles: settings.burnSubtitles,
      });
      if (!res?.canceled && res?.outputPath) {
        window.kdmv.openExportFolder(res.outputPath).catch(() => {});
      }
    } catch (err) {
      appendLog('ERROR', `Export failed: ${(err as Error).message}`);
      setProgress(0, 'Export failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleImportSrt = async () => {
    if (!window.kdmv?.translatorImportSrt) return;
    const picked = await window.kdmv.translatorImportSrt();
    if (!picked) return;
    const cues = parseSrt(picked.content);
    if (!cues.length) {
      appendLog('WARN', `No valid cues found in '${picked.fileName}'.`);
      return;
    }
    const imported = cues.map((c, idx) => ({
      index: idx + 1,
      startSec: Number(c.start.toFixed(3)),
      endSec: Number(c.end.toFixed(3)),
      originalText: c.secondaryText ? c.secondaryText : c.text,
      // A Khmer-only file is a finished translation, not source text waiting to be translated.
      khmerText: c.secondaryText || /[\u1780-\u17FF]/.test(c.text) ? c.text : '',
      status: 'Imported',
      audioPath: null,
    }));
    setSegments(imported);
    syncTranslatorSubtitlesToTimeline(imported);
    appendLog('SUCCESS', `Imported ${cues.length} subtitle cue(s) from '${picked.fileName}' and added to Timeline.`);
  };

  const handleExportSrt = async () => {
    if (!segments.length || !window.kdmv?.translatorExportSrt) return;
    const preferKhmer = hasTranslated;
    const srtContent = generateSrtSubtitles(
      segments.map((s) => ({
        startTime: s.startSec,
        duration: Math.max(0.1, s.endSec - s.startSec),
        name: (preferKhmer && s.khmerText.trim() ? s.khmerText : s.originalText).trim(),
      }))
    );
    const stem = video ? video.fileName.replace(/\.[^.]+$/, '') : 'subtitles';
    const res = await window.kdmv.translatorExportSrt({
      content: srtContent,
      defaultName: `${stem}_${preferKhmer ? 'khmer' : 'original'}.srt`,
    });
    if (res?.ok && res.filePath) appendLog('SUCCESS', `Exported SRT to '${res.filePath}'.`);
  };

  const handleAutoAll = async (onlyFailed = false) => {
    if (!video || !window.kdmv?.transcribeKhmerKeepMix) {
      appendLog('WARN', 'Import a video first. Auto Caption & Dubbing needs the desktop media services.');
      return;
    }
    if (!onlyFailed && !window.confirm(tr('Run Auto Caption & Dub? It transcribes, translates and voices the video again and can take hours. Voices you already have stay until new ones are made.'))) return;
    await useAiStore.getState().refresh();
    const appProvider = useAiStore.getState().settings.voiceover;
    const local = settings.ttsProvider === 'voxcpm2';
    const provider = settings.ttsProvider === 'voxcpm2_remote' ? 'voxcpm2_remote'
      : local ? (appProvider === 'edge_tts' ? 'voxcpm2_local' : appProvider) : 'edge_tts';
    const onTimeline = useTimelineStore.getState().clips.find((c) => c.type === 'video' && c.src === video.filePath);
    const duration = video.durationSec || 10;
    const options: PipelineRunOptions = {
      qcAutoFix: true,
      onlyFailed,
      // a video that is not on the timeline is heard from its start
      source: onTimeline ?? {
        id: 'translator-source', trackId: '', type: 'video', src: video.filePath, name: video.fileName, startTime: 0,
        duration, inPoint: 0, outPoint: duration, transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, color: '#2b6570',
      },
      sourceLanguage: (settings.sourceLanguage || 'auto') as import('../types/captionsPipeline').AsrLanguageCode,
      asrModel: settings.asrModel as import('../types/captionsPipeline').WhisperModelSize,
      provider,
      voiceId: provider === 'edge_tts' ? (settings.khmerVoice === 'voxcpm2-female' || settings.khmerVoice === 'km-KH-SreymomNeural' ? 'km-KH-SreymomNeural' : 'km-KH-PisethNeural') : settings.khmerVoice,
      speed: settings.speechSpeed,
      // the panel's own ids, so editing a line here later replaces its caption instead of adding one
      cueId: (index) => `vts-sub-${index}`,
      onDetectedLanguage: setDetectedLanguage,
    };
    const before = useTranslatorStore.getState().segments;
    const follow = useAutoPipelineStore.subscribe((state) => {
      const cues = state.cache[state.key] ?? [];
      if (cues.length) setSegments(keepVoices(asSegments(cues), before));
      const voiced = cues.filter((c) => c.wavPath).length;
      const percent = PIPELINE_PERCENT[state.stage] + (state.stage === 'voicing' ? Math.round((45 * voiced) / Math.max(1, cues.length)) : 0);
      setProgress(percent, state.paused ? 'Paused after the current step.' : state.message);
    });
    setBusyAction('auto');
    try {
      await (onlyFailed ? pipeline.retryFailed(options) : pipeline.start(options));
      const done = useAutoPipelineStore.getState();
      appendLog(done.stage === 'complete' ? 'SUCCESS' : done.stage === 'cancelled' ? 'WARN' : 'ERROR', done.message);
    } finally {
      follow();
      setBusyAction(null);
    }
  };

  const handleCancel = async () => {
    if (pipeline.running) return pipeline.cancel();
    onlineStop.current = true;
    if (onlineStop.id) void window.kdmv?.ttsCancel(onlineStop.id);
    if (!window.kdmv?.translatorCancel) return;
    cancelTranslate.current = true;
    // voice removal is a separate job from the translator's
    void window.kdmv.audioCleanCancel?.();
    await window.kdmv.translatorCancel();
    setBusyAction(null);
  };
  const isBusy = Boolean(busyAction);
  const voices = VOICES_BY_PROVIDER[settings.ttsProvider] ?? VOICES_BY_PROVIDER.edge_tts;

  return (
    <div className="ed-tr-sidebar">
      {/* Compact Media + FFmpeg Pill */}
      <div className="vts-media-pill">
        <div className="vts-media-pill-top">
          <div className="vts-media-title" title={video?.filePath ?? ''}>
            {video ? video.fileName : tr("No video selected")}
          </div>
          <div style={{ display: 'flex', gap: 4 }}>
            {selectedTimelineVideo && selectedTimelineVideo.src !== video?.filePath && (
              <button
                className="vts-ghost-sm"
                onClick={() => void loadVideoFromPath(selectedTimelineVideo.src, false)}
                disabled={isBusy}
                title={`Load selected timeline clip: ${selectedTimelineVideo.name}`}
              >
                {tr("Use Selected")}
              </button>
            )}
            <button className="vts-ghost-sm" onClick={() => void handleImportVideo()} disabled={isBusy}>
              <Upload size={12} /> {video ? tr("Change") : tr("Import")}
            </button>
          </div>
        </div>
        <div className="vts-media-meta">
          {video ? (
            <>
              <span>{video.width}×{video.height}</span>
              <span>•</span>
              <span>{fmtClock(video.durationSec)}</span>
              {detectedLanguage && <span className="vts-lang-badge">{detectedLanguage.toUpperCase()}</span>}
            </>
          ) : (
            <span className="muted">{tr("Import a video or add one to timeline")}</span>
          )}
          <button
            type="button"
            className={`ed-ff-badge ${ffmpegInfo.installed ? 'ok' : 'warn'}`}
            onClick={refreshFfmpeg}
            title={tr("Click to re-check FFmpeg")}
          >
            {ffmpegInfo.installed ? `FFmpeg ${ffmpegInfo.version ?? ''}` : tr("FFmpeg?")}
          </button>
        </div>
        <button
          className="ed-auto-pipeline-btn"
          onClick={() => void handleAutoAll()}
          disabled={!hasVideo || isBusy || pipeline.running}
          title={tr("Transcribes, translates with the project glossary, voices each cue, then inserts captions and VO atomically")}
        >
          {busyAction === 'auto' ? <Loader2 size={13} className="spin" /> : <Wand2 size={13} />}
          {busyAction === 'auto' ? tr("Running Auto Caption & Dubbing…") : tr("Auto Caption & Dub")}
        </button>
        {!pipeline.running && pipeline.failedCount > 0 && (
          <button className="vts-btn-secondary" disabled={!hasVideo || isBusy} onClick={() => void handleAutoAll(true)}>
            {tr("Retry Failed (")}{pipeline.failedCount})
          </button>
        )}
      </div>

      {/* Progress / Cancel strip */}
      {(isBusy || progress > 0) && (
        <div className="ed-tr-progress">
          <div className="ed-tr-progress-row">
            <span>{trMessage(statusMessage)}</span>
            <b>{progress}%</b>
          </div>
          <div className="vts-progress-track">
            <div className="vts-progress-fill" style={{ width: `${progress}%` }} />
          </div>
          {isBusy && (
            <div className="ed-tr-progress-actions">
              {busyAction==='auto'&&<button className="vts-btn-secondary" onClick={pipeline.paused?pipeline.resume:pipeline.pause}>{pipeline.paused?tr("Resume"):tr("Pause")}</button>}
              <button className="vts-btn-danger" onClick={() => void handleCancel()}><Square size={12} />{' '}{tr("Cancel Task")}</button>
            </div>
          )}
          {pipeline.cues.length>0&&(busyAction==='auto'||['failed','complete','cancelled'].includes(pipeline.stage))&&<div className="ed-auto-cue-status">{pipeline.cues.map((cue,index)=><div key={cue.cueId}><span>{index+1}. {cue.khmerText||cue.sourceText}</span><b className={cue.status==='failed'?'error':''}>{tr(cue.status)}{cue.error?`: ${cue.error}`:''}</b></div>)}</div>}
        </div>
      )}

      {/* 3-Tab Pipeline Controls */}
      <div className="vts-tabs" role="tablist">
        {(
          [
            { id: 'transcribe', label: tr("Transcribe"), icon: Mic },
            { id: 'translate', label: tr("Translate"), icon: Languages },
            { id: 'dub', label: tr("Dub"), icon: Sparkles },
          ] as Array<{ id: TranslatorTab; label: string; icon: React.ElementType }>
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            role="tab"
            aria-selected={activeTab === id}
            className={`vts-tab ${activeTab === id ? 'active' : ''}`}
            onClick={() => setActiveTab(id)}
          >
            <Icon size={13} /> {tr(label)}
          </button>
        ))}
      </div>

      <div className="vts-tab-body">
        {activeTab === 'transcribe' && (
          <div className="vts-stack">
            <div className="vts-card">
              <h4>{tr("1. Whisper Speech-to-Text")}</h4>
              <label className="vts-field">
                <span>{tr("Model")}</span>
                <select
                  value={settings.asrModel}
                  onChange={(e) => patchSettings({ asrModel: e.target.value as import('../types/translator').TranslatorSettings['asrModel'] })}
                  disabled={isBusy}
                >
                  <option value="tiny">{tr("tiny — Ultra Fast (~6×)")}</option>
                  <option value="base">{tr("base — Fast (~3×)")}</option>
                  <option value="small">{tr("small — Balanced")}</option>
                  <option value="medium">{tr("medium — Higher Accuracy")}</option>
                  <option value="large-v3-turbo">{tr("large-v3-turbo — Accurate and fast (1.6 GB)")}</option>
                  <option value="large-v3">{tr("large-v3 — Highest Accuracy (3 GB)")}</option>
                </select>
              </label>
              <label className="vts-field">
                <span>{tr("Language")}</span>
                <select
                  value={settings.sourceLanguage}
                  onChange={(e) => patchSettings({ sourceLanguage: e.target.value })}
                  disabled={isBusy}
                >
                  <option value="auto">{tr("Auto-detect")}</option>
                  <option value="en">{tr("English")}</option>
                  <option value="zh">{tr("Chinese")}</option>
                  <option value="th">{tr("Thai")}</option>
                  <option value="vi">{tr("Vietnamese")}</option>
                  <option value="ja">{tr("Japanese")}</option>
                  <option value="ko">{tr("Korean")}</option>
                  <option value="km">{tr("Khmer")}</option>
                </select>
              </label>
              <button className="vts-btn-primary" onClick={() => void handleTranscribe()} disabled={!hasVideo || isBusy}>
                {busyAction === 'transcribe' ? <Loader2 size={14} className="spin" /> : <Mic size={14} />}
                {busyAction === 'transcribe' ? tr("Transcribing…") : tr("Transcribe Audio")}
              </button>
            </div>

            <div className="vts-card">
              <h4>{tr("SRT Subtitles")}</h4>
              <div className="vts-row-2">
                <button className="vts-btn-secondary" onClick={() => void handleImportSrt()} disabled={isBusy}>
                  <FileUp size={13} />{' '}{tr("Import")}
                </button>
                <button className="vts-btn-secondary" onClick={() => void handleExportSrt()} disabled={!segments.length || isBusy}>
                  <FileDown size={13} />{' '}{tr("Export")}
                </button>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'translate' && (
          <div className="vts-stack">
            <div className="vts-card">
              <h4>{tr("2. AI Khmer Translation")}</h4>
              <KeyField provider="gemini" label={tr("Gemini API Key")} disabled={isBusy} />
              <div className="vts-row-2 vts-model-row">
                <label className="vts-field">
                  <span>{tr("Gemini model")}</span>
                  <select
                    value={settings.geminiModel}
                    onChange={(e) => patchSettings({ geminiModel: e.target.value })}
                    disabled={isBusy}
                  >
                    {GEMINI_MODELS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="vts-field">
                  <span>{tr("Batch")}</span>
                  <input
                    type="number"
                    min={5}
                    max={40}
                    value={settings.batchSize}
                    onChange={(e) => patchSettings({ batchSize: Math.max(1, Math.min(50, Number(e.target.value) || 15)) })}
                    disabled={isBusy}
                  />
                </label>
              </div>
              <button className="vts-btn-primary" onClick={() => void handleTranslate()} disabled={!segments.length || isBusy}>
                {busyAction === 'translate' ? <Loader2 size={14} className="spin" /> : <Languages size={14} />}
                {busyAction === 'translate' ? tr("Translating…") : tr("Translate to Khmer")}
              </button>
              <button className="vts-btn-secondary" title="prompts/translate.txt" onClick={() => void window.kdmv?.translatorOpenPrompt()}>
                <FileText size={13} />{' '}{tr("Edit translation prompt")}
              </button>
            </div>
          </div>
        )}

        {activeTab === 'dub' && (
          <div className="vts-stack">
            <div className="vts-card">
              <h4>{tr("3. Khmer AI Voice (TTS)")}</h4>
              <label className="vts-field">
                <span>{tr("Provider")}</span>
                <select
                  value={settings.ttsProvider}
                  onChange={(e) => {
                    const nextP = e.target.value as 'edge_tts' | 'gtts' | 'voxcpm2' | 'voxcpm2_remote';
                    patchSettings({ ttsProvider: nextP, khmerVoice: VOICES_BY_PROVIDER[nextP][0].id });
                  }}
                  disabled={isBusy}
                >
                  <option value="edge_tts">{tr("Edge TTS (Cloud Neural)")}</option>
                  <option value="voxcpm2">{tr("VoxCPM2 (Local AI + Clone)")}</option>
                  <option value="voxcpm2_remote">{tr("VoxCPM2 Online (server set in Settings)")}</option>
                  <option value="gtts">{tr("gTTS (Google)")}</option>
                </select>
              </label>
              <label className="vts-field">
                <span>{tr("Voice")}</span>
                <select
                  value={settings.khmerVoice}
                  onChange={(e) => patchSettings({ khmerVoice: e.target.value })}
                  disabled={isBusy}
                >
                  {voices.map((v) => (
                    <option key={v.id} value={v.id}>{tr(v.label)}</option>
                  ))}
                </select>
              </label>

              {settings.ttsProvider === 'voxcpm2' && (
                <>
                  <label className="vts-field">
                    <span>{tr("Model ID or Local Folder")}</span>
                    <input
                      type="text"
                      placeholder="openbmb/VoxCPM2"
                      value={settings.voxcpmModelPath}
                      onChange={(e) => patchSettings({ voxcpmModelPath: e.target.value })}
                      disabled={isBusy}
                    />
                  </label>
                  <div className="vts-row-2">
                    <label className="vts-field">
                      <span>{tr("Device")}</span>
                      <select
                        value={settings.voxcpmDevice}
                        onChange={(e) => patchSettings({ voxcpmDevice: e.target.value as 'auto' | 'mps' | 'cuda' | 'cpu' })}
                        disabled={isBusy}
                      >
                        <option value="auto">{tr("Auto")}</option>
                        <option value="mps">{tr("MPS (Mac)")}</option>
                        <option value="cuda">{tr("CUDA (GPU)")}</option>
                        <option value="cpu">{tr("CPU")}</option>
                      </select>
                    </label>
                    <label className="vts-field">
                      <span>{tr("Steps (")}{settings.voxcpmSteps})</span>
                      <input
                        type="number"
                        min={4}
                        max={25}
                        value={settings.voxcpmSteps}
                        onChange={(e) => patchSettings({ voxcpmSteps: Math.max(4, Math.min(25, Number(e.target.value) || 10)) })}
                        disabled={isBusy}
                      />
                    </label>
                  </div>
                  <label className="vts-field">
                    <span>{tr("Voice Design Style (optional)")}</span>
                    <input
                      type="text"
                      placeholder={tr("e.g. Warm friendly narrator")}
                      value={settings.voxcpmStylePrompt}
                      onChange={(e) => patchSettings({ voxcpmStylePrompt: e.target.value })}
                      disabled={isBusy}
                    />
                  </label>
                  <label className="vts-field">
                    <span>{tr("Reference Voice Clone (optional)")}</span>
                    <div className="vts-secret-row">
                      <input
                        type="text"
                        placeholder={tr("Pick .wav / .mp3 clip…")}
                        value={settings.voxcpmRefWav}
                        onChange={(e) => patchSettings({ voxcpmRefWav: e.target.value })}
                        disabled={isBusy}
                      />
                      <button
                        type="button"
                        className="vts-ghost-sm"
                        disabled={isBusy}
                        onClick={async () => {
                          const picked = await window.kdmv?.translatorPickAudio();
                          if (picked) patchSettings({ voxcpmRefWav: picked });
                        }}
                      >
                        {tr("Browse")}
                      </button>
                      {settings.voxcpmRefWav && (
                        <button
                          type="button"
                          className="vts-ghost-sm"
                          disabled={isBusy}
                          onClick={() => patchSettings({ voxcpmRefWav: '' })}
                          title={tr("Clear reference audio")}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  </label>
                  <label className="vts-field">
                    <span>{tr("Custom Python Path (optional)")}</span>
                    <input
                      type="text"
                      placeholder={tr("Default .venv (or path to py3.11 voxcpm env)")}
                      value={settings.voxcpmPythonPath}
                      onChange={(e) => patchSettings({ voxcpmPythonPath: e.target.value })}
                      disabled={isBusy}
                    />
                  </label>
                </>
              )}
              <label className="vts-field">
                <div className="vts-label-row">
                  <span>{tr("Speed")}</span>
                  <b>{settings.speechSpeed.toFixed(2)}×</b>
                </div>
                <input
                  type="range"
                  min={0.75}
                  max={1.3}
                  step={0.05}
                  value={settings.speechSpeed}
                  onChange={(e) => patchSettings({ speechSpeed: Number(e.target.value) })}
                  disabled={isBusy}
                />
              </label>
              <button
                className="vts-btn-secondary"
                onClick={() => void handleDetectVoices()}
                disabled={!video || !segments.length || isBusy}
              >
                {busyAction === 'detect_voices' ? <Loader2 size={14} className="spin" /> : <Mic size={14} />}
                {tr("Match male / female voices to the original")}
              </button>
              {settings.ttsProvider.startsWith('voxcpm2') && VOICE_SLOTS.map((slot) => (
                <label className="vts-field" key={slot.id}>
                  <span>{tr(slot.label)}</span>
                  <div className="vts-secret-row">
                    <input type="text" readOnly placeholder={tr("Built-in voice")} value={settings.voiceRefs?.[slot.id] ?? ''} />
                    <button type="button" className="vts-ghost-sm" disabled={isBusy} onClick={async () => {
                      const picked = await window.kdmv?.translatorPickAudio();
                      if (picked) patchSettings({ voiceRefs: { ...settings.voiceRefs, [slot.id]: picked } });
                    }}>{tr("Browse")}</button>
                    {settings.voiceRefs?.[slot.id] && (
                      <button type="button" className="vts-ghost-sm" disabled={isBusy} title={tr("Clear reference audio")}
                        onClick={() => patchSettings({ voiceRefs: { ...settings.voiceRefs, [slot.id]: '' } })}>×</button>
                    )}
                  </div>
                </label>
              ))}
              <button
                className="vts-btn-primary"
                onClick={() => void handleDubSegments(segments, 'Generating Khmer voice…')}
                disabled={!hasTranslated || isBusy}
              >
                {busyAction === 'dub_all' ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
                {busyAction === 'dub_all' ? tr("Generating…") : tr("Generate Khmer Voice")}
              </button>
              {hasDubbed && redubNeededSegments.length > 0 && (
                <button
                  className="vts-btn-secondary"
                  onClick={() => void handleDubSegments(redubNeededSegments, `Re-dubbing ${redubNeededSegments.length} line(s)…`)}
                  disabled={isBusy}
                >
                  <RefreshCw size={13} />{' '}{tr("Re-dub Needed (")}{redubNeededSegments.length})
                </button>
              )}
            </div>

            <div className="vts-card">
              <h4>{tr("4. Mix & Output")}</h4>
              <label className="vts-field">
                <div className="vts-label-row">
                  <span>{tr("Original Audio")}</span>
                  <b>{settings.muteOriginalAudio ? tr("Muted") : `${Math.round(settings.bgAudioVolume * 100)}%`}</b>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={settings.bgAudioVolume}
                  onChange={(e) => patchSettings({ bgAudioVolume: Number(e.target.value) })}
                  disabled={settings.muteOriginalAudio || isBusy}
                />
              </label>
              <label className="vts-check">
                <input
                  type="checkbox"
                  checked={settings.muteOriginalAudio}
                  onChange={(e) => patchSettings({ muteOriginalAudio: e.target.checked })}
                  disabled={isBusy}
                />
                <span>{tr("Mute original audio")}</span>
              </label>
              <label className="vts-check">
                <input
                  type="checkbox"
                  checked={Boolean(settings.keepBackground)}
                  onChange={(e) => patchSettings({ keepBackground: e.target.checked })}
                  disabled={isBusy}
                />
                <span>{tr("Keep music and sound effects (remove only the voices)")}</span>
              </label>
              {settings.keepBackground && (
                <label className="vts-field">
                  <span>{tr("Music volume")} <b>{Math.round((settings.musicVolume ?? 1) * 100)}%</b></span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round((settings.musicVolume ?? 1) * 100)}
                    onChange={(e) => handleMusicVolume(Number(e.target.value) / 100)}
                    disabled={isBusy}
                  />
                </label>
              )}
              <label className="vts-check">
                <input
                  type="checkbox"
                  checked={settings.burnSubtitles}
                  onChange={(e) => setSubtitlesShown(e.target.checked)}
                  disabled={isBusy}
                />
                <span>{tr("Show subtitles (preview and MP4)")}</span>
              </label>
              <button className="vts-btn-secondary" title={tr("Add the dubbed voice and subtitles to the timeline")} onClick={() => void handleApplyToTimeline()} disabled={!hasVideo || isBusy}>
                <Clapperboard size={13} />{' '}{tr("Apply to Timeline")}
              </button>
              <button className="vts-btn-export" onClick={() => void handleExportMp4()} disabled={!hasVideo || !hasDubbed || isBusy}>
                {busyAction === 'export' ? <Loader2 size={14} className="spin" /> : <Download size={14} />}
                {busyAction === 'export' ? tr("Exporting…") : tr("Export Dubbed MP4")}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Right inspector panel showing filterable Khmer segments & collapsible logs inside the Editor. */
export function TranslatorSegmentsInspector() {
  useLanguage((s) => s.language);
  const {
    segments,
    selectedIndex,
    settings,
    searchQuery,
    statusFilter,
    busyAction,
    previewingIndex,
    logsCollapsed,
    logs,
    setSelectedIndex,
    setSearchQuery,
    setStatusFilter,
    setPreviewingIndex,
    updateOriginalText,
    updateKhmerText,
    updateSegmentTime,
    addManualSegment,
    deleteSegment,
    updateSegmentDub,
    toggleLogsCollapsed,
    appendLog,
    clearLogs,
  } = useTranslatorStore();

  const playheadQuarter = useTimelineStore((s) => Math.floor(s.playheadTime * 4) / 4);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const counts = useMemo(() => {
    let ok = 0;
    let overflow = 0;
    let error = 0;
    for (const seg of segments) {
      const b = statusBucket(seg.status);
      if (b === 'ok') ok += 1;
      else if (b === 'overflow') overflow += 1;
      else if (b === 'error') error += 1;
    }
    return { all: segments.length, ok, overflow, error };
  }, [segments]);

  const filteredSegments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return segments.filter((seg) => {
      if (statusFilter !== 'all' && statusBucket(seg.status) !== statusFilter) return false;
      if (!q) return true;
      return (
        seg.originalText.toLowerCase().includes(q) ||
        seg.khmerText.toLowerCase().includes(q) ||
        String(seg.index).includes(q)
      );
    });
  }, [segments, searchQuery, statusFilter]);

  const handlePreviewRow = async (seg: TranslatorSegment) => {
    if (!seg.khmerText.trim()) {
      appendLog('WARN', `Segment #${seg.index} has no Khmer text.`);
      return;
    }
    const playClip = (audioPath: string) => {
      if (!audioRef.current) return;
      audioRef.current.src = mediaUrl(audioPath);
      audioRef.current.currentTime = 0;
      void audioRef.current.play();
    };
    if (seg.audioPath) {
      playClip(seg.audioPath);
      return;
    }
    if (!window.kdmv?.translatorRun) return;
    setPreviewingIndex(seg.index);
    try {
      if (settings.ttsProvider === 'voxcpm2_remote') {
        const result = await window.kdmv.ttsSynthesize(onlineRequest(seg, settings));
        if (!result.ok || !result.filePath) throw new Error(result.error);
        updateSegmentDub(seg.index, onlinePatch(seg, result));
        playClip(result.filePath);
        return;
      }
      const res = await window.kdmv.translatorRun<{
        index: number;
        status: string;
        audioPath: string;
        audioDurationSec: number;
        appliedSpeed: number;
      }>('tts_preview', {
        segment: seg,
        provider: settings.ttsProvider,
        voice: settings.khmerVoice,
        baseSpeed: settings.speechSpeed,
        ...voxcpmPayloadFields(settings),
        voices: slotVoices(settings.ttsProvider, settings.voiceRefs),
      });
      if (res?.audioPath) {
        updateSegmentDub(seg.index, {
          status: res.status,
          audioPath: res.audioPath,
          audioDurationSec: res.audioDurationSec,
          appliedSpeed: res.appliedSpeed,
        });
        playClip(res.audioPath);
      }
    } catch (err) {
      appendLog('ERROR', `Preview failed for #${seg.index}: ${(err as Error).message}`);
    } finally {
      setPreviewingIndex(null);
    }
  };

  const isBusy = Boolean(busyAction);

  return (
    <aside className="inspector ed-tr-inspector">
      <div className="vts-seg-header">
        <div className="vts-seg-title-row">
          <h3>{tr("Khmer Segments")}</h3>
          <div className="vts-seg-title-actions">
            <span className="vts-count-pill">{segments.length}</span>
            <button
              className="vts-ghost-sm"
              onClick={() => addManualSegment(useTimelineStore.getState().playheadTime)}
              disabled={isBusy}
              title={tr("Add segment at current playhead")}
            >
              <Plus size={12} />{' '}{tr("Add")}
            </button>
          </div>
        </div>
        <div className="vts-search-box">
          <Search size={13} />
          <input
            type="text"
            placeholder={tr("Search original or Khmer…")}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
        <div className="vts-filter-chips">
          {(
            [
              { id: 'all', label: `${tr('All')} (${counts.all})` },
              { id: 'ok', label: `${tr('OK')} (${counts.ok})` },
              { id: 'overflow', label: `${tr('Over')} (${counts.overflow})` },
              { id: 'error', label: `${tr('Err')} (${counts.error})` },
            ] as Array<{ id: StatusFilter; label: string }>
          ).map((chip) => (
            <button
              key={chip.id}
              className={`vts-chip ${chip.id} ${statusFilter === chip.id ? 'active' : ''}`}
              onClick={() => setStatusFilter(chip.id)}
            >
              {chip.label}
            </button>
          ))}
        </div>
      </div>

      {/* Compact stacked segment cards (ideal for right inspector width) */}
      <div className="ed-tr-seg-list">
        {filteredSegments.length === 0 ? (
          <div className="vts-empty-table">
            {segments.length === 0
              ? tr("No segments yet. Click Transcribe Audio or Import SRT on the left.")
              : tr("No segments match this filter.")}
          </div>
        ) : (
          filteredSegments.map((seg) => {
            const isSelected = seg.index === selectedIndex;
            const isAtPlayhead = playheadQuarter >= seg.startSec && playheadQuarter <= seg.endSec;
            const bucket = statusBucket(seg.status);
            const isPreviewLoading = previewingIndex === seg.index;
            return (
              <div
                key={seg.index}
                className={`ed-tr-seg-card ${isSelected ? 'selected' : ''} ${isAtPlayhead ? 'playing' : ''}`}
                onClick={() => {
                  setSelectedIndex(seg.index);
                  useTimelineStore.getState().setCurrentTime(seg.startSec);
                }}
              >
                <div className="ed-tr-seg-top">
                  <span className="vts-col-idx">#{seg.index}</span>
                  <div className="ed-time-pair" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="number"
                      step={0.1}
                      min={0}
                      className="ed-time-input"
                      title={tr("Start time (seconds)")}
                      value={Number(seg.startSec.toFixed(2))}
                      onChange={(e) => {
                        updateSegmentTime(seg.index, Number(e.target.value) || 0, seg.endSec);
                        syncTranslatorSubtitlesToTimeline(useTranslatorStore.getState().segments);
                      }}
                    />
                    <span>→</span>
                    <input
                      type="number"
                      step={0.1}
                      min={0.1}
                      className="ed-time-input"
                      title={tr("End time (seconds)")}
                      value={Number(seg.endSec.toFixed(2))}
                      onChange={(e) => {
                        updateSegmentTime(seg.index, seg.startSec, Number(e.target.value) || seg.startSec + 0.5);
                        syncTranslatorSubtitlesToTimeline(useTranslatorStore.getState().segments);
                      }}
                    />
                  </div>
                  <span className={`vts-status-tag ${bucket}`}>{tr(seg.status)}</span>
                  <select
                    className="ed-tr-voice"
                    aria-label={tr("Voice profile")}
                    value={seg.speaker ?? ''}
                    disabled={isBusy}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => useTranslatorStore.getState().setSpeaker(seg.index, (e.target.value || undefined) as VoiceSlot | undefined)}
                  >
                    <option value="">{tr("Default voice")}</option>
                    {VOICE_SLOTS.map((slot) => <option key={slot.id} value={slot.id}>{tr(slot.label)}</option>)}
                  </select>
                  {seg.appliedSpeed && seg.appliedSpeed > 1.01 && (
                    <span className="vts-speed-note">{seg.appliedSpeed.toFixed(2)}×</span>
                  )}
                  <div className="vts-row-actions" style={{ marginLeft: 'auto' }}>
                    <button
                      className="vts-row-play"
                      title={tr("Preview Khmer voice")}
                      disabled={!seg.khmerText.trim() || isPreviewLoading}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handlePreviewRow(seg);
                      }}
                    >
                      {isPreviewLoading ? <Loader2 size={12} className="spin" /> : <Play size={11} />}
                    </button>
                    <button
                      className="vts-row-del"
                      title={tr("Delete segment")}
                      disabled={isBusy}
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteSegment(seg.index);
                        syncTranslatorSubtitlesToTimeline(useTranslatorStore.getState().segments);
                      }}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>

                <textarea
                  className="vts-orig-input"
                  rows={1}
                  placeholder={tr("Original speech…")}
                  value={seg.originalText}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => {
                    updateOriginalText(seg.index, e.target.value);
                    syncTranslatorSubtitlesToTimeline(useTranslatorStore.getState().segments);
                  }}
                />
                <textarea
                  className="vts-khmer-input khmer-text"
                  rows={2}
                  placeholder={tr("Khmer translation…")}
                  value={seg.khmerText}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => {
                    updateKhmerText(seg.index, e.target.value);
                    syncTranslatorSubtitlesToTimeline(useTranslatorStore.getState().segments);
                  }}
                />
              </div>
            );
          })
        )}
      </div>

      {/* Collapsible Activity Log Drawer at bottom of Inspector */}
      <div className={`ed-tr-logs ${logsCollapsed ? 'collapsed' : ''}`}>
        <div className="ed-tr-logs-head">
          <span>{tr("Activity Logs (")}{logs.length})</span>
          <div style={{ display: 'flex', gap: 4 }}>
            <button className="vts-ghost-sm" onClick={toggleLogsCollapsed}>
              {logsCollapsed ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            </button>
            <button className="vts-ghost-sm" onClick={clearLogs} title={tr("Clear logs")}>
              <Trash2 size={11} />
            </button>
          </div>
        </div>
        {!logsCollapsed && (
          <div className="vts-log-console">
            {logs.map((entry) => (
              <div key={entry.id} className="vts-log-line">
                <span className="vts-log-ts">[{entry.time}]</span>{' '}
                <span className={`vts-log-lvl ${entry.level.toLowerCase()}`}>[{entry.level}]</span>{' '}
                <span className="vts-log-msg">{trMessage(entry.message)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <audio ref={audioRef} style={{ display: 'none' }} />
    </aside>
  );
}
