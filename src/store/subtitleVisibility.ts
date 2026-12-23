/** One switch for subtitles: the timeline's caption tracks and the Translate page's MP4 burn-in move together. */
import { useTimelineStore } from './useTimelineStore';
import { useTranslatorStore } from './useTranslatorStore';
import type { TimelineClipState } from '../types/editor';

/** Tracks holding subtitles, as opposed to titles and stickers. */
export function captionTracksOf<T extends { id: string }>(tracks: T[], clips: TimelineClipState[]): T[] {
  const ids = new Set(clips.filter((c) => c.type === 'text' && (c.captionLanguage || c.id.startsWith('vts-sub-'))).map((c) => c.trackId));
  return tracks.filter((t) => ids.has(t.id));
}

export function setSubtitlesShown(shown: boolean) {
  const timeline = useTimelineStore.getState();
  captionTracksOf(timeline.tracks, timeline.clips)
    .filter((t) => !t.hidden !== shown)
    .forEach((t) => timeline.toggleTrack(t.id, 'hidden'));
  useTranslatorStore.getState().patchSettings({ burnSubtitles: shown });
}