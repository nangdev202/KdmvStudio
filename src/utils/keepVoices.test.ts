import { describe, expect, it } from 'vitest';
import { keepVoices } from './keepVoices';
import type { TranslatorSegment } from '../types/translator';

const line = (index: number, khmerText: string, audioPath: string | null, status = 'OK') =>
  ({ index, startSec: index, endSec: index + 1, originalText: 'a', khmerText, status, audioPath }) as TranslatorSegment;

describe('keepVoices', () => {
  const before = [line(1, 'មួយ', 'one.wav'), line(2, 'ពីរ', 'two.wav')];

  it('keeps a voice the rebuilt line does not have yet, and takes a new one', () => {
    const next = keepVoices([line(1, 'មួយ', 'new.wav'), line(2, 'ពីរ', null, 'Translated')], before);
    expect(next.map((s) => [s.audioPath, s.status])).toEqual([['new.wav', 'OK'], ['two.wav', 'OK']]);
  });

  it('drops the old voice when the words changed', () => {
    expect(keepVoices([line(2, 'ថ្មី', null)], before)[0].audioPath).toBeNull();
  });
});

it('keeps the voice profile of a line the pipeline rebuilds', () => {
  const line = { index: 1, startSec: 0, endSec: 1, originalText: 'a', khmerText: 'b', status: 'Translated' };
  expect(keepVoices([line], [{ ...line, speaker: 'female' }])[0].speaker).toBe('female');
});