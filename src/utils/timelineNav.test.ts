import { describe, expect, it } from 'vitest';
import type { TimelineClipState } from '../types/editor';
import { editPoints, jumpPoint, nudge, trimToPlayhead } from './timelineNav';

const clip = (id: string, startTime: number, duration = 4, extra: Partial<TimelineClipState> = {}): TimelineClipState => ({
  id, trackId: 'video-1', type: 'video', src: 'a.mp4', name: id, startTime, duration, inPoint: 1, outPoint: 1 + duration,
  transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, color: '#000', ...extra,
});
const at = (clips: TimelineClipState[]) => clips.map((c) => [c.id, c.startTime, c.duration, c.inPoint]);

describe('timeline keyboard editing', () => {
  it('jumps between cuts and markers', () => {
    const points = editPoints([clip('a', 0), clip('b', 4)], [2]);
    expect(points).toEqual([0, 2, 4, 8]);
    expect(jumpPoint(points, 2, 1)).toBe(4);
    expect(jumpPoint(points, 2, -1)).toBe(0);
    expect(jumpPoint(points, 8, 1)).toBe(8);
  });

  it('ripple trims either side and closes the gap on that track only', () => {
    const clips = [clip('a', 0), clip('b', 4), clip('t', 4, 2, { trackId: 'text-1' })];
    expect(at(trimToPlayhead(clips, 'a', 'start', 1, true))).toEqual([['a', 0, 3, 2], ['b', 3, 4, 1], ['t', 4, 2, 1]]);
    expect(at(trimToPlayhead(clips, 'a', 'end', 3, true))).toEqual([['a', 0, 3, 1], ['b', 3, 4, 1], ['t', 4, 2, 1]]);
    expect(at(trimToPlayhead(clips, 'a', 'start', 1, false))[0]).toEqual(['a', 1, 3, 2]);
    expect(trimToPlayhead(clips, 'a', 'start', 9, true)).toBe(clips);
  });

  it('keeps the source in-point right for a reversed clip', () => {
    const clips = [clip('r', 0, 4, { reversed: true })];
    expect(at(trimToPlayhead(clips, 'r', 'start', 1, false))[0]).toEqual(['r', 1, 3, 1]);
    expect(at(trimToPlayhead(clips, 'r', 'end', 3, false))[0]).toEqual(['r', 0, 3, 2]);
  });

  it('nudges linked clips together and stops at a neighbour', () => {
    const clips = [clip('a', 0), clip('b', 4.5), clip('t', 4.5, 2, { trackId: 'text-1' })];
    expect(at(nudge(clips, new Set(['b', 't']), -1)).map((c) => c[1])).toEqual([0, 4, 4]);
    expect(nudge(clips, new Set(['a']), -1)).toBe(clips);
    expect(at(nudge(clips, new Set(['a']), 1))[0][1]).toBe(0.5);
  });
});
