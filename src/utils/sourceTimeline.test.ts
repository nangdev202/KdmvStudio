import { describe, expect, it } from 'vitest';
import { followPieces, onTimeline, videoPieces } from './sourceTimeline';

const clip = (patch: Record<string, unknown>): any => ({ id: 'v', type: 'video', src: 'a.mp4', startTime: 0, duration: 10, inPoint: 0, outPoint: 10, ...patch });

describe('source to timeline', () => {
  it('leaves times alone when the video is not on the timeline', () => {
    expect(onTimeline([], 3, 5)).toEqual({ startTime: 3, duration: 2 });
  });

  it('follows a moved and trimmed clip', () => {
    const pieces = [clip({ startTime: 20, inPoint: 4 })];
    expect(onTimeline(pieces, 6, 8)).toEqual({ startTime: 22, duration: 2 });
    expect(onTimeline(pieces, 1, 2)).toBeNull();
  });

  it('follows speed and split pieces', () => {
    const pieces = videoPieces([clip({ id: 'b', startTime: 5, inPoint: 30, speed: 2 }), clip({ duration: 5 }), clip({ src: 'other.mp4' })], 'a.mp4');
    expect(pieces.map((p) => p.id)).toEqual(['v', 'b']);
    expect(onTimeline(pieces, 32, 34)).toEqual({ startTime: 6, duration: 1 });
    expect(followPieces(pieces, 40)).toEqual([
      { startTime: 0, duration: 5, inPoint: 0, outPoint: 5, speed: 1 },
      { startTime: 5, duration: 5, inPoint: 30, outPoint: 40, speed: 2 },
    ]);
  });
});
