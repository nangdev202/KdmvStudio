import { describe, expect, it } from 'vitest';
import { scriptCaptions, speechRanges } from './scriptCaptions';

const clip: any = { id: 'v', startTime: 5, duration: 10, inPoint: 0, outPoint: 10 };

describe('speechRanges', () => {
  it('finds the loud stretches and ignores silence', () => {
    const audio = new Float32Array(16000 * 4);
    for (const [from, to] of [[0.5, 1.5], [2.5, 3.5]]) for (let i = from * 16000; i < to * 16000; i++) audio[i] = i % 2 ? 0.3 : -0.3;
    const found = speechRanges(audio);
    expect(found).toHaveLength(2);
    expect(found[0].start).toBeCloseTo(0.5, 1);
    expect(found[1].end).toBeCloseTo(3.5, 1);
  });
});

describe('scriptCaptions', () => {
  it('puts each script line on its own stretch of speech', () => {
    const made = scriptCaptions(clip, 'First line here\nSecond line here', [{ start: 1, end: 3 }, { start: 4, end: 6 }]);
    expect(made.map(c => [c.name, c.startTime, c.duration])).toEqual([['First line here', 6, 2], ['Second line here', 9, 2]]);
  });
  it('spreads over the whole clip when no speech was found', () => {
    const made = scriptCaptions(clip, 'សួស្តី\nសួស្តី', []);
    expect(made.map(c => c.startTime)).toEqual([5, 10]);
    expect(made[0].captionLanguage).toBe('km');
  });
});
