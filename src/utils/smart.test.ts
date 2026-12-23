import { describe, expect, it } from 'vitest';
import { toLines } from './captions';
import { findSound } from './silence';

describe('caption lines', () => {
  const word = (text: string, a: number, b: number) => ({ text, timestamp: [a, b] as [number, number] });
  it('breaks at sentence ends and pauses, and skips markers', () => {
    const lines = toLines([word(' Hello', 0, 0.4), word(' there.', 0.4, 0.8), word(' [Music]', 0.8, 1), word(' Next', 1, 1.3), word(' later', 3, 3.4)], 10);
    expect(lines.map(l => l.text)).toEqual(['Hello there.', 'Next', 'later']);
    expect(lines[0]).toMatchObject({ start: 0, end: 0.8 });
  });
  it('keeps the last word of a sentence with its line', () => {
    const words = 'one two three four five six seven eight.'.split(' ').map((t, i) => word(t, i, i + 0.9));
    expect(toLines(words, 20).map(l => l.words.length)).toEqual([8]);
  });
  it('never runs past the clip', () => {
    expect(toLines([{ text: 'end', timestamp: [4.9, null] }], 5)[0].end).toBe(5);
  });
});

describe('silence', () => {
  it('keeps the loud parts with a little room around them', () => {
    const rate = 1000;
    const samples = Float32Array.from({ length: 4000 }, (_, i) => (i < 1000 || i >= 3000 ? 0.5 : 0));
    const ranges = findSound(samples, rate);
    expect(ranges).toHaveLength(2);
    expect(ranges[0][1]).toBeCloseTo(1.12);
    expect(ranges[1][0]).toBeCloseTo(2.88);
  });
});
