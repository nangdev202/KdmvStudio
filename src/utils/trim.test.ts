import { describe, expect, it } from 'vitest';
import { neighbours, trimClip } from './trim';
import type { TimelineClipState } from '../types/editor';

const clip = (extra: Partial<TimelineClipState> = {}): TimelineClipState => ({ id: 'a', trackId: 'video-1', type: 'video', src: '/a.mp4', name: 'a', color: '', startTime: 10, duration: 4, inPoint: 2, outPoint: 6, transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, ...extra });

describe('trimming', () => {
  it('cuts from the start and skips into the source', () => {
    expect(trimClip(clip(), 'start', 11, { sourceLength: 10 })).toMatchObject({ startTime: 11, duration: 3, inPoint: 3, outPoint: 6 });
  });
  it('cannot extend past the source file', () => {
    expect(trimClip(clip(), 'start', 0, { sourceLength: 10 })).toMatchObject({ startTime: 8, inPoint: 0, duration: 6 });
    expect(trimClip(clip(), 'end', 99, { sourceLength: 10 })).toMatchObject({ duration: 8, outPoint: 10 });
  });
  it('counts speed when mapping to the source', () => {
    expect(trimClip(clip({ speed: 2, outPoint: 10 }), 'start', 11, { sourceLength: 20 })).toMatchObject({ inPoint: 4, duration: 3, outPoint: 10 });
  });
  it('trims the other end of the source for a reversed clip', () => {
    expect(trimClip(clip({ reversed: true }), 'start', 11, { sourceLength: 10 })).toMatchObject({ inPoint: 2, outPoint: 5 });
    expect(trimClip(clip({ reversed: true }), 'end', 13, { sourceLength: 10 })).toMatchObject({ inPoint: 3, outPoint: 6 });
  });
  it('stops at the neighbouring clips and keeps a minimum length', () => {
    const others = [clip(), clip({ id: 'b', startTime: 5, duration: 4 }), clip({ id: 'c', startTime: 15 })];
    expect(neighbours(others, clip())).toEqual({ from: 9, to: 15 });
    expect(trimClip(clip(), 'end', 5).duration).toBeCloseTo(0.1);
  });
});
