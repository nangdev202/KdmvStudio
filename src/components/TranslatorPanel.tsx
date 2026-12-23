import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Download,
  Eye,
  EyeOff,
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
import { useTranslatorStore, type StatusFilter, type TranslatorTab } from '../store/useTranslatorStore';
import type { TranslatorSegment, TranslatorVideoMeta } from '../types/translator';
import { isLocalPath, mediaUrl } from '../utils/media';
import { generateSrtSubtitles, parseSrt } from '../utils/srtSubtitles';

const VOICES_BY_PROVIDER: Record<'edge_tts' | 'gtts' | 'voxcpm2', Array<{ id: string; label: string }>> = {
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
};

function voxcpmPayloadFields(settings: ReturnType<typeof useTranslatorStore.getState>['settings']) {
  const voiceStyleFallback =
    settings.khmerVoice === 'voxcpm2-male'
      ? 'A clear, natural male narrator voice'
      : settings.khmerVoice === 'voxcpm2-female'
      ? 'A clear, warm female narrator voice'
      : '';
  return {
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
        fontFamily: 'Noto Sans Khmer' as const,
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
      transform: { x: 0, y: 36, scale: 1, rotation: 0, opacity: 1 },
      color: '#1e3a5f',
    };
  });

  useTimelineStore.setState((s) => ({
    clips: [...s.clips.filter((c) => !c.id.startsWith('vts-sub-')), ...nextCaptionClips],
  }));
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
  const [showApiKey, setShowApiKey] = useState(false);
  const [ffmpegInfo, setFfmpegInfo] = useState<{ installed: boolean; version?: string }>({ installed: false });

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

  const handleTranslate = async () => {
    if (!segments.length) {
      appendLog('WARN', 'Transcribe audio or import SRT first.');
      return;
    }
    if (!settings.geminiApiKey.trim()) {
      appendLog('WARN', 'Enter your Gemini API key first.');
      setActiveTab('translate');
      return;
    }
    if (!window.kdmv?.translatorRun) return;
    setBusyAction('translate');
    setProgress(2, 'Translating with Gemini…');
    try {
      const res = await window.kdmv.translatorRun<{ canceled?: boolean; translatedCount?: number }>('translate', {
        segments,
        apiKey: settings.geminiApiKey,
        model: settings.geminiModel,
        batchSize: settings.batchSize,
      });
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

  const handleDubSegments = async (targetSegments: TranslatorSegment[], label: string) => {
    if (!targetSegments.length || !window.kdmv?.translatorRun) return;
    setBusyAction('dub_all');
    setProgress(2, label);
    try {
      await window.kdmv.translatorRun('dub_all', {
        segments: targetSegments,
        provider: settings.ttsProvider,
        voice: settings.khmerVoice,
        baseSpeed: settings.speechSpeed,
        ...voxcpmPayloadFields(settings),
      });
    } catch (err) {
      appendLog('ERROR', `Khmer voice generation failed: ${(err as Error).message}`);
      setProgress(0, 'TTS failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleApplyToTimeline = async () => {
    if (!video) {
      appendLog('WARN', 'Import a video first.');
      return;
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
    await mediaStore.importPaths([video.filePath, ...(mixedAudioPath ? [mixedAudioPath] : [])]);

    const videoDur = video.durationSec || 10;
    const existingVideo = timeline.clips.find((c) => c.src === video.filePath && c.type === 'video');
    if (existingVideo) {
      timeline.updateProperties(existingVideo.id, {
        volume: settings.muteOriginalAudio ? 0 : Math.round(settings.bgAudioVolume * 100),
      });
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
        volume: settings.muteOriginalAudio ? 0 : Math.round(settings.bgAudioVolume * 100),
        transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
        color: '#2b6570',
      });
    }

    if (mixedAudioPath) {
      timeline.addClip({
        trackId: 'audio-1',
        type: 'audio',
        src: mixedAudioPath,
        name: `${video.fileName.replace(/\.[^.]+$/, '')} (Khmer Dub)`,
        startTime: 0,
        duration: videoDur,
        inPoint: 0,
        outPoint: videoDur,
        volume: 100,
        audioRole: 'dialogue',
        transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
        color: '#0e7490',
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
      const res = await window.kdmv.translatorRun<{ canceled?: boolean; outputPath?: string }>('export', {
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
      khmerText: c.secondaryText ? c.text : '',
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

  const handleAutoAll = async () => {
    if (!video || !window.kdmv?.translatorRun) {
      appendLog('WARN', 'Import a video first before running the 1-Click Auto Pipeline.');
      return;
    }
    if (!settings.geminiApiKey.trim()) {
      appendLog('WARN', 'Enter your Gemini API key in the Translate tab to run the 1-Click Auto Pipeline.');
      setActiveTab('translate');
      return;
    }
    setBusyAction('auto');
    try {
      let currentSegs = useTranslatorStore.getState().segments;
      if (!currentSegs.length) {
        setProgress(5, 'Auto [1/4]: Transcribing speech with Whisper…');
        const trRes = await window.kdmv.translatorRun<{
          canceled?: boolean;
          segments?: TranslatorSegment[];
          detectedLanguage?: string;
          extractedAudioPath?: string;
        }>('transcribe', {
          videoPath: video.filePath,
          modelSize: settings.asrModel,
          sourceLanguage: settings.sourceLanguage,
        });
        if (trRes?.canceled) return;
        if (trRes.detectedLanguage) setDetectedLanguage(trRes.detectedLanguage);
        if (trRes.extractedAudioPath) setExtractedAudioPath(trRes.extractedAudioPath);
        if (trRes.segments?.length) {
          setSegments(trRes.segments);
          currentSegs = trRes.segments;
        }
      }
      if (!currentSegs.length) {
        appendLog('WARN', 'No speech segments detected to translate.');
        return;
      }

      if (!currentSegs.some((s) => s.khmerText.trim())) {
        setActiveTab('translate');
        setProgress(35, 'Auto [2/4]: Translating to natural Khmer via Gemini…');
        const gemRes = await window.kdmv.translatorRun<{ canceled?: boolean }>('translate', {
          segments: currentSegs,
          apiKey: settings.geminiApiKey,
          model: settings.geminiModel,
          batchSize: settings.batchSize,
        });
        if (gemRes?.canceled) return;
        currentSegs = useTranslatorStore.getState().segments;
      }

      if (currentSegs.some((s) => s.khmerText.trim())) {
        setActiveTab('dub');
        setProgress(65, 'Auto [3/4]: Generating Khmer AI voice clips…');
        const dubRes = await window.kdmv.translatorRun<{ canceled?: boolean }>('dub_all', {
          segments: currentSegs,
          provider: settings.ttsProvider,
          voice: settings.khmerVoice,
          baseSpeed: settings.speechSpeed,
          ...voxcpmPayloadFields(settings),
        });
        if (dubRes?.canceled) return;
      }

      setProgress(90, 'Auto [4/4]: Applying Khmer dub & subtitles to Timeline…');
      setBusyAction(null);
      await handleApplyToTimeline();
      setProgress(100, 'Auto Translate & Dub complete!');
      appendLog('SUCCESS', '1-Click Auto Pipeline finished — Khmer dub & subtitles are on the Timeline!');
    } catch (err) {
      appendLog('ERROR', `Auto pipeline failed: ${(err as Error).message}`);
      setProgress(0, 'Auto pipeline failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCancel = async () => {
    if (!window.kdmv?.translatorCancel) return;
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
            {video ? video.fileName : 'No video selected'}
          </div>
          <div style={{ display: 'flex', gap: 4 }}>
            {selectedTimelineVideo && selectedTimelineVideo.src !== video?.filePath && (
              <button
                className="vts-ghost-sm"
                onClick={() => void loadVideoFromPath(selectedTimelineVideo.src, false)}
                disabled={isBusy}
                title={`Load selected timeline clip: ${selectedTimelineVideo.name}`}
              >
                Use Selected
              </button>
            )}
            <button className="vts-ghost-sm" onClick={() => void handleImportVideo()} disabled={isBusy}>
              <Upload size={12} /> {video ? 'Change' : 'Import'}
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
            <span className="muted">Import a video or add one to timeline</span>
          )}
          <button
            type="button"
            className={`ed-ff-badge ${ffmpegInfo.installed ? 'ok' : 'warn'}`}
            onClick={refreshFfmpeg}
            title="Click to re-check FFmpeg"
          >
            {ffmpegInfo.installed ? `FFmpeg ${ffmpegInfo.version ?? ''}` : 'FFmpeg?'}
          </button>
        </div>
        <button
          className="ed-auto-pipeline-btn"
          onClick={() => void handleAutoAll()}
          disabled={!hasVideo || isBusy}
          title="Runs Transcribe → Gemini Khmer → Khmer Voice → Apply to Timeline in one click"
        >
          {busyAction === 'auto' ? <Loader2 size={13} className="spin" /> : <Wand2 size={13} />}
          {busyAction === 'auto' ? 'Running Auto Pipeline…' : '1-Click Auto Translate & Dub'}
        </button>
      </div>

      {/* Progress / Cancel strip */}
      {(isBusy || progress > 0) && (
        <div className="ed-tr-progress">
          <div className="ed-tr-progress-row">
            <span>{statusMessage}</span>
            <b>{progress}%</b>
          </div>
          <div className="vts-progress-track">
            <div className="vts-progress-fill" style={{ width: `${progress}%` }} />
          </div>
          {isBusy && (
            <button className="vts-btn-danger" style={{ margin: '6px 0 0' }} onClick={() => void handleCancel()}>
              <Square size={12} /> Cancel Task
            </button>
          )}
        </div>
      )}

      {/* 3-Tab Pipeline Controls */}
      <div className="vts-tabs" role="tablist">
        {(
          [
            { id: 'transcribe', label: 'Transcribe', icon: Mic },
            { id: 'translate', label: 'Translate', icon: Languages },
            { id: 'dub', label: 'Dub', icon: Sparkles },
          ] as Array<{ id: TranslatorTab; label: string; icon: React.ElementType }>
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            role="tab"
            aria-selected={activeTab === id}
            className={`vts-tab ${activeTab === id ? 'active' : ''}`}
            onClick={() => setActiveTab(id)}
          >
            <Icon size={13} /> {label}
          </button>
        ))}
      </div>

      <div className="vts-tab-body">
        {activeTab === 'transcribe' && (
          <div className="vts-stack">
            <div className="vts-card">
              <h4>1. Whisper Speech-to-Text</h4>
              <label className="vts-field">
                <span>Model</span>
                <select
                  value={settings.asrModel}
                  onChange={(e) => patchSettings({ asrModel: e.target.value as 'tiny' | 'base' | 'small' | 'medium' })}
                  disabled={isBusy}
                >
                  <option value="tiny">tiny — Ultra Fast (~6×)</option>
                  <option value="base">base — Fast (~3×)</option>
                  <option value="small">small — Balanced</option>
                  <option value="medium">medium — Highest Accuracy</option>
                </select>
              </label>
              <label className="vts-field">
                <span>Language</span>
                <select
                  value={settings.sourceLanguage}
                  onChange={(e) => patchSettings({ sourceLanguage: e.target.value })}
                  disabled={isBusy}
                >
                  <option value="auto">Auto-detect</option>
                  <option value="en">English</option>
                  <option value="zh">Chinese</option>
                  <option value="th">Thai</option>
                  <option value="vi">Vietnamese</option>
                  <option value="ja">Japanese</option>
                  <option value="ko">Korean</option>
                  <option value="km">Khmer</option>
                </select>
              </label>
              <button className="vts-btn-primary" onClick={() => void handleTranscribe()} disabled={!hasVideo || isBusy}>
                {busyAction === 'transcribe' ? <Loader2 size={14} className="spin" /> : <Mic size={14} />}
                {busyAction === 'transcribe' ? 'Transcribing…' : 'Transcribe Audio'}
              </button>
            </div>

            <div className="vts-card">
              <h4>SRT Subtitles</h4>
              <div className="vts-row-2">
                <button className="vts-btn-secondary" onClick={() => void handleImportSrt()} disabled={isBusy}>
                  <FileUp size={13} /> Import
                </button>
                <button className="vts-btn-secondary" onClick={() => void handleExportSrt()} disabled={!segments.length || isBusy}>
                  <FileDown size={13} /> Export
                </button>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'translate' && (
          <div className="vts-stack">
            <div className="vts-card">
              <h4>2. Gemini Khmer Translation</h4>
              <label className="vts-field">
                <span>Gemini API Key</span>
                <div className="vts-secret-row">
                  <input
                    type={showApiKey ? 'text' : 'password'}
                    placeholder="AIza…"
                    value={settings.geminiApiKey}
                    onChange={(e) => patchSettings({ geminiApiKey: e.target.value })}
                    disabled={isBusy}
                  />
                  <button type="button" className="vts-icon-sm" onClick={() => setShowApiKey((v) => !v)}>
                    {showApiKey ? <EyeOff size={13} /> : <Eye size={13} />}
                  </button>
                </div>
              </label>
              <div className="vts-row-2">
                <label className="vts-field">
                  <span>Model</span>
                  <select
                    value={settings.geminiModel}
                    onChange={(e) => patchSettings({ geminiModel: e.target.value })}
                    disabled={isBusy}
                  >
                    <option value="gemini-2.5-flash">2.5-flash</option>
                    <option value="gemini-2.5-pro">2.5-pro</option>
                    <option value="gemini-2.0-flash">2.0-flash</option>
                  </select>
                </label>
                <label className="vts-field">
                  <span>Batch</span>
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
                {busyAction === 'translate' ? 'Translating…' : 'Translate to Khmer'}
              </button>
              <button className="vts-btn-secondary" onClick={() => void window.kdmv?.translatorOpenPrompt()}>
                <FileText size={13} /> Edit prompts/translate.txt
              </button>
            </div>
          </div>
        )}

        {activeTab === 'dub' && (
          <div className="vts-stack">
            <div className="vts-card">
              <h4>3. Khmer AI Voice (TTS)</h4>
              <label className="vts-field">
                <span>Provider</span>
                <select
                  value={settings.ttsProvider}
                  onChange={(e) => {
                    const nextP = e.target.value as 'edge_tts' | 'gtts' | 'voxcpm2';
                    patchSettings({ ttsProvider: nextP, khmerVoice: VOICES_BY_PROVIDER[nextP][0].id });
                  }}
                  disabled={isBusy}
                >
                  <option value="edge_tts">Edge TTS (Cloud Neural)</option>
                  <option value="voxcpm2">VoxCPM2 (Local AI + Clone)</option>
                  <option value="gtts">gTTS (Google)</option>
                </select>
              </label>
              <label className="vts-field">
                <span>Voice</span>
                <select
                  value={settings.khmerVoice}
                  onChange={(e) => patchSettings({ khmerVoice: e.target.value })}
                  disabled={isBusy}
                >
                  {voices.map((v) => (
                    <option key={v.id} value={v.id}>{v.label}</option>
                  ))}
                </select>
              </label>

              {settings.ttsProvider === 'voxcpm2' && (
                <>
                  <label className="vts-field">
                    <span>Model ID or Local Folder</span>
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
                      <span>Device</span>
                      <select
                        value={settings.voxcpmDevice}
                        onChange={(e) => patchSettings({ voxcpmDevice: e.target.value as 'auto' | 'mps' | 'cuda' | 'cpu' })}
                        disabled={isBusy}
                      >
                        <option value="auto">Auto</option>
                        <option value="mps">MPS (Mac)</option>
                        <option value="cuda">CUDA (GPU)</option>
                        <option value="cpu">CPU</option>
                      </select>
                    </label>
                    <label className="vts-field">
                      <span>Steps ({settings.voxcpmSteps})</span>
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
                    <span>Voice Design Style (optional)</span>
                    <input
                      type="text"
                      placeholder="e.g. Warm friendly narrator"
                      value={settings.voxcpmStylePrompt}
                      onChange={(e) => patchSettings({ voxcpmStylePrompt: e.target.value })}
                      disabled={isBusy}
                    />
                  </label>
                  <label className="vts-field">
                    <span>Reference Voice Clone (optional)</span>
                    <div className="vts-secret-row">
                      <input
                        type="text"
                        placeholder="Pick .wav / .mp3 clip…"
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
                        Browse
                      </button>
                      {settings.voxcpmRefWav && (
                        <button
                          type="button"
                          className="vts-ghost-sm"
                          disabled={isBusy}
                          onClick={() => patchSettings({ voxcpmRefWav: '' })}
                          title="Clear reference audio"
                        >
                          ×
                        </button>
                      )}
                    </div>
                  </label>
                  <label className="vts-field">
                    <span>Custom Python Path (optional)</span>
                    <input
                      type="text"
                      placeholder="Default .venv (or path to py3.11 voxcpm env)"
                      value={settings.voxcpmPythonPath}
                      onChange={(e) => patchSettings({ voxcpmPythonPath: e.target.value })}
                      disabled={isBusy}
                    />
                  </label>
                </>
              )}
              <label className="vts-field">
                <div className="vts-label-row">
                  <span>Speed</span>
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
                className="vts-btn-primary"
                onClick={() => void handleDubSegments(segments, 'Generating Khmer voice…')}
                disabled={!hasTranslated || isBusy}
              >
                {busyAction === 'dub_all' ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
                {busyAction === 'dub_all' ? 'Generating…' : 'Generate Khmer Voice'}
              </button>
              {hasDubbed && redubNeededSegments.length > 0 && (
                <button
                  className="vts-btn-secondary"
                  onClick={() => void handleDubSegments(redubNeededSegments, `Re-dubbing ${redubNeededSegments.length} line(s)…`)}
                  disabled={isBusy}
                >
                  <RefreshCw size={13} /> Re-dub Needed ({redubNeededSegments.length})
                </button>
              )}
            </div>

            <div className="vts-card">
              <h4>4. Mix &amp; Output</h4>
              <label className="vts-field">
                <div className="vts-label-row">
                  <span>Original Audio</span>
                  <b>{settings.muteOriginalAudio ? 'Muted' : `${Math.round(settings.bgAudioVolume * 100)}%`}</b>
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
                <span>Mute original audio</span>
              </label>
              <label className="vts-check">
                <input
                  type="checkbox"
                  checked={settings.burnSubtitles}
                  onChange={(e) => patchSettings({ burnSubtitles: e.target.checked })}
                  disabled={isBusy}
                />
                <span>Burn-in Khmer subtitles</span>
              </label>
              <button className="vts-btn-secondary" onClick={() => void handleApplyToTimeline()} disabled={!hasVideo || isBusy}>
                <Clapperboard size={13} /> Apply Dub &amp; Subs to Timeline
              </button>
              <button className="vts-btn-export" onClick={() => void handleExportMp4()} disabled={!hasVideo || !hasDubbed || isBusy}>
                {busyAction === 'export' ? <Loader2 size={14} className="spin" /> : <Download size={14} />}
                {busyAction === 'export' ? 'Exporting…' : 'Export Dubbed MP4'}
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
          <h3>Khmer Segments</h3>
          <div className="vts-seg-title-actions">
            <span className="vts-count-pill">{segments.length}</span>
            <button
              className="vts-ghost-sm"
              onClick={() => addManualSegment(useTimelineStore.getState().playheadTime)}
              disabled={isBusy}
              title="Add segment at current playhead"
            >
              <Plus size={12} /> Add
            </button>
          </div>
        </div>
        <div className="vts-search-box">
          <Search size={13} />
          <input
            type="text"
            placeholder="Search original or Khmer…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
        <div className="vts-filter-chips">
          {(
            [
              { id: 'all', label: `All (${counts.all})` },
              { id: 'ok', label: `OK (${counts.ok})` },
              { id: 'overflow', label: `Over (${counts.overflow})` },
              { id: 'error', label: `Err (${counts.error})` },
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
              ? 'No segments yet. Click Transcribe Audio or Import SRT on the left.'
              : 'No segments match this filter.'}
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
                      title="Start time (seconds)"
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
                      title="End time (seconds)"
                      value={Number(seg.endSec.toFixed(2))}
                      onChange={(e) => {
                        updateSegmentTime(seg.index, seg.startSec, Number(e.target.value) || seg.startSec + 0.5);
                        syncTranslatorSubtitlesToTimeline(useTranslatorStore.getState().segments);
                      }}
                    />
                  </div>
                  <span className={`vts-status-tag ${bucket}`}>{seg.status}</span>
                  {seg.appliedSpeed && seg.appliedSpeed > 1.01 && (
                    <span className="vts-speed-note">{seg.appliedSpeed.toFixed(2)}×</span>
                  )}
                  <div className="vts-row-actions" style={{ marginLeft: 'auto' }}>
                    <button
                      className="vts-row-play"
                      title="Preview Khmer voice"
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
                      title="Delete segment"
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
                  placeholder="Original speech…"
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
                  placeholder="Khmer translation…"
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
          <span>Activity Logs ({logs.length})</span>
          <div style={{ display: 'flex', gap: 4 }}>
            <button className="vts-ghost-sm" onClick={toggleLogsCollapsed}>
              {logsCollapsed ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            </button>
            <button className="vts-ghost-sm" onClick={clearLogs} title="Clear logs">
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
                <span className="vts-log-msg">{entry.message}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <audio ref={audioRef} style={{ display: 'none' }} />
    </aside>
  );
}
