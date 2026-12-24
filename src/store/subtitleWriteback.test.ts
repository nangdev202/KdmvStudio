import { describe, expect, it } from 'vitest';
import { attachSubtitleWriteback, subtitleEdit } from './subtitleWriteback';
import type { TimelineClipState } from '../types/editor';
import type { TranslatorSegment } from '../types/translator';

const clip = (patch: Partial<TimelineClipState> = {}) =>
  ({
    id: 'vts-sub-1',
    name: 'សួស្តី',
    secondaryText: '你好',
    startTime: 10,
    duration: 2,
    speakerId: 'SPEAKER_01',
    detectedGender: 'male',
    ...patch,
  }) as TimelineClipState;

const lines = [
  {
    index: 1,
    startSec: 10,
    endSec: 12,
    originalText: '你好',
    khmerText: 'សួស្តី',
    speakerId: 'SPEAKER_01',
    gender: 'male',
  },
] as TranslatorSegment[];

describe('subtitleEdit & writeback', () => {
  it('copies edited words and timing back to the line', () => {
    expect(subtitleEdit([clip()], [clip({ name: 'ជម្រាបសួរ', startTime: 11 })], lines)).toEqual({
      index: 1,
      khmerText: 'ជម្រាបសួរ',
      time: [11, 13],
    });
  });

  it('ignores a change that came from the line itself', () => {
    const edited = [{ ...lines[0], khmerText: 'ថ្មី' }];
    expect(subtitleEdit([clip()], [clip({ name: 'ថ្មី' })], edited)).toBeNull();
  });

  it('ignores many subtitles changing at once, as when a project is loaded', () => {
    const second = clip({ id: 'vts-sub-2' });
    expect(subtitleEdit([clip(), second], [clip({ name: 'x' }), { ...second, name: 'y' }], lines)).toBeNull();
  });

  it('writes back character speakerId and detectedGender edits from timeline to Translator lines', () => {
    const edit = subtitleEdit(
      [clip()],
      [clip({ speakerId: 'SPEAKER_02', detectedGender: 'female' })],
      lines
    );
    expect(edit).toEqual({ index: 1, speakerId: 'SPEAKER_02', gender: 'female' });

    const calls: Array<[number, object]> = [];
    let listener: ((next: { clips: TimelineClipState[] }, prev: { clips: TimelineClipState[] }) => void) | undefined;
    attachSubtitleWriteback(
      {
        subscribe: (fn) => {
          listener = fn;
          return () => {};
        },
      },
      {
        getState: () => ({
          segments: lines,
          updateKhmerText: () => {},
          updateOriginalText: () => {},
          updateSegmentTime: () => {},
          setSegmentSpeakerMeta: (idx, patch) => calls.push([idx, patch]),
        }),
      }
    );
    listener?.({ clips: [clip({ speakerId: 'SPEAKER_02', detectedGender: 'female' })] }, { clips: [clip()] });
    expect(calls).toEqual([[1, { speakerId: 'SPEAKER_02', gender: 'female' }]]);
  });
});
