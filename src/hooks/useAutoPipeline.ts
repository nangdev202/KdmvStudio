/**
 * The one-click pipeline as the interface uses it, and the adapters that connect it to the desktop services
 * and the project. A run lives outside React, so it goes on when the dialog is closed.
 */
import { projectKey, effectiveSettings } from './useDubSync';
import { useAiStore } from '../store/useAiStore';
import { useAutoPipelineStore } from '../store/useAutoPipelineStore';
import { useDubStore } from '../store/useDubStore';
import { useMediaStore } from '../store/useMediaStore';
import { useProjectStore } from '../store/useProjectStore';
import { useTimelineStore } from '../store/useTimelineStore';
import { useTranslatorStore } from '../store/useTranslatorStore';
import type { DetectedSpeakerInfo, TtsProviderId } from '../types/audioGen';
import type { PipelineAdapters, PipelineCue } from '../types/autoPipeline';
import type {
  AsrLanguageCode,
  ChunkingConfig,
  TranscribeQcReport,
  VadSensitivityConfig,
  VocalIsolationMode,
  WhisperModelSize,
} from '../types/captionsPipeline';
import type { TimelineClipState } from '../types/editor';
import { providerChain } from '../utils/aiRouter';
import { createPauseGate, isAbortError, runAutoPipeline } from '../utils/autoPipeline';
import { hasKhmer, isCaption } from '../utils/captionEdit';
import { enrichPipelineCues, type PipelineEnrichmentSummary } from '../utils/captionQc';
import { cueHash, spokenText, syncState, targetMs, voiceFor, voiceProfileId, type VoiceContext } from '../utils/cueTiming';
import { dubCues } from '../utils/dubbing';
import { fixCaptionQc, segmentsToCaptions } from '../utils/khmerCaptions';
import { isLocalPath, mediaKind } from '../utils/media';
import { voiceoverClipId } from '../utils/subtitleAudio';
import { translateCaptions } from '../utils/translate';

/** Clips whose sound can be transcribed, deduplicating muted video twins left behind by `extractAudioFromClip`. */
export const speechSources = (clips: TimelineClipState[]) => {
  const eligible = clips.filter(
    (c) =>
      c.type !== 'text' &&
      isLocalPath(c.src) &&
      mediaKind(c.src) !== 'image' &&
      !c.freeze &&
      !c.reversed &&
      !c.id.startsWith('vo-') &&
      c.audioRole !== 'music' &&
      c.audioRole !== 'sfx'
  );
  const bySlice = new Map<string, TimelineClipState>();
  for (const clip of eligible) {
    const sig = `${clip.src}|${clip.startTime.toFixed(3)}|${clip.inPoint.toFixed(3)}|${clip.duration.toFixed(3)}`;
    const prev = bySlice.get(sig);
    if (!prev || ((prev.volume ?? 1) <= 0 && (clip.volume ?? 1) > 0)) {
      bySlice.set(sig, clip);
    }
  }
  return [...bySlice.values()].sort((a, b) => a.startTime - b.startTime);
};

/** Finds speech source clips that have zero overlapping cues in `cues` (e.g. newly added clips alongside captioned ones). */
export function uncoveredSpeechSources(sources: TimelineClipState[], cues: PipelineCue[]): TimelineClipState[] {
  if (!cues.length) return sources;
  return sources.filter(
    (clip) => !cues.some((cue) => cue.endSec > clip.startTime + 0.02 && cue.startSec < clip.startTime + clip.duration - 0.02)
  );
}

/** What a caller may choose for one run; anything left out comes from the project and app settings. */
export interface PipelineRunOptions {
  qcAutoFix: boolean;
  /** Redo the lines that failed and leave every other line as it is. */
  onlyFailed?: boolean;
  /** Transcribe this media only, and work on the captions over it, instead of everything on the timeline. */
  source?: TimelineClipState;
  sourceLanguage?: AsrLanguageCode;
  asrModel?: WhisperModelSize;
  /** Enable Zero-Skip / High-Recall transcription mode (default: true). */
  highRecall?: boolean;
  vocalIsolation?: VocalIsolationMode;
  trimSilence?: boolean;
  vadConfig?: VadSensitivityConfig;
  chunkConfig?: ChunkingConfig;
  voiceId?: string;
  speed?: number;
  provider?: string;
  /** Ids for newly heard lines, numbered from 1. */
  cueId?: (index: number) => string;
  onDetectedLanguage?: (language: string) => void;
  onTranscribeQc?: (clipId: string, report: TranscribeQcReport) => void;
  onEnrichment?: (summary: PipelineEnrichmentSummary) => void;
}

/** The part of the timeline a run works on. */
function scoped(clips: TimelineClipState[], source?: TimelineClipState) {
  if (!source) return clips;
  const over = (c: TimelineClipState) => c.startTime < source.startTime + source.duration && c.startTime + c.duration > source.startTime;
  // the Translator panel's own subtitles belong to its video wherever they sit
  return clips.filter((c) => !isCaption(c) || c.id.startsWith('vts-sub-') || over(c));
}

const cacheKey = (options: Partial<PipelineRunOptions> = {}) => {
  const sources = options.source ? [options.source] : speechSources(useTimelineStore.getState().clips);
  const clipSig = sources
    .map((c) => `${c.src}@${c.startTime.toFixed(3)}:${c.inPoint.toFixed(3)}+${c.duration.toFixed(3)}x${c.speed ?? 1}`)
    .join();
  const asrSig = `${options.sourceLanguage ?? 'auto'}:${options.asrModel ?? 'large-v3-turbo'}:hr=${options.highRecall ?? true}`;
  return `${projectKey(useProjectStore.getState())}|${asrSig}|${clipSig}`;
};

function voiceContext(choice: Partial<PipelineRunOptions> = {}): VoiceContext {
  const project = projectKey(useProjectStore.getState());
  const chosen = effectiveSettings(useTimelineStore.getState().clips, useDubStore.getState().settings[project]);
  const settings = {
    ...chosen,
    textSource: 'primary' as const,
    language: 'km' as const,
    voiceId: chosen.voiceId.startsWith('km-') || chosen.language === 'km' ? chosen.voiceId : 'km-KH-PisethNeural',
    fitMode: 'tempo-stretch' as const,
  };
  const appProvider = useAiStore.getState().settings.voiceover;
  return {
    settings: { ...settings, voiceId: choice.voiceId ?? settings.voiceId, speed: choice.speed ?? settings.speed },
    profiles: useProjectStore.getState().speakerVoiceProfiles,
    provider: choice.provider ?? appProvider,
    appProvider,
  };
}

const asClip = (cue: PipelineCue): TimelineClipState => ({
  id: cue.cueId,
  trackId: '',
  type: 'text',
  src: '',
  name: cue.khmerText || cue.sourceText,
  secondaryText: cue.khmerText && cue.sourceText && cue.sourceText !== cue.khmerText ? cue.sourceText : undefined,
  startTime: cue.startSec,
  duration: cue.endSec - cue.startSec,
  inPoint: 0,
  outPoint: cue.endSec - cue.startSec,
  transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
  color: '',
  captionWords: cue.words,
  speakerId: cue.speakerId,
  detectedGender: cue.gender,
  genderConfidence: cue.genderConfidence,
  speakerPitchHz: cue.pitchHz,
  asrConfidence: cue.asrConfidence,
});

function contentHash(cue: PipelineCue, context: VoiceContext) {
  const clip = asClip(cue);
  return cueHash({
    text: spokenText(clip, 'primary'),
    voiceProfileId: voiceProfileId(clip, context),
    fitMode: context.settings.fitMode,
    targetDurationMs: targetMs(clip.duration),
  });
}

/** Syncs enriched character gender detections and pre-mapped voices into DubStore, ProjectStore, and `context`. */
export function applyPostTranscriptionEnrichment(
  cues: PipelineCue[],
  context: VoiceContext,
  options: {
    runKey?: string;
    workerCharacters?: DetectedSpeakerInfo[];
    sources?: TimelineClipState[];
    onEnrichment?: (summary: PipelineEnrichmentSummary) => void;
  } = {}
): { cues: PipelineCue[]; summary: PipelineEnrichmentSummary } {
  const project = projectKey(useProjectStore.getState());
  const clipBoundsById = new Map(
    (options.sources ?? []).map((c) => [c.id, { startTime: c.startTime, endTime: c.startTime + c.duration }])
  );
  const existingChars = Object.values(useDubStore.getState().detectedSpeakers[project] ?? {});
  const mergedChars = [...existingChars];
  for (const wc of options.workerCharacters ?? []) {
    if (!mergedChars.some((c) => c.speakerId === wc.speakerId)) mergedChars.push(wc);
  }

  const enriched = enrichPipelineCues(cues, {
    targetLanguage: context.settings.language,
    provider: context.provider as TtsProviderId,
    defaultVoiceId: context.settings.voiceId,
    existingCharacters: mergedChars,
    existingSpeakerVoices: context.settings.speakerVoices,
    existingProfiles: useProjectStore.getState().speakerVoiceProfiles,
    clipBoundsById,
  });

  if (enriched.characters.length > 0) {
    useDubStore.getState().applyDetectedSpeakers(project, enriched.characters, context.settings.language);
    const syncedVoices = useDubStore.getState().settings[project]?.speakerVoices ?? {};
    context.settings = {
      ...context.settings,
      speakerVoices: { ...enriched.speakerVoices, ...syncedVoices },
    };
    const currentProfiles = useProjectStore.getState().speakerVoiceProfiles;
    for (const [spId, prof] of Object.entries(enriched.speakerProfiles)) {
      if (!currentProfiles[spId]) {
        useProjectStore.getState().setSpeakerVoiceProfile(spId, prof);
      }
    }
    context.profiles = useProjectStore.getState().speakerVoiceProfiles;
  }

  if (options.runKey) {
    useAutoPipelineStore.getState().setEnrichment(options.runKey, enriched.summary);
  }
  options.onEnrichment?.(enriched.summary);
  return { cues: enriched.cues, summary: enriched.summary };
}

/** Brings the cached cues up to date with the timeline: edits, deletions, undo and voiceovers made elsewhere. */
export function refreshCues(cached: PipelineCue[], clips: TimelineClipState[], context: VoiceContext): PipelineCue[] {
  const captions = new Map(clips.filter(isCaption).map((c) => [c.id, c]));
  const byId = new Map(clips.map((c) => [c.id, c]));
  const fromClip = (clip: TimelineClipState, old?: PipelineCue): PipelineCue => {
    const khmer = hasKhmer(clip.name) ? clip.name : '';
    const cue: PipelineCue = {
      cueId: clip.id,
      groupId: clip.groupId ?? old?.groupId ?? `group-${clip.id}`,
      sourceClipId: old?.sourceClipId,
      startSec: clip.startTime,
      endSec: clip.startTime + clip.duration,
      sourceText: khmer ? clip.secondaryText ?? old?.sourceText ?? '' : clip.name,
      khmerText: khmer || (hasKhmer(clip.secondaryText ?? '') ? clip.secondaryText! : ''),
      words: clip.captionWords ?? old?.words,
      speakerId: clip.speakerId,
      gender: clip.detectedGender ?? old?.gender,
      genderConfidence: clip.genderConfidence ?? old?.genderConfidence,
      pitchHz: clip.speakerPitchHz ?? old?.pitchHz,
      speaker: old?.speaker,
      asrConfidence: clip.asrConfidence ?? old?.asrConfidence,
      lowConfidence: old?.lowConfidence,
      clippedWords: old?.clippedWords,
      speakingRateCps: old?.speakingRateCps,
      speakingRateWpm: old?.speakingRateWpm,
      pauseBeforeSec: old?.pauseBeforeSec,
      pauseAfterSec: old?.pauseAfterSec,
      assignedVoiceId: old?.assignedVoiceId,
      qcIssues: old?.qcIssues,
      status: khmer ? 'translated' : 'pending',
      wavPath: old?.wavPath,
      durationSec: old?.durationSec,
      contentHash: old?.contentHash,
    };
    const voice = byId.get(voiceoverClipId(clip.id));
    if (!voice && old?.status === 'failed') return { ...cue, status: 'failed', error: old.error };
    if (!voice) return cue.wavPath && cue.contentHash === contentHash(cue, context) ? { ...cue, status: 'voiced' } : cue;
    // a voiceover whose words and voice still match is not spoken again
    return syncState(clip, voice, context) === 'content'
      ? { ...cue, wavPath: undefined, contentHash: undefined }
      : {
          ...cue,
          status: 'inserted',
          wavPath: voice.src,
          durationSec: voice.voiceRecipe?.sourceSec ?? voice.outPoint,
          contentHash: contentHash(cue, context),
        };
  };

  if (!captions.size) {
    // nothing on the timeline: an undone insert, or a run that never got that far
    return cached.map((c) => (c.status === 'inserted' ? { ...c, status: 'voiced' } : c));
  }
  const known = new Map(cached.map((c) => [c.cueId, c]));
  const onTimeline = [...captions.values()].map((clip) => fromClip(clip, known.get(clip.id)));
  // lines not inserted yet are kept; inserted lines that are gone were deleted by the user
  return [...onTimeline, ...cached.filter((c) => !captions.has(c.cueId) && c.status !== 'inserted')].sort((a, b) => a.startSec - b.startSec);
}

/** Calls `stop` if the run is cancelled; the returned function takes that back. */
function onAbort(signal: AbortSignal, stop: () => void) {
  signal.addEventListener('abort', stop, { once: true });
  return () => signal.removeEventListener('abort', stop);
}

export function createPipelineAdapters(
  options: PipelineRunOptions & {
    context: VoiceContext;
    targetSources?: TimelineClipState[];
    cueIndexOffset?: number;
    runKey?: string;
  }
): PipelineAdapters {
  const { context } = options;
  const bridge = window.kdmv!;
  const requestId = `pipeline-${crypto.randomUUID()}`;
  const highRecall = options.highRecall ?? true;
  return {
    transcribe: async (signal) => {
      const sources =
        options.targetSources ?? (options.source ? [options.source] : speechSources(useTimelineStore.getState().clips));
      if (!sources.length) throw new Error('Put a video or audio clip on the timeline first.');
      const rawCues: PipelineCue[] = [];
      const collectedCharacters: DetectedSpeakerInfo[] = [];
      const baseIndex = options.cueIndexOffset ?? 0;

      for (const clip of sources) {
        signal.throwIfAborted();
        const stop = onAbort(signal, () => void bridge.cancelKhmerTranscription(requestId));
        const result = await bridge
          .transcribeKhmerKeepMix({
            requestId,
            clipId: clip.id,
            sourcePath: clip.src,
            language: options.sourceLanguage ?? 'auto',
            model: options.asrModel ?? 'large-v3-turbo',
            preserveOriginalAudio: true,
            trimSilence: options.trimSilence ?? true,
            highRecall,
            vocalIsolation: options.vocalIsolation ?? 'auto',
            vadConfig: options.vadConfig,
            chunkConfig: options.chunkConfig,
            readScreenText: !highRecall && useTranslatorStore.getState().settings.readScreenText !== false,
          })
          .finally(stop);
        signal.throwIfAborted();
        if (!result.ok) throw new Error(result.error ?? 'Transcription failed.');
        if (result.detectedLanguage) options.onDetectedLanguage?.(result.detectedLanguage);
        if (result.qcReport) options.onTranscribeQc?.(clip.id, result.qcReport);
        if (result.characters?.length) collectedCharacters.push(...result.characters);

        const slotBySpeaker = new Map((result.characters ?? []).map((c) => [c.speakerId, c.voiceSlot as PipelineCue['speaker']]));
        const lowConfById = new Map((result.segments ?? []).map((s) => [s.id, Boolean(s.lowConfidence)]));
        const made_ = { count: 0 };
        const nextId = options.cueId && (() => options.cueId!(baseIndex + rawCues.length + 1 + made_.count++));
        const mappedCaptions = segmentsToCaptions(clip, result.segments, nextId, 'auto');

        mappedCaptions.forEach((made, segIdx) => {
          const khmer = hasKhmer(made.name);
          const srcSeg = result.segments[segIdx];
          rawCues.push({
            cueId: made.id,
            groupId: `group-${made.id}`,
            sourceClipId: clip.id,
            startSec: made.startTime,
            endSec: made.startTime + made.duration,
            sourceText: made.name,
            khmerText: khmer ? made.name : '',
            words: made.captionWords,
            speakerId: made.speakerId,
            speaker: made.speakerId ? slotBySpeaker.get(made.speakerId) : srcSeg?.speaker,
            gender: made.detectedGender,
            genderConfidence: made.genderConfidence,
            pitchHz: made.speakerPitchHz,
            asrConfidence: made.asrConfidence,
            lowConfidence: srcSeg ? lowConfById.get(srcSeg.id) : undefined,
            status: khmer ? 'translated' : 'pending',
          });
        });
      }

      // Post-transcription enrichment pass: character gender, speaking rate/pauses, QC flagging, and TTS voice pre-mapping
      const { cues } = applyPostTranscriptionEnrichment(rawCues, context, {
        runKey: options.runKey,
        workerCharacters: collectedCharacters,
        sources,
        onEnrichment: options.onEnrichment,
      });
      return cues;
    },
    translate: async (cues, signal) => {
      const translateId = `${requestId}-translate`;
      const stop = onAbort(signal, () => void bridge.cancelCaptionTranslation(translateId));
      const { done } = await translateCaptions(
        {
          items: cues.map((c) => ({ id: c.cueId, text: c.sourceText })),
          sourceLang: 'auto',
          targetLang: 'km',
          geminiModel: useTranslatorStore.getState().settings.geminiModel,
          glossary: useProjectStore.getState().glossary,
        },
        (text) => useAutoPipelineStore.getState().setStage('translating', text),
        undefined,
        translateId
      ).finally(stop);
      return done;
    },
    autoFix: (cues) => {
      let working = cues;
      if (options.qcAutoFix) {
        // only lines still to be placed; what is on the timeline is left to the QC card
        const open = working.filter((c) => c.status !== 'inserted' && (c.khmerText || c.sourceText));
        const { patches } = fixCaptionQc(
          working.filter((c) => c.khmerText || c.sourceText).map(asClip),
          { ids: new Set(open.map((c) => c.cueId)) }
        );
        working = working.map((c) => {
          const fix = patches.get(c.cueId);
          if (!fix) return c;
          return {
            ...c,
            ...(c.khmerText && fix.name ? { khmerText: fix.name } : {}),
            endSec: c.startSec + (fix.duration ?? c.endSec - c.startSec),
            words: fix.captionWords ?? c.words,
          };
        });
      }
      // Refresh speaking rate (Khmer CPS/WPM), pauses, and QC flags after translation & optional safe fix
      return applyPostTranscriptionEnrichment(working, context, {
        runKey: options.runKey,
        sources: options.targetSources,
        onEnrichment: options.onEnrichment,
      }).cues;
    },
    contentHash: (cue) => contentHash(cue, context),
    voice: async (cue, signal) => {
      const clip = asClip(cue);
      const ai = useAiStore.getState().settings;
      const profiles = useProjectStore.getState().speakerVoiceProfiles;
      const ttsId = `${requestId}-${cue.cueId}`;
      const stop = onAbort(signal, () => void bridge.cancelSubtitleAudio(ttsId));
      const [result] = await dubCues(
        [
          {
            speaker: cue.speakerId,
            item: {
              clipId: cue.cueId,
              text: spokenText(clip, 'primary'),
              voiceId: cue.assignedVoiceId || voiceFor(clip, context.settings),
              language: 'km',
              speed: context.settings.speed,
              pitchSemitones: cue.gender === 'child' && context.settings.pitch === 0 ? 3 : context.settings.pitch,
              targetDurationMs: Math.round(clip.duration * 1000),
              fitMode: context.settings.fitMode,
            },
          },
        ],
        {
          chain: providerChain('voiceover', {
            preferred: context.provider as TtsProviderId,
            allowCloudFallback: ai.allowCloudFallback,
            fallbackOrder: ai.voiceFallbackOrder,
          }) as TtsProviderId[],
          profiles,
          onProfile: useProjectStore.getState().setSpeakerVoiceProfile,
          isCancelled: () => signal.aborted,
          generate: async (item) => {
            const project = useProjectStore.getState();
            const batch = await bridge.generateSubtitlesAudio({
              requestId: ttsId,
              items: [item],
              projectCacheId: project.filePath || project.title,
            });
            return batch.items[0] ?? { clipId: item.clipId, ok: false, error: batch.error };
          },
        }
      ).finally(stop);
      signal.throwIfAborted();
      if (!result?.ok || !result.filePath) throw new Error(result?.error ?? 'No audio was made.');
      await useMediaStore.getState().importPaths([result.filePath]);
      const seconds = result.durationSec ?? useMediaStore.getState().items.find((m) => m.path === result.filePath)?.duration;
      if (!seconds) throw new Error('The length of the generated audio could not be read.');
      return { path: result.filePath, durationSec: seconds };
    },
    insert: async (cues) => {
      const { autoDucking, applyAutoPipeline } = useTimelineStore.getState();
      applyAutoPipeline({
        cues,
        context: { ...context, profiles: useProjectStore.getState().speakerVoiceProfiles },
        ducking: { duckMusicDb: autoDucking.duckDb, attackMs: autoDucking.attackMs, releaseMs: autoDucking.releaseMs },
      });
      // the Voiceover tab compares against the same choices the clips were made with
      useDubStore.getState().setSettings(projectKey(useProjectStore.getState()), context.settings);
      const clips = new Map(useTimelineStore.getState().clips.map((c) => [c.id, c]));
      return cues.map((cue) => {
        const placed = clips.get(cue.cueId)!;
        const next = {
          ...cue,
          startSec: placed.startTime,
          endSec: placed.startTime + placed.duration,
          words: placed.captionWords ?? cue.words,
        };
        return { ...next, contentHash: contentHash(next, context) };
      });
    },
  };
}

const gate = createPauseGate();
let controller: AbortController | undefined;

export async function startAutoPipeline(options: PipelineRunOptions) {
  const store = useAutoPipelineStore.getState();
  if (store.running) return;
  if (!window.kdmv) return store.finish('failed', 'The one-click pipeline works only in the desktop app.');
  const key = cacheKey(options);
  const failedBefore = new Set((store.cache[key] ?? []).filter((c) => c.status === 'failed').map((c) => c.cueId));
  if (options.onlyFailed && !failedBefore.size) return;
  controller = new AbortController();
  const { signal } = controller;
  gate.resume();
  store.begin(key);

  try {
    await useAiStore.getState().refresh();
    const context = voiceContext(options);
    const allSources = options.source ? [options.source] : speechSources(useTimelineStore.getState().clips);
    let cached = refreshCues(
      useAutoPipelineStore.getState().cache[key] ?? [],
      scoped(useTimelineStore.getState().clips, options.source),
      context
    );

    // Transcribe any newly added or uncovered speech clips instead of skipping them when earlier clips already have captions
    if (cached.length > 0 && !options.onlyFailed) {
      const missingClips = uncoveredSpeechSources(allSources, cached);
      if (missingClips.length > 0) {
        useAutoPipelineStore
          .getState()
          .setStage('transcribing', `Transcribing ${missingClips.length} uncovered clip${missingClips.length === 1 ? '' : 's'}…`);
        const extraAdapters = createPipelineAdapters({
          ...options,
          context,
          targetSources: missingClips,
          cueIndexOffset: cached.length,
          runKey: key,
        });
        const extraCues = await extraAdapters.transcribe(signal);
        if (extraCues.length > 0) {
          cached = [...cached, ...extraCues].sort((a, b) => a.startSec - b.startSec);
        }
      }
      // Run post-transcription enrichment over existing/merged cues so gender, voices, speaking rate, and QC are always current
      cached = applyPostTranscriptionEnrichment(cached, context, {
        runKey: key,
        sources: allSources,
        onEnrichment: options.onEnrichment,
      }).cues;
    }

    useAutoPipelineStore.getState().setCues(key, cached);
    const cues = await runAutoPipeline(
      cached,
      createPipelineAdapters({ ...options, context, targetSources: allSources, runKey: key }),
      {
        signal,
        waitWhilePaused: () => gate.wait(signal),
        onStage: (stage, message) => useAutoPipelineStore.getState().setStage(stage, message),
        onCues: (next) => useAutoPipelineStore.getState().setCues(key, next),
      },
      options.onlyFailed ? { only: failedBefore } : {}
    );
    const failed = cues.filter((c) => c.status === 'failed').length;
    useAutoPipelineStore.getState().finish(
      failed ? 'failed' : 'complete',
      failed ? `${failed} line${failed === 1 ? '' : 's'} failed. Retry Failed redoes only those.` : 'Done. Undo removes what was added.'
    );
  } catch (error) {
    const cancelled = signal.aborted || isAbortError(error);
    useAutoPipelineStore.getState().finish(
      cancelled ? 'cancelled' : 'failed',
      cancelled
        ? 'Cancelled. What was already made is kept for next time.'
        : `${error instanceof Error ? error.message : error} Nothing was changed on the timeline; finished work is kept.`
    );
  }
}

export function useAutoPipeline() {
  const { stage, message, running, paused, cache, enrichment, key } = useAutoPipelineStore();
  const cues = cache[key] ?? [];
  const enrichmentSummary = enrichment[key] ?? null;
  return {
    stage,
    message,
    running,
    paused,
    cues,
    enrichment: enrichmentSummary,
    failedCount: cues.filter((c) => c.status === 'failed').length,
    start: (options: PipelineRunOptions) => startAutoPipeline(options),
    retryFailed: (options: PipelineRunOptions) => startAutoPipeline({ ...options, onlyFailed: true }),
    pause: () => {
      gate.pause();
      useAutoPipelineStore.getState().setPaused(true);
    },
    resume: () => {
      gate.resume();
      useAutoPipelineStore.getState().setPaused(false);
    },
    cancel: () => {
      useAutoPipelineStore.getState().cancel();
      controller?.abort();
    },
  };
}
