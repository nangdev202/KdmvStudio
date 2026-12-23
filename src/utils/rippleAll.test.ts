import { beforeEach, describe, expect, it } from 'vitest';
import type { TimelineClipState } from '../types/editor';
import { useTimelineStore, type TimelineTrack } from '../store/useTimelineStore';
import { closeGapsAll, removeRange, rippleTrimAll } from './rippleAll';

const clip = (id: string, trackId: string, startTime: number, duration: number, extra: Partial<TimelineClipState> = {}): TimelineClipState => ({
  id, trackId, type: 'video', src: 'a.mp4', name: id, startTime, duration, inPoint: 0, outPoint: duration,
  transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, color: '#000', ...extra,
});
const at = (clips: TimelineClipState[]) => clips.map((c) => [c.id, c.startTime, c.duration]);
const none = new Set<string>();
const scene = [clip('v1', 'v', 0, 4), clip('v2', 'v', 4, 4), clip('cap', 't', 1, 1), clip('cap2', 't', 5, 1), clip('bgm', 'a', 0, 10)];

describe('ripple across all tracks', () => {
  it('takes the range out of every track, splitting what spans it', () => {
    expect(at(removeRange(scene, 0, 4, none, () => 'new'))).toEqual([['v2', 0, 4], ['cap2', 1, 1], ['bgm', 0, 6]]);
    expect(at(removeRange(scene, 2, 3, none, () => 'new'))).toEqual([['v1', 0, 2], ['new', 2, 1], ['v2', 3, 4], ['cap', 1, 1], ['cap2', 4, 1], ['bgm', 0, 2], ['new', 2, 7]]);
  });

  it('leaves locked tracks alone', () => {
    expect(at(removeRange(scene, 0, 4, new Set(['a']))).at(-1)).toEqual(['bgm', 0, 10]);
  });

  it('follows a ripple trim drag in both directions', () => {
    expect(at(rippleTrimAll(scene, scene[0], 'end', 3, 100, none))).toEqual([['v1', 0, 3], ['v2', 3, 4], ['cap', 1, 1], ['cap2', 4, 1], ['bgm', 0, 3], expect.anything()]);
    expect(at(rippleTrimAll(scene, scene[0], 'end', 6, 100, none))).toEqual([['v1', 0, 6], ['v2', 6, 4], ['cap', 1, 1], ['cap2', 7, 1], ['bgm', 0, 10]]);
  });

  it('closes gaps without deleting anything', () => {
    const gappy = [clip('v1', 'v', 2, 2), clip('v2', 'v', 6, 2), clip('title', 't', 0, 1), clip('cap', 't', 6.5, 1)];
    expect(at(closeGapsAll(gappy, 'v', none))).toEqual([['v1', 0, 2], ['v2', 2, 2], ['title', 0, 1], ['cap', 2.5, 1]]);
  });
});

describe('timeline ripple delete', () => {
  const tracks: TimelineTrack[] = [{ id: 'v', type: 'video', name: 'Video' }, { id: 't', type: 'text', name: 'Text' }, { id: 'a', type: 'audio', name: 'Audio' }];
  beforeEach(() => useTimelineStore.setState({ tracks, clips: scene, markers: [{ id: 'm', time: 6, note: '', color: '#fff' }], past: [], future: [], syncRipple: true }));
  const remove = (id: string) => {
    useTimelineStore.setState({ selectedClipId: id });
    useTimelineStore.getState().rippleDeleteSelected();
    return useTimelineStore.getState();
  };

  it('takes captions and markers along with the video, in one undo step', () => {
    const after = remove('v1');
    expect(at(after.clips)).toEqual([['v2', 0, 4], ['cap2', 1, 1], ['bgm', 0, 6]]);
    expect(after.markers?.[0].time).toBe(2);
    after.undo();
    expect(useTimelineStore.getState().clips).toEqual(scene);
  });

  it('stays on its own track for a caption, or with the switch off', () => {
    expect(at(remove('cap').clips)).toEqual([['v1', 0, 4], ['v2', 4, 4], ['cap2', 4, 1], ['bgm', 0, 10]]);
    useTimelineStore.setState({ clips: scene, syncRipple: false });
    expect(at(remove('v1').clips)).toEqual([['v2', 0, 4], ['cap', 1, 1], ['cap2', 5, 1], ['bgm', 0, 10]]);
  });
});
