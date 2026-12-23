import type { CaptionWord, TimelineClipState } from '../types/editor';
import type { SubtitleAudioSyncMode, SubtitleTtsItemResult } from '../types/audioGen';

export interface PlannedSubtitleAudio {
  /** New audio clips ready to insert onto a voiceover track. */
  audioClips: TimelineClipState[];
  /** Subtitle clip updates (groupId, adjusted startTime/duration, real word timings). */
  subtitleUpdates: Map<string, Partial<TimelineClipState>>;
}

export interface PlanSubtitleAudioOptions {
  trackId: string;
  syncMode: SubtitleAudioSyncMode;
  /** When matching timestamps, allow speeding up audio slightly (up to 1.35x) if it would overlap the next subtitle. */
  fitToSlot?: boolean;
  /** Minimum gap in seconds between consecutive subtitles when re-timing. */
  minGapSec?: number;
  /** Fallback duration map (clipId -> durationSec) probed from the media library if worker didn't return durationSec. */
  probedDurations?: ReadonlyMap<string, number>;
  newId?: () => string;
}

function offsetWords(words: CaptionWord[] | undefined, startTime: number, speed: number): CaptionWord[] | undefined {
  if (!words?.length) return undefined;
  const s = Math.max(0.1, speed);
  return words.map((w) => ({
    word: w.word,
    start: Number((startTime + w.start / s).toFixed(3)),
    end: Number((startTime + w.end / s).toFixed(3)),
  }));
}

/**
 * Computes synchronized audio clips + optional subtitle re-timing from batch TTS results.
 * Each generated audio clip is linked to its subtitle via a shared `groupId`.
 */
export function planSubtitleAudioTrack(
  subtitles: TimelineClipState[],
  results: SubtitleTtsItemResult[],
  options: PlanSubtitleAudioOptions
): PlannedSubtitleAudio {
  const newId = options.newId ?? (() => crypto.randomUUID());
  const minGap = options.minGapSec ?? 0.08;
  const byId = new Map(results.filter((r) => r.ok && r.filePath).map((r) => [r.clipId, r]));
  const ordered = [...subtitles].filter((c) => byId.has(c.id)).sort((a, b) => a.startTime - b.startTime);

  const audioClips: TimelineClipState[] = [];
  const subtitleUpdates = new Map<string, Partial<TimelineClipState>>();
  let cursor = ordered[0]?.startTime ?? 0;

  for (let i = 0; i < ordered.length; i++) {
    const sub = ordered[i];
    const res = byId.get(sub.id)!;
    const rawDuration = Math.max(
      0.25,
      res.durationSec ?? options.probedDurations?.get(sub.id) ?? sub.duration
    );
    const groupId = sub.groupId ?? newId();

    let startTime = sub.startTime;
    let clipDuration = rawDuration;
    let playbackSpeed = 1;

    if (options.syncMode === 'match-timestamps') {
      startTime = sub.startTime;
      const nextSub = ordered[i + 1];
      const maxSlot = nextSub ? Math.max(0.3, nextSub.startTime - startTime - minGap) : Infinity;
      if (options.fitToSlot && rawDuration > maxSlot) {
        // Fit into the available slot before the next subtitle without harsh chipmunk distortion
        playbackSpeed = Math.min(1.4, rawDuration / maxSlot);
        clipDuration = rawDuration / playbackSpeed;
      }
      const words = offsetWords(res.words, startTime, playbackSpeed);
      subtitleUpdates.set(sub.id, {
        groupId,
        ...(words ? { captionWords: words } : {}),
      });
    } else {
      // 'retime-subtitles': preserve original pauses where possible, push forward if previous audio ran long
      startTime = Math.max(sub.startTime, cursor);
      clipDuration = rawDuration;
      cursor = startTime + clipDuration + minGap;
      const words = offsetWords(res.words, startTime, 1);
      subtitleUpdates.set(sub.id, {
        groupId,
        startTime,
        duration: clipDuration,
        outPoint: clipDuration,
        ...(words ? { captionWords: words } : {}),
      });
    }

    const label = sub.name.replace(/\s+/g, ' ').trim().slice(0, 28) || `Subtitle ${i + 1}`;
    audioClips.push({
      id: newId(),
      trackId: options.trackId,
      type: 'audio',
      src: res.filePath!,
      name: `VO: ${label}`,
      startTime,
      duration: clipDuration,
      inPoint: 0,
      outPoint: rawDuration,
      speed: playbackSpeed !== 1 ? Number(playbackSpeed.toFixed(3)) : undefined,
      transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
      color: '#2F6F4E',
      audioRole: 'dialogue',
      groupId,
    });
  }

  return { audioClips, subtitleUpdates };
}

