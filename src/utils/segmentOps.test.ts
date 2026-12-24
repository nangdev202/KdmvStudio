import { describe, expect, it } from 'vitest';
import { mergeWithNext, needsAudio, replaceKhmer } from './segmentOps';
import type { TranslatorSegment } from '../types/translator';

const line = (index: number, khmerText: string, audioPath: string | null = 'a.wav'): TranslatorSegment =>
  ({ index, startSec: index, endSec: index + 1, originalText: `o${index}`, khmerText, status: 'OK', audioPath });

describe('segment operations', () => {
  it('merges a line with the next and renumbers', () => {
    const result = mergeWithNext([line(1, 'ក'), line(2, 'ខ'), line(3, 'គ')], 1);
    expect(result.map((s) => s.index)).toEqual([1, 2]);
    expect(result[0]).toMatchObject({ khmerText: 'ក ខ', originalText: 'o1 o2', endSec: 3, audioPath: null });
  });

  it('leaves the last line alone', () => {
    const lines = [line(1, 'ក')];
    expect(mergeWithNext(lines, 1)).toBe(lines);
  });

  it('replaces Khmer text and marks only changed lines for new audio', () => {
    const { segments, changed } = replaceKhmer([line(1, 'ក ក'), line(2, 'ខ')], 'ក', 'គ');
    expect(changed).toBe(1);
    expect(segments.map(needsAudio)).toEqual([true, false]);
    expect(segments[0].khmerText).toBe('គ គ');
  });
});
