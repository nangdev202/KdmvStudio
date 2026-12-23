import type { CaptionWord, TimelineClipState } from '../types/editor';
import type { SubtitleAudioSyncMode, SubtitleTtsItem, SubtitleTtsItemResult } from '../types/audioGen';

/**
 * How a line is fitted to its time slot.
 * `pad-silence` keeps natural speed, `trim-soft` cuts the end with a fade, `tempo-stretch` changes speed within limits.
 */
export type DurationFitMode = 'pad-silence' | 'trim-soft' | 'tempo-stretch';

/** Speeds between which Khmer speech still sounds natural. */
export const NATURAL_SPEED = { min: 0.85, max: 1.18 };

/** Keeps a chosen speed limit inside the natural range. */
export const clampNaturalSpeed = (speed: number) =>
  Math.max(NATURAL_SPEED.min, Math.min(NATURAL_SPEED.max, Number.isFinite(speed) ? speed : 1));

export interface CueFit {
  speed: number;
  /** Seconds the line still runs past its slot. */
  overflowSec: number;
  /** Seconds cut off the end. */
  trimmedSec: number;
}

export interface PlannedSubtitleAudio {
  /** New audio clips ready to insert onto a voiceover track. */
  audioClips: TimelineClipState[];
  /** Subtitle clip updates (groupId, adjusted startTime/duration, real word timings). */
  subtitleUpdates: Map<string, Partial<TimelineClipState>>;
  /** How each generated line fitted, by subtitle id. */
  fits: Map<string, CueFit>;
}

export interface PlanSubtitleAudioOptions {
  trackId: string;
  syncMode: SubtitleAudioSyncMode;
  /** Used when matching timestamps. */
  fitMode?: DurationFitMode;
  minSpeed?: number;
  maxSpeed?: number;
  /** Older form of `fitMode`: speed up, by 1.4x at most, only when the next subtitle would be overlapped. */
  fitToSlot?: boolean;
  /** Minimum gap in seconds between consecutive subtitles. */
  minGapSec?: number;
  /** Fallback duration map (clipId -> durationSec) probed from the media library if worker didn't return durationSec. */
  probedDurations?: ReadonlyMap<string, number>;
  /** When each line that is not being regenerated stops speaking, by subtitle id. */
  keptEnds?: ReadonlyMap<string, number>;
  newId?: () => string;
  /** `cueSignature` of each line, by subtitle id, kept on its clip. */
  signatures?: ReadonlyMap<string, string>;
}

/** The voiceover clip of a subtitle has a known id, so regenerating replaces it. */
export const voiceoverClipId = (subtitleId: string) => `vo-${subtitleId}`;

/** Everything that changes how a line sounds. */
export function cueSignature(item: Omit<SubtitleTtsItem, 'clipId'>): string {
  const profile = item.voiceProfile;
  return JSON.stringify([
    item.text, item.voiceId, item.language, item.provider ?? '', item.speed, item.pitchSemitones,
    profile?.mode ?? '', profile?.designPrompt ?? '',
    // a sample the user chose; the one taken from a speaker's first line does not count
    profile?.mode === 'clone' ? profile.referenceAudioPath ?? '' : '',
  ]);
}

/**
 * Lines whose voiceover no longer matches them: the words or voice changed, or the cue was
 * moved away from its clip. Lines that have no voiceover are not stale.
 */
export function staleCueIds(
  subtitles: ReadonlyArray<{ id: string; startTime: number; duration: number }>,
  clips: ReadonlyArray<{ id: string; startTime: number; voiceSignature?: string }>,
  signatureOf: (subtitleId: string) => string | undefined
): string[] {
  const voiced = new Map(clips.map((c) => [c.id, c]));
  return subtitles
    .filter((sub) => {
      const clip = voiced.get(voiceoverClipId(sub.id));
      if (!clip) return false;
      const moved = clip.startTime < sub.startTime - 0.05 || clip.startTime > sub.startTime + sub.duration;
      const changed = Boolean(clip.voiceSignature) && clip.voiceSignature !== signatureOf(sub.id);
      return moved || changed;
    })
    .map((sub) => sub.id);
}

function offsetWords(words: CaptionWord[] | undefined, startTime: number, speed: number, duration: number): CaptionWord[] | undefined {
  if (!words?.length) return undefined;
  const s = Math.max(0.1, speed);
  const end = startTime + duration;
  const at = (t: number) => Number(Math.min(end, startTime + t / s).toFixed(3));
  return words.filter((w) => startTime + w.start / s < end).map((w) => ({ word: w.word, start: at(w.start), end: at(w.end) }));
}

/**
 * Computes synchronized audio clips + optional subtitle re-timing from batch TTS results.
 * `subtitles` are all the lines; only those with a result get a new clip.
 * Each generated audio clip is linked to its subtitle via a shared `groupId`.
 */
export function planSubtitleAudioTrack(
  subtitles: TimelineClipState[],
  results: SubtitleTtsItemResult[],
  options: PlanSubtitleAudioOptions
): PlannedSubtitleAudio {
  const newId = options.newId ?? (() => crypto.randomUUID());
  const minGap = options.minGapSec ?? 0.08;
  const fitMode = options.fitMode ?? (options.fitToSlot ? 'tempo-stretch' : undefined);
  const legacy = !options.fitMode;
  const minSpeed = legacy ? 1 : clampNaturalSpeed(options.minSpeed ?? NATURAL_SPEED.min);
  const maxSpeed = legacy ? 1.4 : clampNaturalSpeed(options.maxSpeed ?? NATURAL_SPEED.max);
  const byId = new Map(results.filter((r) => r.ok && r.filePath).map((r) => [r.clipId, r]));
  const ordered = [...subtitles].sort((a, b) => a.startTime - b.startTime);

  const audioClips: TimelineClipState[] = [];
  const subtitleUpdates = new Map<string, Partial<TimelineClipState>>();
  const fits = new Map<string, CueFit>();
  let spokenUntil = 0;

  for (let i = 0; i < ordered.length; i++) {
    const sub = ordered[i];
    const res = byId.get(sub.id);
    if (!res) {
      spokenUntil = Math.max(spokenUntil, options.keptEnds?.get(sub.id) ?? 0);
      continue;
    }
    const rawDuration = Math.max(0.25, res.durationSec ?? options.probedDurations?.get(sub.id) ?? sub.duration);
    const groupId = sub.groupId ?? newId();

    let startTime = sub.startTime;
    let clipDuration = rawDuration;
    let sourceUsed = rawDuration;
    let speed = 1;
    let fadeOut: number | undefined;
    const fit: CueFit = { speed: 1, overflowSec: 0, trimmedSec: 0 };

    if (options.syncMode === 'match-timestamps') {
      if (fitMode) startTime = Math.max(sub.startTime, spokenUntil);
      const next = ordered[i + 1];
      // A fit mode works to the cue's own window, which ends early if the next cue starts inside it.
      // The older `fitToSlot` lets a line run on into the silence before the next one.
      const windowEnd = Math.min(sub.startTime + sub.duration, next?.startTime ?? Infinity);
      const slot = !legacy ? Math.max(0.3, windowEnd - startTime) : next ? Math.max(0.3, next.startTime - startTime - minGap) : Infinity;
      if (fitMode === 'tempo-stretch') {
        if (rawDuration > slot) speed = Math.min(maxSpeed, rawDuration / slot);
        else if (rawDuration < sub.duration) speed = Math.max(minSpeed, Math.min(1, rawDuration / sub.duration));
        clipDuration = rawDuration / speed;
      } else if (fitMode === 'trim-soft' && rawDuration > slot) {
        clipDuration = sourceUsed = slot;
        fadeOut = Math.min(0.15, slot / 4);
        fit.trimmedSec = Number((rawDuration - slot).toFixed(3));
      }
      fit.overflowSec = Number.isFinite(slot) ? Math.max(0, Number((clipDuration - slot).toFixed(3))) : 0;
      const words = offsetWords(res.words, startTime, speed, clipDuration);
      subtitleUpdates.set(sub.id, { groupId, ...(words ? { captionWords: words } : {}) });
    } else {
      // 'retime-subtitles': preserve original pauses where possible, push forward if previous audio ran long
      startTime = Math.max(sub.startTime, spokenUntil ? spokenUntil + minGap : 0);
      const words = offsetWords(res.words, startTime, 1, clipDuration);
      subtitleUpdates.set(sub.id, {
        groupId,
        startTime,
        duration: clipDuration,
        outPoint: clipDuration,
        ...(words ? { captionWords: words } : {}),
      });
    }
    spokenUntil = startTime + clipDuration;
    fit.speed = Number(speed.toFixed(3));
    fits.set(sub.id, fit);

    const label = sub.name.replace(/\s+/g, ' ').trim().slice(0, 28) || `Subtitle ${i + 1}`;
    audioClips.push({
      id: voiceoverClipId(sub.id),
      trackId: options.trackId,
      type: 'audio',
      src: res.filePath!,
      name: `VO: ${label}`,
      startTime,
      duration: clipDuration,
      inPoint: 0,
      outPoint: sourceUsed,
      speed: speed !== 1 ? fit.speed : undefined,
      fadeOut,
      transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
      color: '#2F6F4E',
      audioRole: 'dialogue',
      groupId,
      voiceSignature: options.signatures?.get(sub.id),
    });
  }

  return { audioClips, subtitleUpdates, fits };
}
