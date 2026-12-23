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

  it('finds a tone between silences', () => {
    const rate = 1000;
    const samples = Float32Array.from({ length: 3000 }, (_, i) => (i >= 1000 && i < 2000 ? 0.5 : 0));
    const [[from, to]] = findSound(samples, rate, { pad: 0 });
    expect([from, to]).toEqual([1, 2]);
  });
});
