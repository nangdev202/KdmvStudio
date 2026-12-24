/** Copies a subtitle edited on the timeline back to its Translate line, including character/speaker metadata, so the next sync does not undo the edit. */
import type { DetectedGender } from '../types/audioGen';
import type { TimelineClipState } from '../types/editor';
import type { TranslatorSegment } from '../types/translator';

const PREFIX = 'vts-sub-';

export interface SubtitleEdit {
  index: number;
  khmerText?: string;
  originalText?: string;
  time?: [number, number];
  speakerId?: string | null;
  gender?: DetectedGender;
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.02;

export function subtitleEdit(
  before: TimelineClipState[],
  after: TimelineClipState[],
  segments: TranslatorSegment[]
): SubtitleEdit | null {
  const old = new Map(before.filter((c) => c.id.startsWith(PREFIX)).map((c) => [c.id, c]));
  const changed = after.filter((next) => {
    const prev = old.get(next.id);
    return (
      prev &&
      (prev.name !== next.name ||
        prev.secondaryText !== next.secondaryText ||
        prev.startTime !== next.startTime ||
        prev.duration !== next.duration ||
        prev.speakerId !== next.speakerId ||
        prev.detectedGender !== next.detectedGender)
    );
  });
  // Many at once means a project was loaded or the timeline was cut, not that one subtitle was edited.
  if (changed.length !== 1) return null;

  const next = changed[0];
  const prev = old.get(next.id)!;
  const segment = segments.find((s) => `${PREFIX}${s.index}` === next.id);
  if (!segment) return null;

  const edit: SubtitleEdit = { index: segment.index };
  const khmer = segment.khmerText.trim();
  const original = segment.originalText.trim();
  // Only a field that matched the line before the change is copied back.
  if (next.name !== prev.name && prev.name === (khmer || original) && next.name.trim() !== prev.name) {
    if (khmer) edit.khmerText = next.name;
    else edit.originalText = next.name;
  }
  if (khmer && next.secondaryText !== prev.secondaryText && (prev.secondaryText ?? '') === original) {
    edit.originalText = next.secondaryText ?? '';
  }
  const moved = !near(next.startTime, prev.startTime) || !near(next.duration, prev.duration);
  if (moved && near(prev.startTime, segment.startSec) && near(prev.startTime + prev.duration, segment.endSec)) {
    edit.time = [next.startTime, next.startTime + next.duration];
  }
  if (next.speakerId !== prev.speakerId && (prev.speakerId ?? undefined) === (segment.speakerId ?? undefined)) {
    edit.speakerId = next.speakerId ?? null;
  }
  if (next.detectedGender !== prev.detectedGender && (prev.detectedGender ?? undefined) === (segment.gender ?? undefined)) {
    edit.gender = next.detectedGender ?? 'unknown';
  }
  return Object.keys(edit).length > 1 ? edit : null;
}

interface Timeline {
  subscribe: (listener: (state: { clips: TimelineClipState[] }, previous: { clips: TimelineClipState[] }) => void) => () => void;
}
interface Lines {
  getState: () => {
    segments: TranslatorSegment[];
    updateKhmerText: (index: number, text: string) => void;
    updateOriginalText: (index: number, text: string) => void;
    updateSegmentTime: (index: number, start: number, end: number) => void;
    setSegmentSpeakerMeta?: (
      index: number,
      patch: { speakerId?: string; gender?: DetectedGender }
    ) => void;
  };
}

export function attachSubtitleWriteback(timeline: Timeline, lines: Lines) {
  return timeline.subscribe((state, previous) => {
    if (state.clips === previous.clips) return;
    const edit = subtitleEdit(previous.clips, state.clips, lines.getState().segments);
    if (!edit) return;
    if (edit.khmerText !== undefined) lines.getState().updateKhmerText(edit.index, edit.khmerText);
    if (edit.originalText !== undefined) lines.getState().updateOriginalText(edit.index, edit.originalText);
    if (edit.time) lines.getState().updateSegmentTime(edit.index, ...edit.time);
    if ('speakerId' in edit || edit.gender !== undefined) {
      lines.getState().setSegmentSpeakerMeta?.(edit.index, {
        ...('speakerId' in edit ? { speakerId: edit.speakerId ?? undefined } : {}),
        ...(edit.gender !== undefined ? { gender: edit.gender } : {}),
      });
    }
  });
}
