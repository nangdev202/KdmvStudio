import { LineVoiceOptions } from './LineVoiceOptions';
import { lineVoiceProfile, voiceModelRecord, type Registration } from '../utils/voiceModels';
import { useVoiceLibraryStore } from '../store/useVoiceLibraryStore';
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
  Merge,
  Mic,
  Replace,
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
import { useDubStore } from '../store/useDubStore';
import { projectKey } from '../hooks/useDubSync';
import { useTranslatorStore, type StatusFilter, type TranslatorTab } from '../store/useTranslatorStore';
import { attachSubtitleWriteback } from '../store/subtitleWriteback';
import { setSubtitlesShown } from '../store/subtitleVisibility';
import type { SpeakerDetectionUpdate, TranslatorSegment, TranslatorVideoMeta } from '../types/translator';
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
import type { DetectedGender, DetectedSpeakerInfo, TtsProviderId } from '../types/audioGen';
import { keepVoices } from '../utils/keepVoices';
import { isSong, songRanges } from '../utils/songs';
import { onlinePatch, onlineRequest } from '../utils/onlineVoice';
import { characterProfile, cloneSupport, needsRouter, remoteConfigured, nextCharacterId, voicesForWorker, type MadeVoice } from '../utils/characterVoices';
import { CharacterVoices } from './CharacterVoices';
import { profileOf, slotForGender, slotVoices, withNextStart, VOICE_SLOTS, type VoiceSlot } from '../utils/voiceProfiles';
import { VoiceProfilesEditor } from './VoiceProfilesEditor';
import { needsAudio } from '../utils/segmentOps';
import { followPieces, onTimeline, videoPieces } from '../utils/sourceTimeline';

const onlineStop = { current: false, id: '' };

// the segment list asks the sidebar, which owns voice generation, to speak some lines
const VOICE_LINES = 'kdmv-voice-lines';
const requestVoice = (indexes: number[]) => window.dispatchEvent(new CustomEvent<number[]>(VOICE_LINES, { detail: indexes }));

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
    speaker: cue.speaker,
    speakerId: cue.speakerId,
    gender: cue.gender,
    genderConfidence: cue.genderConfidence,
    pitchHz: cue.pitchHz,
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
    voices: voicesForWorker('voxcpm2', settings, useTranslatorStore.getState().video?.filePath, useTranslatorStore.getState().segments, useProjectStore.getState().speakerVoiceProfiles, allModels()),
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
  const videoPath = useTranslatorStore.getState().video?.filePath;
  const pieces = videoPath ? videoPieces(tl.clips, videoPath) : [];
  const nextCaptionClips = nonEmpty.flatMap((s) => {
    const at = onTimeline(pieces, s.startSec, s.endSec);
    if (!at) return []; // this part of the video was cut away
    const dur = Math.max(0.2, Number(at.duration.toFixed(3)));
    const hasKhmer = s.khmerText.trim().length > 0;
    return [{
      id: `vts-sub-${s.index}`,
      trackId: textTrackId,
      type: 'text' as const,
      src: '',
      name: hasKhmer ? s.khmerText.trim() : s.originalText.trim(),
      secondaryText: hasKhmer ? s.originalText.trim() : undefined,
      captionLanguage: (hasKhmer ? 'km' : 'auto') as 'km' | 'auto',
      speakerId: s.speakerId,
      detectedGender: s.gender,
      genderConfidence: s.genderConfidence,
      speakerPitchHz: s.pitchHz,
      startTime: Number(at.startTime.toFixed(3)),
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
    }];
  });

  useTimelineStore.setState((s) => {
    // A subtitle already on the timeline keeps the style and position it was given there.
    const placed = new Map(s.clips.filter((c) => c.id.startsWith('vts-sub-')).map((c) => [c.id, c]));
    return {
      clips: [
        ...s.clips.filter((c) => !c.id.startsWith('vts-sub-')),
        ...nextCaptionClips.map((next) => {
          const old = placed.get(next.id);
          return old
            ? {
                ...next,
                textStyle: old.textStyle,
                transform: old.transform,
                color: old.color,
                speakerId: next.speakerId ?? old.speakerId,
                detectedGender: next.detectedGender ?? old.detectedGender,
                genderConfidence: next.genderConfidence ?? old.genderConfidence,
                speakerPitchHz: next.speakerPitchHz ?? old.speakerPitchHz,
              }
            : next;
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
      } else if (evt.type === 'speakers_detected') {
        useTranslatorStore.getState().applySpeakers(evt.speakers, evt.characters);
        syncTranslatorSubtitlesToTimeline(useTranslatorStore.getState().segments);
        if (evt.characters?.length) {
          useDubStore.getState().applyDetectedSpeakers(projectKey(useProjectStore.getState()), evt.characters);
        }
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
/** Every model a line can be given: this project's, and those kept in the library. */
const allModels = () => ({ ...useVoiceLibraryStore.getState().models, ...useProjectStore.getState().voiceModels });

export function TranslatorSidebar() {
  useTranslatorBridge();
  useLanguage((s) => s.language); // redraw when the language changes
  useEffect(() => { void useAiStore.getState().refresh(); }, []);
  const glossary = useProjectStore(s=>s.glossary);
  const autoAddDubbed = useSettingsStore((s) => s.autoAddDubbed);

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
        characters?: DetectedSpeakerInfo[];
        detectedLanguage?: string;
        extractedAudioPath?: string;
      }>('transcribe', {
        videoPath: video.filePath,
        modelSize: settings.asrModel,
        sourceLanguage: settings.sourceLanguage,
        readScreenText: settings.readScreenText !== false,
        highRecall: settings.highRecall,
        vocalIsolation: settings.vocalIsolation,
      });
      if (!res?.canceled) {
        if (res.detectedLanguage) setDetectedLanguage(res.detectedLanguage);
        if (res.extractedAudioPath) setExtractedAudioPath(res.extractedAudioPath);
        if (res.characters) {
          useTranslatorStore.getState().setCharacters(res.characters);
          if (res.characters.length) {
            useDubStore.getState().applyDetectedSpeakers(projectKey(useProjectStore.getState()), res.characters);
          }
        }
        if (res.segments?.length) {
          setSegments(res.segments);
          syncTranslatorSubtitlesToTimeline(useTranslatorStore.getState().segments);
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
      const result = await window.kdmv!.ttsSynthesize({ ...onlineRequest(segment, settings, useTranslatorStore.getState().video?.filePath, useProjectStore.getState().speakerVoiceProfiles, allModels()), requestId: onlineStop.id });
      if (onlineStop.current) return { canceled: true };
      if (result.providerUsed) {
        appendLog('INFO', `Line #${segment.index}: ${result.providerUsed} (${result.modelId})${result.fallbackReason ? ` — ${result.fallbackReason}` : ''}`);
      }
      useTranslatorStore.getState().updateSegmentDub(segment.index, onlinePatch(segment, result));
      failed = result.ok ? 0 : failed + 1;
      if (!result.ok) appendLog('ERROR', `Line #${segment.index}: ${result.error}`);
      if (failed >= 3) throw new Error('Three lines in a row failed. Check the voice setup in Settings → Voice.');
    }
    setProgress(100, `Online VoxCPM2: ${lines.length} line(s) done`);
    return {};
  };

  /** Lines VoxCPM2 cannot speak go to Edge TTS only when online fallback is allowed. */
  const dubSegments = async (targets: TranslatorSegment[]): Promise<{ canceled?: boolean }> => {
    const songs = targets.filter(isSong).length;
    if (songs) {
      appendLog('INFO', `${songs} song line(s) keep the original singing and get no Khmer voice.`);
      targets = targets.filter((s) => !isSong(s));
      if (!targets.length) return {};
    }
    const payload = (segments: TranslatorSegment[]) => ({
      segments: withNextStart(segments, useTranslatorStore.getState().segments),
      provider: settings.ttsProvider,
      voice: settings.khmerVoice,
      baseSpeed: settings.speechSpeed,
      ...voxcpmPayloadFields(settings),
      voices: voicesForWorker(settings.ttsProvider, settings, useTranslatorStore.getState().video?.filePath, useTranslatorStore.getState().segments, useProjectStore.getState().speakerVoiceProfiles, allModels()),
    });
    const run = (request: Record<string, unknown>) => window.kdmv!.translatorRun<{ canceled?: boolean }>('dub_all', request);
    if (settings.ttsProvider === 'voxcpm2_remote') return dubOnline(targets);
    if (settings.ttsProvider !== 'voxcpm2') return run(payload(targets));

    await useAiStore.getState().refresh();
    // characters whose voice is set to speak online, or with another engine, go through the voice router
    const ai = useAiStore.getState();
    const video = useTranslatorStore.getState().video?.filePath;
    const projectProfiles = useProjectStore.getState().speakerVoiceProfiles;
    const voiceOf = (s: TranslatorSegment) => lineVoiceProfile(s, projectProfiles, allModels(), video);
    const routed = targets.filter((s) => needsRouter(voiceOf(s), ai.settings.voxcpm, remoteConfigured(ai)));
    if (routed.length) {
      if ((await dubOnline(routed)).canceled) return { canceled: true };
      targets = targets.filter((s) => !routed.includes(s));
      if (!targets.length) return {};
    }
    // these stay on the page's own VoxCPM2 worker, so what the router would have recorded is recorded here
    const here = targets.filter((s) => voiceOf(s));
    if (here.length) {
      const why = (voiceOf(here[0])?.cloneBackend ?? ai.settings.voxcpm.cloneBackend) === 'auto' ? ' — no online server is set' : '';
      appendLog('INFO', `${here.length} character line(s): local-python (${settings.voxcpmModelPath})${why}`);
    }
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
        request = { segments: withNextStart(segments, useTranslatorStore.getState().segments), provider: 'edge_tts', voice, voices: slotVoices('edge_tts', {}, settings.voiceProfiles), baseSpeed: settings.speechSpeed };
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
      const outcome = await dubSegments(targetSegments);
      const made = useTranslatorStore.getState().segments.some((s) => Boolean(s.audioPath));
      if (!outcome?.canceled && made && useSettingsStore.getState().autoAddDubbed) await handleApplyToTimeline();
    } catch (err) {
      appendLog('ERROR', `Khmer voice generation failed: ${(err as Error).message}`);
      setProgress(0, 'TTS failed');
    } finally {
      setBusyAction(null);
    }
  };

  // kept in a ref so the listener always sees the current settings
  const voiceLines = useRef<(indexes: number[]) => void>(() => {});
  voiceLines.current = (indexes) => {
    if (busyAction) return;
    const wanted = new Set(indexes);
    void handleDubSegments(useTranslatorStore.getState().segments.filter((s) => wanted.has(s.index)), tr("Generating audio…"));
  };
  useEffect(() => {
    const listen = (event: Event) => voiceLines.current((event as CustomEvent<number[]>).detail);
    window.addEventListener(VOICE_LINES, listen);
    return () => window.removeEventListener(VOICE_LINES, listen);
  }, []);

  /** The original sound without its voices, or null when that is not wanted. Throws if it cannot be made. */
  const backgroundStem = async (filePath: string): Promise<string | null> => {
    if (!settings.keepBackground) return null;
    setProgress(3, 'Removing the original voices (keeping music and effects)…');
    const stop = window.kdmv!.onAudioCleanProgress(({ percent }) => setProgress(percent, 'Removing the original voices (keeping music and effects)…'));
    try {
      const res = await window.kdmv!.audioCleanRun({ mode: 'stems', source: filePath, keep: songRanges(useTranslatorStore.getState().segments) });
      const music = res.ok ? res.files?.find((f) => f.role === 'music') : undefined;
      if (!music) throw new Error(res.error || 'Voice removal failed.');
      return music.path;
    } finally {
      stop();
    }
  };

  /** Clusters speakers (`CHAR_01`, …) and estimates voice gender + confidence per line. */
  const handleDetectVoices = async () => {
    if (!video || !segments.length || !window.kdmv?.translatorRun) return;
    setBusyAction('detect_voices');
    setProgress(3, 'Listening for male and female voices…');
    try {
      // voices without music are judged far better; without the voice remover the video itself is used
      const stems = await window.kdmv.audioCleanRun({ mode: 'stems', source: video.filePath });
      const audioPath = (stems.ok && stems.files?.find((f) => f.role === 'vocals')?.path) || video.filePath;
      const res = await window.kdmv.translatorRun<{
        canceled?: boolean;
        speakers?: SpeakerDetectionUpdate[];
        characters?: DetectedSpeakerInfo[];
      }>('detect_voices', { segments: useTranslatorStore.getState().segments, audioPath });
      if (res.speakers) {
        useTranslatorStore.getState().applySpeakers(res.speakers, res.characters, true);
        syncTranslatorSubtitlesToTimeline(useTranslatorStore.getState().segments);
        if (res.characters?.length) {
          useDubStore.getState().applyDetectedSpeakers(projectKey(useProjectStore.getState()), res.characters);
        }
        const maleCount = res.speakers.filter((s) => s.gender === 'male' || (!s.gender && s.speaker === 'male')).length;
        const femaleCount = res.speakers.filter((s) => s.gender === 'female' || (!s.gender && s.speaker === 'female')).length;
        const childCount = res.speakers.filter((s) => s.gender === 'child').length;
        const charCount = res.characters?.length ?? 0;
        appendLog(
          'SUCCESS',
          `Voices matched (${charCount} speaker cluster(s)): ${maleCount} male, ${femaleCount} female${childCount ? `, ${childCount} child` : ''} line(s). Check them, then generate the voice again.`
        );
      }
    } catch (err) {
      appendLog('ERROR', `Voice matching failed: ${(err as Error).message}`);
    } finally {
      setBusyAction(null);
    }
  };

  /** Registers each recording as that character's voice, replacing the ones made before from this video. */
  const registerCharacterVoices = (videoPath: string, voices: MadeVoice[]) => {
    const project = useProjectStore.getState();
    const before = project.speakerVoiceProfiles;
    for (const [speakerId, profile] of Object.entries(before)) {
      if (profile.character?.sourceVideo === videoPath) project.setSpeakerVoiceProfile(speakerId);
    }
    const state = useTranslatorStore.getState();
    for (const voice of voices) {
      const known = state.characters.find((c) => c.speakerId === voice.speakerId);
      const override = state.settings.characterOverrides?.[voice.speakerId];
      const made = characterProfile(voice, {
        videoPath,
        label: override?.label || known?.label || voice.speakerId,
        gender: override?.gender ?? known?.gender ?? state.segments.find((s) => s.speakerId === voice.speakerId)?.gender ?? 'unknown',
        provider: state.settings.ttsProvider,
        remoteType: useAiStore.getState().settings.voxcpm.remoteType,
        settings: state.settings,
      });
      project.setSpeakerVoiceProfile(voice.speakerId, { ...made, cloneBackend: before[voice.speakerId]?.cloneBackend });
    }
  };

  /** Hands one voice to whatever keeps models. Without one, the reference clips are used as they are. */
  const registerModel = async (voice: MadeVoice): Promise<Registration | undefined> => {
    const ai = useAiStore.getState();
    const profile = useProjectStore.getState().speakerVoiceProfiles[voice.speakerId];
    const choice = profile?.cloneBackend ?? ai.settings.voxcpm.cloneBackend;
    const online = remoteConfigured(ai) && choice !== 'local-python';
    if (!window.kdmv?.voiceCloneRegister || (!online && ai.settings.voxcpm.localCloneEngine !== 'rvc')) return undefined;
    const result = await window.kdmv.voiceCloneRegister({ characterId: voice.speakerId, gender: profile?.gender, label: profile?.label, clips: voice.references });
    if (!result.ok) {
      appendLog('WARN', `Voice setup for ${voice.speakerId}: ${result.error}`);
      return result;
    }
    if (result.voiceId && !/\.pth$/i.test(result.voiceId) && profile?.character) {
      useProjectStore.getState().setSpeakerVoiceProfile(voice.speakerId, { ...profile, character: { ...profile.character, remote: { url: result.url, voiceId: result.voiceId } } });
    }
    appendLog('INFO', `${voice.speakerId}: ${result.note}`);
    return result;
  };

  const songLines = () => useTranslatorStore.getState().segments.filter((s) => s.singing).map((s) => s.index).join(',');

  /** Separates the voices and picks each character's clean clips, for review. Returns what it found. */
  const prepareClips = async () => {
    const source = useTranslatorStore.getState().video!;
    setProgress(3, 'Separating the voices from the music and effects…');
    const stop = window.kdmv!.onAudioCleanProgress(({ percent }) => setProgress(Math.round(percent * 0.45), 'Separating the voices from the music and effects…'));
    const stems = await window.kdmv!.audioCleanRun({ mode: 'stems', source: source.filePath }).finally(stop);
    const vocals = stems.files?.find((f) => f.role === 'vocals')?.path;
    const music = stems.files?.find((f) => f.role === 'music')?.path;
    if (!stems.ok || !vocals || !music) throw new Error(stems.error || 'Voice removal failed.');
    if (useTranslatorStore.getState().segments.every((s) => !s.speakerId)) {
      const found = await window.kdmv!.translatorRun<{ speakers?: SpeakerDetectionUpdate[]; characters?: DetectedSpeakerInfo[] }>(
        'detect_voices', { segments: useTranslatorStore.getState().segments, audioPath: vocals });
      if (found.speakers) {
        useTranslatorStore.getState().applySpeakers(found.speakers, found.characters);
        if (found.characters?.length) useDubStore.getState().applyDetectedSpeakers(projectKey(useProjectStore.getState()), found.characters);
        syncTranslatorSubtitlesToTimeline(useTranslatorStore.getState().segments);
      }
    }
    const made = await window.kdmv!.translatorRun<{ voices?: MadeVoice[]; reasons?: Record<string, string> }>(
      'character_voices', { segments: useTranslatorStore.getState().segments, audioPath: vocals, musicPath: music });
    const draft = { videoPath: source.filePath, voices: made.voices ?? [], reasons: made.reasons ?? {}, music, songs: songLines() };
    useVoiceLibraryStore.getState().setDraft(draft);
    return draft;
  };

  const checkReferenceClips = async () => {
    if (!useTranslatorStore.getState().video || !window.kdmv?.translatorRun) return;
    setBusyAction('character_voices');
    try {
      const draft = await prepareClips();
      appendLog('SUCCESS', `Reference clips for ${draft.voices.length} character(s). Play, remove or replace them, then press Create Voice Models.`);
      setProgress(100, 'Reference clips ready');
    } catch (err) {
      appendLog('ERROR', `Character voices: ${(err as Error).message}`);
      setProgress(0, 'Character voices failed');
    } finally {
      setBusyAction(null);
    }
  };

  /** Takes the original voices out (music and effects stay) and makes a voice model of each character. */
  const createVoiceModels = async () => {
    const source = useTranslatorStore.getState().video;
    if (!source || !useTranslatorStore.getState().segments.length || !window.kdmv?.translatorRun) return;
    setBusyAction('character_voices');
    try {
      const reviewed = useVoiceLibraryStore.getState().draft;
      // lines moved or songs marked since the check mean the clips must be picked again
      const current = reviewed?.videoPath === source.filePath && reviewed.voices.every((v) => {
        const lines = useTranslatorStore.getState().segments.filter((s) => s.speakerId === v.speakerId);
        return lines.length === v.spans.length;
      }) && reviewed.songs === songLines();
      if (reviewed && !current) appendLog('WARN', 'Lines changed since the clips were checked, so they are picked again.');
      const draft = current ? reviewed! : await prepareClips();
      if (!draft.voices.some((v) => v.clips.length)) throw new Error('No character has enough clear speech for a voice model.');

      // the original voices are muted first: that part is worth having even if a model fails
      patchSettings({ keepBackground: true });
      const chosen = useTranslatorStore.getState().settings;
      setOriginalVolume(source, chosen, true);
      // the clips were picked from the plain stem; the track that is heard has the songs put back
      let music = draft.music!;
      const keep = songRanges(useTranslatorStore.getState().segments);
      if (keep.length) {
        const stems = await window.kdmv.audioCleanRun({ mode: 'stems', source: source.filePath, keep });
        const withSongs = stems.files?.find((f) => f.role === 'music')?.path;
        if (!stems.ok || !withSongs) throw new Error(stems.error || 'The songs could not be kept.');
        music = withSongs;
      }
      await useMediaStore.getState().importPaths([music]);
      useTimelineStore.getState().editClips((list) => list.filter((c) => !(c.type === 'audio' && c.name.endsWith('(Music & Effects)'))));
      addMusic(source, music, followPieces(videoPieces(useTimelineStore.getState().clips, source.filePath), source.durationSec || 10), chosen.musicVolume ?? 1);
      // only VoxCPM2 can copy a voice
      if (!chosen.ttsProvider.startsWith('voxcpm2')) patchSettings({ ttsProvider: 'voxcpm2', khmerVoice: 'voxcpm2-male' });
      await useAiStore.getState().refresh();

      // clips the user changed are joined again
      const voices: MadeVoice[] = [];
      const failed: Record<string, string> = { ...draft.reasons };
      for (const voice of draft.voices) {
        const paths = voice.clips.map((c) => c.path);
        if (paths.join('|') === voice.references.join('|')) {
          voices.push(voice);
          continue;
        }
        try {
          if (!paths.length) throw new Error('all clips were removed');
          const joined = await window.kdmv.translatorRun<{ refWav: string; seconds: number; clips: MadeVoice['clips'] }>(
            'character_voices', { clips: paths, characterId: voice.speakerId });
          voices.push({ ...voice, refWav: joined.refWav, seconds: joined.seconds, clips: joined.clips, references: paths });
        } catch (err) {
          failed[voice.speakerId] = (err as Error).message;
        }
      }
      registerCharacterVoices(source.filePath, voices);

      const project = useProjectStore.getState();
      const record = (speakerId: string, voice?: MadeVoice, registration?: Registration) => {
        const profile = useProjectStore.getState().speakerVoiceProfiles[speakerId];
        const made = voiceModelRecord({
          characterId: speakerId,
          name: profile?.label || speakerId,
          gender: profile?.gender ?? 'unknown',
          videoPath: source.filePath,
          referenceAudioPath: voice?.refWav ?? '',
          clips: voice?.clips ?? [],
          registration,
        });
        project.setVoiceModel(made.id, voice ? made : { ...made, note: failed[speakerId] }, speakerId);
        return made;
      };
      for (const voice of voices) {
        const training = record(voice.speakerId, voice);
        project.setVoiceModel(training.id, { ...training, status: 'training' }, voice.speakerId);
        record(voice.speakerId, voice, await registerModel(voice));
      }
      for (const speakerId of Object.keys(failed)) {
        record(speakerId);
        appendLog('WARN', `No voice model for ${speakerId} (${failed[speakerId]}): its lines use the general voice.`);
      }
      useVoiceLibraryStore.getState().setDraft(null);
      appendLog('SUCCESS', `Original voices muted, music and effects kept. Voice models made for ${voices.length} character(s). Press Generate Voice to use them, and save the project to keep them.`);
      if (cloneSupport(useTranslatorStore.getState().settings.ttsProvider, useAiStore.getState().settings.voxcpm.remoteType) === 'description') {
        appendLog('WARN', 'Your online server cannot copy a voice from a sample: it will speak from a description instead.');
      }
      setProgress(100, 'Character voices ready');
    } catch (err) {
      appendLog('ERROR', `Character voices: ${(err as Error).message}`);
      setProgress(0, 'Character voices failed');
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

  /** Turns the video's own sound down (or off, when the music stem replaces it). */
  const setOriginalVolume = (source: TranslatorVideoMeta, chosen: typeof settings, hasMusic: boolean) => {
    const timeline = useTimelineStore.getState();
    const videoDur = source.durationSec || 10;
    // Timeline volume runs from 0 to 1 (100%), the same scale as the background setting.
    const background = hasMusic || chosen.muteOriginalAudio ? 0 : chosen.bgAudioVolume;
    const videos = timeline.clips.filter((c) => c.src === source.filePath && c.type === 'video');
    // Sound that was split off the video is what plays, so the setting goes there.
    const splitAudio = timeline.clips.filter((c) => c.src === source.filePath && c.type === 'audio');
    if (splitAudio.length) {
      for (const clip of splitAudio) timeline.updateProperties(clip.id, { volume: background });
    } else if (videos.length) {
      for (const clip of videos) timeline.updateProperties(clip.id, { volume: background });
    } else {
      timeline.addClip({
        trackId: 'video-1',
        type: 'video',
        src: source.filePath,
        name: source.fileName,
        startTime: 0,
        duration: videoDur,
        inPoint: 0,
        outPoint: videoDur,
        volume: background,
        transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
        color: '#2b6570',
      });
    }
  };

  const addMusic = (source: TranslatorVideoMeta, musicPath: string, layout: ReturnType<typeof followPieces>, volume: number) => {
    const timeline = useTimelineStore.getState();
    const title = source.fileName.replace(/\.[^.]+$/, '');
    const track = timeline.ensureTrack('audio', 'Music & Effects');
    for (const at of layout) timeline.addClip({
      ...at,
      trackId: track,
      type: 'audio',
      src: musicPath,
      name: `${title} (Music & Effects)`,
      volume,
      audioRole: 'music',
      transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
      color: '#5b4a8a',
    });
  };

  /** After a one-click run: the Khmer voice must not be heard on top of the original voices. */
  const hushOriginalVoices = async (source: TranslatorVideoMeta) => {
    const chosen = useTranslatorStore.getState().settings;
    let musicPath: string | null = null;
    try {
      musicPath = await backgroundStem(source.filePath);
    } catch (err) {
      appendLog('WARN', `The music could not be separated (${(err as Error).message}); the original sound is turned down instead.`);
    }
    setOriginalVolume(source, chosen, Boolean(musicPath));
    if (!musicPath) return;
    await useMediaStore.getState().importPaths([musicPath]);
    useTimelineStore.getState().editClips((list) => list.filter((c) => !(c.type === 'audio' && c.name.endsWith('(Music & Effects)'))));
    const layout = followPieces(videoPieces(useTimelineStore.getState().clips, source.filePath), source.durationSec || 10);
    addMusic(source, musicPath, layout, chosen.musicVolume ?? 1);
  };

  const handleApplyToTimeline = async () => {
    const { video, segments, settings } = useTranslatorStore.getState();
    const hasDubbed = segments.some((s) => Boolean(s.audioPath));
    if (!video) {
      appendLog('WARN', 'Import a video first.');
      return;
    }
    let musicPath: string | null = null;
    if (!settings.keepBackground && segments.some(isSong)) {
      appendLog('WARN', 'Original singing is kept only with "Keep music & effects" on. Without it, songs are turned down or muted with the rest.');
    }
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
    setOriginalVolume(video, settings, Boolean(musicPath));

    // both sound tracks are cut and placed like the video, so they stay with the picture
    const layout = followPieces(videoPieces(useTimelineStore.getState().clips, video.filePath), videoDur);
    if (mixedAudioPath) {
      for (const at of layout) timeline.addClip({
        ...at,
        trackId: 'audio-1',
        type: 'audio',
        src: mixedAudioPath,
        name: `${title} (Khmer Dub)`,
        volume: 1,
        audioRole: 'dialogue',
        transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
        color: '#0e7490',
      });
    }

    if (musicPath) addMusic(video, musicPath, layout, settings.musicVolume ?? 1);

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
      ...(c.speakerId ? { speakerId: c.speakerId } : {}),
      ...(c.gender ? { gender: c.gender, speaker: slotForGender(c.gender) } : {}),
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
        speakerId: s.speakerId,
        detectedGender: s.gender,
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
      // also when some lines failed: the ones that were voiced are on the timeline
      // the run voices every line it hears, so the voice made for a song is taken off again
      const sung = new Set(useTranslatorStore.getState().segments.filter(isSong).map((s) => `vo-vts-sub-${s.index}`));
      if (sung.size) useTimelineStore.getState().editClips((list) => list.filter((c) => !sung.has(c.id)));
      if (done.stage !== 'cancelled' && useTimelineStore.getState().clips.some((c) => c.id.startsWith('vo-'))) await hushOriginalVoices(video);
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
              <label className="vts-check">
                <input type="checkbox" checked={settings.readScreenText !== false} onChange={(e) => patchSettings({ readScreenText: e.target.checked })} disabled={isBusy} />
                <span>{tr("Use subtitles shown in the video (exact words)")}</span>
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
              {settings.ttsProvider !== 'gtts' && <VoiceProfilesEditor disabled={isBusy} onCheckClips={() => void checkReferenceClips()} onCreateModels={() => void createVoiceModels()} />}
              <button
                className="vts-btn-primary"
                onClick={() => void handleDubSegments(segments, 'Generating Khmer voice…')}
                disabled={!hasTranslated || isBusy}
              >
                {busyAction === 'dub_all' ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
                {busyAction === 'dub_all' ? tr("Generating…") : tr("Generate Khmer Voice")}
              </button>
              <label className="vts-check">
                <input type="checkbox" checked={autoAddDubbed} onChange={(e) => useSettingsStore.getState().update({ autoAddDubbed: e.target.checked })} />
                <span>{tr("Add audio to timeline when generated")}</span>
              </label>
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
              <CharacterVoices onChange={() => syncTranslatorSubtitlesToTimeline(useTranslatorStore.getState().segments)} disabled={isBusy} />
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
    mergeSegment,
    replaceInKhmer,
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
    return { all: segments.length, ok, overflow, error, noaudio: segments.filter(needsAudio).length };
  }, [segments]);

  const filteredSegments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return segments.filter((seg) => {
      if (statusFilter === 'noaudio' ? !needsAudio(seg) : statusFilter !== 'all' && statusBucket(seg.status) !== statusFilter) return false;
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
        const result = await window.kdmv.ttsSynthesize(onlineRequest(seg, settings, useTranslatorStore.getState().video?.filePath, useProjectStore.getState().speakerVoiceProfiles));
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
        segment: withNextStart([seg], useTranslatorStore.getState().segments)[0],
        provider: settings.ttsProvider,
        voice: settings.khmerVoice,
        baseSpeed: settings.speechSpeed,
        ...voxcpmPayloadFields(settings),
        voices: voicesForWorker(settings.ttsProvider, settings, useTranslatorStore.getState().video?.filePath, useTranslatorStore.getState().segments, useProjectStore.getState().speakerVoiceProfiles),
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

  const voiceable = segments.filter((s) => s.khmerText.trim());
  const missing = segments.filter(needsAudio);
  const generate = () => {
    if (missing.length) return requestVoice(missing.map((s) => s.index));
    if (window.confirm(tr('Every line already has audio. Generate all of it again?'))) requestVoice(voiceable.map((s) => s.index));
  };

  const [playingAll, setPlayingAll] = useState(false);
  const stopPlaying = () => {
    if (audioRef.current) { audioRef.current.onended = null; audioRef.current.pause(); }
    setPlayingAll(false);
  };
  const playAll = () => {
    const queue = useTranslatorStore.getState().segments.filter((s) => s.audioPath);
    const player = audioRef.current;
    if (!player || !queue.length) return;
    setPlayingAll(true);
    const step = (at: number) => {
      const seg = queue[at];
      if (!seg) return stopPlaying();
      setSelectedIndex(seg.index);
      document.getElementById(`vts-line-${seg.index}`)?.scrollIntoView({ block: 'nearest' });
      player.src = mediaUrl(seg.audioPath!);
      player.onended = () => step(at + 1);
      void player.play().catch(stopPlaying);
    };
    step(queue.findIndex((s) => s.index === selectedIndex) > 0 ? queue.findIndex((s) => s.index === selectedIndex) : 0);
  };

  const autoPreview = useSettingsStore((s) => s.autoPreview);
  const playLine = (audioPath: string) => {
    stopPlaying();
    const player = audioRef.current;
    if (!player) return;
    player.src = mediaUrl(audioPath);
    void player.play().catch(() => {});
  };
  // a line voiced from its own button is played as soon as its new audio arrives
  const awaiting = useRef<{ index: number; before: string | null } | null>(null);
  useEffect(() => {
    const wanted = awaiting.current;
    const audio = wanted && segments.find((s) => s.index === wanted.index)?.audioPath;
    if (audio && audio !== wanted.before) {
      awaiting.current = null;
      if (useSettingsStore.getState().autoPreview) playLine(audio);
    }
  }, [segments]);

  // where the video sits on the timeline, so a line jumps to the picture it belongs to
  const videoPath = useTranslatorStore((s) => s.video?.filePath);
  const clips = useTimelineStore((s) => s.clips);
  const pieces = useMemo(() => (videoPath ? videoPieces(clips, videoPath) : []), [clips, videoPath]);

  const [replaceOpen, setReplaceOpen] = useState(false);
  const [find, setFind] = useState('');
  const [replacement, setReplacement] = useState('');
  const matches = find ? segments.filter((s) => s.khmerText.includes(find)).length : 0;
  const applyReplace = () => {
    const changed = replaceInKhmer(find, replacement);
    if (!changed) return;
    syncTranslatorSubtitlesToTimeline(useTranslatorStore.getState().segments);
    appendLog('SUCCESS', `Replaced text in ${changed} line(s). Generate audio to voice them again.`);
    setFind('');
  };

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
        <div className="seg-toolbar">
          <button type="button" className="seg-generate" disabled={isBusy || !voiceable.length} onClick={generate}>
            {busyAction === 'dub_all' ? <Loader2 size={13} className="spin" /> : <Mic size={13} />}
            {tr("Generate audio")}{missing.length > 0 && <em>{missing.length}</em>}
          </button>
          <button type="button" className="seg-tool" disabled={!segments.some((s) => s.audioPath)} onClick={playingAll ? stopPlaying : playAll} title={tr(playingAll ? "Stop" : "Play all")} aria-label={tr(playingAll ? "Stop" : "Play all")}>
            {playingAll ? <Square size={13} /> : <Play size={13} />}
          </button>
          <button type="button" className={`seg-tool ${replaceOpen ? 'active' : ''}`} disabled={!segments.length} onClick={() => setReplaceOpen(!replaceOpen)} title={tr("Find and replace")} aria-label={tr("Find and replace")}>
            <Replace size={13} />
          </button>
        </div>
        <label className="seg-auto">
          <input type="checkbox" checked={autoPreview} onChange={(e) => useSettingsStore.getState().update({ autoPreview: e.target.checked })} />
          <span>{tr("Auto-play preview")}</span>
        </label>
        {replaceOpen && (
          <div className="seg-replace">
            <input placeholder={tr("Find in Khmer text")} value={find} onChange={(e) => setFind(e.target.value)} />
            <input placeholder={tr("Replace with")} value={replacement} onChange={(e) => setReplacement(e.target.value)} />
            <button type="button" className="vts-ghost-sm" disabled={isBusy || !matches} onClick={applyReplace}>{tr("Replace")} ({matches})</button>
          </div>
        )}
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
              { id: 'noaudio', label: `${tr('No audio')} (${counts.noaudio})` },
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
            const at = onTimeline(pieces, seg.startSec, seg.endSec);
            const isAtPlayhead = Boolean(at) && playheadQuarter >= at!.startTime && playheadQuarter <= at!.startTime + at!.duration;
            const bucket = statusBucket(seg.status);
            const isPreviewLoading = previewingIndex === seg.index;
            return (
              <div
                key={seg.index}
                id={`vts-line-${seg.index}`}
                className={`ed-tr-seg-card ${isSelected ? 'selected' : ''} ${isAtPlayhead ? 'playing' : ''}`}
                onClick={() => {
                  setSelectedIndex(seg.index);
                  if (at) useTimelineStore.getState().setCurrentTime(at.startTime);
                  // only audio that already exists; picking a line never starts a generation
                  if (autoPreview && seg.audioPath) playLine(seg.audioPath);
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
                <div className="seg-foot" onClick={(e) => e.stopPropagation()}>
                  <select
                    className="ed-tr-voice"
                    aria-label={tr("Character")}
                    title={tr("Character")}
                    value={seg.speakerId ?? ''}
                    disabled={isBusy}
                    onChange={(e) => {
                      const raw = e.target.value;
                      const known = new Set(segments.map((s) => s.speakerId).filter(Boolean));
                      let nextId: string | undefined = raw || undefined;
                      if (raw === '__new__') nextId = nextCharacterId(known);
                      useTranslatorStore.getState().setSegmentSpeakerMeta(seg.index, { speakerId: nextId });
                      syncTranslatorSubtitlesToTimeline(useTranslatorStore.getState().segments);
                    }}
                  >
                    <option value="">{tr("Unassigned")}</option>
                    {[...new Set(segments.map((s) => s.speakerId).filter((x): x is string => Boolean(x)))].sort().map((spId) => {
                      const custom = settings.characterOverrides?.[spId]?.label?.trim();
                      return (
                        <option key={spId} value={spId}>
                          {custom ? `${spId} (${custom})` : spId}
                        </option>
                      );
                    })}
                    <option value="__new__">+ {tr("New character")}</option>
                  </select>
                  <select
                    className="ed-tr-voice"
                    aria-label={tr("Gender")}
                    title={
                      typeof seg.genderConfidence === 'number' && seg.genderConfidence > 0
                        ? `${tr("Confidence")}: ${Math.round(seg.genderConfidence * 100)}%${seg.pitchHz ? ` · ${seg.pitchHz} Hz` : ''}`
                        : tr("Gender")
                    }
                    value={seg.gender ?? 'unknown'}
                    disabled={isBusy}
                    onChange={(e) => {
                      useTranslatorStore
                        .getState()
                        .setSegmentSpeakerMeta(seg.index, { gender: e.target.value as DetectedGender });
                      syncTranslatorSubtitlesToTimeline(useTranslatorStore.getState().segments);
                    }}
                  >
                    <option value="male">{tr("Male")}</option>
                    <option value="female">{tr("Female")}</option>
                    <option value="child">{tr("Child")}</option>
                    <option value="unknown">{tr("Unknown")}</option>
                  </select>
                  <LineVoiceOptions segment={seg} disabled={isBusy} label={tr("Voice profile")} />
                  <span className={`seg-audio ${seg.audioPath ? 'ready' : ''}`}>
                    {seg.audioPath ? `\u266a ${(seg.audioDurationSec ?? 0).toFixed(1)}s` : tr("No audio")}
                    {seg.appliedSpeed && seg.appliedSpeed > 1.01 ? ` \u00b7 ${seg.appliedSpeed.toFixed(2)}\u00d7` : ''}
                  </span>
                  <div className="vts-row-actions">
                    <button type="button" className="seg-act primary" title={tr("Generate audio")} aria-label={tr("Generate audio")} disabled={isBusy || !seg.khmerText.trim()} onClick={() => { awaiting.current = { index: seg.index, before: seg.audioPath ?? null }; requestVoice([seg.index]); }}>
                      <Mic size={12} />
                    </button>
                    <button type="button" className="seg-act" title={tr("Preview Khmer voice")} aria-label={tr("Preview Khmer voice")} disabled={isBusy || !seg.khmerText.trim() || isPreviewLoading} onClick={() => { stopPlaying(); void handlePreviewRow(seg); }}>
                      {isPreviewLoading ? <Loader2 size={12} className="spin" /> : <Play size={12} />}
                    </button>
                    <button type="button" className="seg-act" title={tr("Merge with next line")} aria-label={tr("Merge with next line")} disabled={isBusy || seg.index === segments.length} onClick={() => { mergeSegment(seg.index); syncTranslatorSubtitlesToTimeline(useTranslatorStore.getState().segments); }}>
                      <Merge size={12} />
                    </button>
                    <button type="button" className="seg-act danger" title={tr("Delete segment")} aria-label={tr("Delete segment")} disabled={isBusy} onClick={() => { deleteSegment(seg.index); syncTranslatorSubtitlesToTimeline(useTranslatorStore.getState().segments); }}>
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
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
