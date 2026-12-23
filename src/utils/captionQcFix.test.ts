import { describe, expect, it } from 'vitest';
import { fixCaptionQc, inspectCaptionQc } from './khmerCaptions';

const caption = (id: string, startTime: number, duration: number, name: string, more: object = {}): any => ({
  id, type: 'text', trackId: 'text-1', src: '', name, startTime, duration, inPoint: 0, outPoint: duration, transform: { x: 0, y: 0 }, ...more,
});

describe('Fix All Safe Issues', () => {
  it('trims an overlap and lengthens short or fast captions into free time', () => {
    const { captions, remaining } = fixCaptionQc([
      caption('a', 0, 3, 'over the next'),
      caption('b', 2, 0.4, 'short'),
      caption('c', 10, 1, 'a'.repeat(40)),
    ]);
    expect(captions.map((c) => [c.startTime, c.duration])).toEqual([[0, 2], [2, 1], [10, 2]]);
    expect(remaining).toEqual([]);
  });

  it('rewraps both lines of a bilingual caption without changing the words', () => {
    const khmer = 'ស្ត្រីខ្មែរកំពុងសិក្សាភាសាខ្មែរនៅសាលារៀន';
    const before = [caption('a', 0, 6, 'ខ្\nមែរ', { secondaryText: khmer })];
    expect(inspectCaptionQc(before, { maxCharsPerLine: 20 }).map((i) => i.field)).toEqual([undefined, 'secondaryText']);
    const { captions, remaining } = fixCaptionQc(before, { maxCharsPerLine: 20 });
    expect(captions[0].name).toBe('ខ្មែរ');
    expect(captions[0].secondaryText).toContain('\n');
    expect(captions[0].secondaryText!.replace(/\n/g, '')).toBe(khmer);
    expect(remaining).toEqual([]);
  });

  it('leaves what it cannot fix without rewriting or splitting', () => {
    const list = [caption('a', 0, 0.5, 'no room'), caption('b', 0.5, 9, 'too long'), caption('c', 9.5, 1, 'x'.repeat(30)), caption('d', 10.5, 2, 'next')];
    const { patches, remaining } = fixCaptionQc(list);
    expect(patches.size).toBe(0);
    expect(remaining.map((i) => `${i.clipId}:${i.code}`)).toEqual(['a:duration-short', 'b:duration-long', 'c:cps-high']);
  });

  it('changes only the chosen captions', () => {
    const list = [caption('a', 0, 0.5, 'one'), caption('b', 5, 0.5, 'two')];
    expect([...fixCaptionQc(list, { ids: new Set(['b']) }).patches.keys()]).toEqual(['b']);
  });
});
