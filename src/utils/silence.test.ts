import { describe, expect, it } from 'vitest';
import { findSound, trimToSound } from './silence';

describe('silence trimming', () => {
  const segment = { startSec: 0, endSec: 4, words: [{ text: 'a', startSec: 0.2, endSec: 3.9 }] };

  it('pulls a segment in to the sound inside it, words included', () => {
    const [out] = trimToSound([segment], [[1, 2], [2.5, 3]]);
    expect([out.startSec, out.endSec]).toEqual([1, 3]);
    expect(out.words).toEqual([{ text: 'a', startSec: 1, endSec: 3 }]);
  });

  it('leaves a segment with no sound under it alone', () => {
    expect(trimToSound([segment], [[5, 6]])).toEqual([segment]);
  });

  it('clamps CaptionWord { word, start, end } objects without injecting NaN startSec/endSec', () => {
    const capSeg = {
      startSec: 0,
      endSec: 4,
      words: [
        { word: 'សួស្តី', start: 0.4, end: 1.8 },
        { word: 'បង', start: 1.9, end: 3.6 },
      ],
    };
    const [out] = trimToSound([capSeg], [[0.8, 3.2]]);
    expect([out.startSec, out.endSec]).toEqual([0.8, 3.2]);
    expect(out.words).toEqual([
      { word: 'សួស្តី', start: 0.8, end: 1.8 },
      { word: 'បង', start: 1.9, end: 3.2 },
    ]);
    expect('startSec' in (out.words[0] as Record<string, unknown>)).toBe(false);
  });

  it('preserves soft word outer bounds in High-Recall preserveWords mode', () => {
    const capSeg = {
      startSec: 0,
      endSec: 4,
      words: [
        { word: 'soft', start: 0.5, end: 1.1 },
        { word: 'LOUD', start: 1.5, end: 2.5 },
        { word: 'tail', start: 2.6, end: 3.4 },
      ],
    };
    // Energy detector only saw the loud middle word [1.4, 2.6]
    const [out] = trimToSound([capSeg], [[1.4, 2.6]], { preserveWords: true });
    expect([out.startSec, out.endSec]).toEqual([0.5, 3.4]);
    expect(out.words[0]).toEqual({ word: 'soft', start: 0.5, end: 1.1 });
    expect(out.words[2]).toEqual({ word: 'tail', start: 2.6, end: 3.4 });
  });

  it('finds a tone between silences, including soft speech down to -40 dBFS', () => {
    const rate = 1000;
    const samples = Float32Array.from({ length: 3000 }, (_, i) => (i >= 1000 && i < 2000 ? 0.012 : 0));
    const [[from, to]] = findSound(samples, rate, { pad: 0 });
    expect([from, to]).toEqual([1, 2]);
  });
});
