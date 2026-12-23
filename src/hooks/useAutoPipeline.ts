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
import type { TtsProviderId } from '../types/audioGen';
import type { PipelineAdapters, PipelineCue } from '../types/autoPipeline';
import type { AsrLanguageCode, WhisperModelSize } from '../types/captionsPipeline';
import type { TimelineClipState } from '../types/editor';
import { providerChain } from '../utils/aiRouter';
import { createPauseGate, isAbortError, runAutoPipeline } from '../utils/autoPipeline';
import { hasKhmer, isCaption } from '../utils/captionEdit';
import { cueHash, spokenText, syncState, targetMs, voiceFor, voiceProfileId, type VoiceContext } from '../utils/cueTiming';
import { dubCues } from '../utils/dubbing';
import { fixCaptionQc, segmentsToCaptions } from '../utils/khmerCaptions';
import { isLocalPath, mediaKind } from '../utils/media';
import { voiceoverClipId } from '../utils/subtitleAudio';
import { translateCaptions } from '../utils/translate';

/** Clips whose sound can be transcribed. */
export const speechSources = (clips: TimelineClipState[]) =>
  clips.filter(
    (c) => c.type !== 'text' && isLocalPath(c.src) && mediaKind(c.src) !== 'image' && !c.freeze && !c.reversed && !c.id.startsWith('vo-') && c.audioRole !== 'music' && c.audioRole !== 'sfx'
  );

/** What a caller may choose for one run; anything left out comes from the project and app settings. */
export interface PipelineRunOptions {
  qcAutoFix: boolean;
  /** Redo the lines that failed and leave every other line as it is. */
  onlyFailed?: boolean;
  /** Transcribe this media only, and work on the captions over it, instead of everything on the timeline. */
  source?: TimelineClipState;
  sourceLanguage?: AsrLanguageCode;
  asrModel?: WhisperModelSize;
  voiceId?: string;
  speed?: number;
  provider?: string;
  /** Ids for newly heard lines, numbered from 1. */
  cueId?: (index: number) => string;
  onDetectedLanguage?: (language: string) => void;
}

/** The part of the timeline a run works on. */
function scoped(clips: TimelineClipState[], source?: TimelineClipState) {
  if (!source) return clips;
  const over = (c: TimelineClipState) => c.startTime < source.startTime + source.duration && c.startTime + c.duration > source.startTime;
  // the Translator panel's own subtitles belong to its video wherever they sit
  return clips.filter((c) => !isCaption(c) || c.id.startsWith('vts-sub-') || over(c));
}

const cacheKey = (source?: TimelineClipState) =>
  `${projectKey(useProjectStore.getState())}|${(source ? [source] : speechSources(useTimelineStore.getState().clips)).map((c) => `${c.src}@${c.inPoint}`).join()}`;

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
  id: cue.cueId, trackId: '', type: 'text', src: '', name: cue.khmerText, startTime: cue.startSec, duration: cue.endSec - cue.startSec,
  inPoint: 0, outPoint: cue.endSec - cue.startSec, transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, color: '', speakerId: cue.speakerId,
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

/** Brings the cached cues up to date with the timeline: edits, deletions, undo and voiceovers made elsewhere. */
export function refreshCues(cached: PipelineCue[], clips: TimelineClipState[], context: VoiceContext): PipelineCue[] {
  const captions = new Map(clips.filter(isCaption).map((c) => [c.id, c]));
  const byId = new Map(clips.map((c) => [c.id, c]));
  const fromClip = (clip: TimelineClipState, old?: PipelineCue): PipelineCue => {
    const khmer = hasKhmer(clip.name) ? clip.name : '';
    const cue: PipelineCue = {
      cueId: clip.id,
      groupId: clip.groupId ?? old?.groupId ?? `group-${clip.id}`,
      startSec: clip.startTime,
      endSec: clip.startTime + clip.duration,
      sourceText: khmer ? clip.secondaryText ?? old?.sourceText ?? '' : clip.name,
      khmerText: khmer || (hasKhmer(clip.secondaryText ?? '') ? clip.secondaryText! : ''),
      speakerId: clip.speakerId,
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
      : { ...cue, status: 'inserted', wavPath: voice.src, durationSec: voice.voiceRecipe?.sourceSec ?? voice.outPoint, contentHash: contentHash(cue, context) };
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

export function createPipelineAdapters(options: PipelineRunOptions & { context: VoiceContext }): PipelineAdapters {
  const { context } = options;
  const bridge = window.kdmv!;
  const requestId = `pipeline-${crypto.randomUUID()}`;
  return {
    transcribe: async (signal) => {
      const sources = options.source ? [options.source] : speechSources(useTimelineStore.getState().clips);
      if (!sources.length) throw new Error('Put a video or audio clip on the timeline first.');
      const cues: PipelineCue[] = [];
      for (const clip of sources) {
        signal.throwIfAborted();
        const stop = onAbort(signal, () => void bridge.cancelKhmerTranscription(requestId));
        const result = await bridge.transcribeKhmerKeepMix({ requestId, clipId: clip.id, sourcePath: clip.src, language: options.sourceLanguage ?? 'auto', model: options.asrModel ?? 'large-v3-turbo', preserveOriginalAudio: true, trimSilence: true }).finally(stop);
        signal.throwIfAborted();
        if (!result.ok) throw new Error(result.error ?? 'Transcription failed.');
        if (result.detectedLanguage) options.onDetectedLanguage?.(result.detectedLanguage);
        const nextId = options.cueId && (() => options.cueId!(cues.length + 1 + made_.count++));
        const made_ = { count: 0 };
        for (const made of segmentsToCaptions(clip, result.segments, nextId, 'auto')) {
          const khmer = hasKhmer(made.name);
          cues.push({
            cueId: made.id, groupId: `group-${made.id}`, startSec: made.startTime, endSec: made.startTime + made.duration,
            sourceText: made.name, khmerText: khmer ? made.name : '', speakerId: made.speakerId, status: khmer ? 'translated' : 'pending',
          });
        }
      }
      return cues.sort((a, b) => a.startSec - b.startSec);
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
    autoFix: options.qcAutoFix
      ? (cues) => {
          // only lines still to be placed; what is on the timeline is left to the QC card
          const open = cues.filter((c) => c.status !== 'inserted' && c.khmerText);
          const { patches } = fixCaptionQc(cues.filter((c) => c.khmerText).map(asClip), { ids: new Set(open.map((c) => c.cueId)) });
          return cues.map((c) => {
            const fix = patches.get(c.cueId);
            return fix ? { ...c, khmerText: fix.name ?? c.khmerText, endSec: c.startSec + (fix.duration ?? c.endSec - c.startSec) } : c;
          });
        }
      : undefined,
    contentHash: (cue) => contentHash(cue, context),
    voice: async (cue, signal) => {
      const clip = asClip(cue);
      const ai = useAiStore.getState().settings;
      const profiles = useProjectStore.getState().speakerVoiceProfiles;
      const ttsId = `${requestId}-${cue.cueId}`;
      const stop = onAbort(signal, () => void bridge.cancelSubtitleAudio(ttsId));
      const [result] = await dubCues(
        [{
          speaker: cue.speakerId,
          item: {
            clipId: cue.cueId, text: spokenText(clip, 'primary'), voiceId: voiceFor(clip, context.settings), language: 'km',
            speed: context.settings.speed, pitchSemitones: context.settings.pitch,
            targetDurationMs: Math.round(clip.duration * 1000), fitMode: context.settings.fitMode,
          },
        }],
        {
          chain: providerChain('voiceover', { preferred: context.provider as TtsProviderId, allowCloudFallback: ai.allowCloudFallback, fallbackOrder: ai.voiceFallbackOrder }) as TtsProviderId[],
          profiles,
          onProfile: useProjectStore.getState().setSpeakerVoiceProfile,
          isCancelled: () => signal.aborted,
          generate: async (item) => {
            const project = useProjectStore.getState();
            const batch = await bridge.generateSubtitlesAudio({ requestId: ttsId, items: [item], projectCacheId: project.filePath || project.title });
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
        const next = { ...cue, startSec: placed.startTime, endSec: placed.startTime + placed.duration };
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
  const key = cacheKey(options.source);
  const failedBefore = new Set((store.cache[key] ?? []).filter((c) => c.status === 'failed').map((c) => c.cueId));
  if (options.onlyFailed && !failedBefore.size) return;
  controller = new AbortController();
  const { signal } = controller;
  gate.resume();
  store.begin(key);

  try {
    await useAiStore.getState().refresh();
    const context = voiceContext(options);
    const cached = refreshCues(useAutoPipelineStore.getState().cache[key] ?? [], scoped(useTimelineStore.getState().clips, options.source), context);
    useAutoPipelineStore.getState().setCues(key, cached);
    const cues = await runAutoPipeline(
      cached,
      createPipelineAdapters({ ...options, context }),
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
      cancelled ? 'Cancelled. What was already made is kept for next time.' : `${error instanceof Error ? error.message : error} Nothing was changed on the timeline; finished work is kept.`
    );
  }
}

export function useAutoPipeline() {
  const { stage, message, running, paused, cache, key } = useAutoPipelineStore();
  const cues = cache[key] ?? [];
  return {
    stage,
    message,
    running,
    paused,
    cues,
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
