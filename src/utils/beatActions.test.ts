import { beforeEach, describe, expect, it } from 'vitest';
import { useTimelineStore } from '../store/useTimelineStore';
import { beatCutPoints, markersFromBeats } from './beatActions';

describe('beat actions', () => {
  it('marks only beats that have no marker', () => {
    const made = markersFromBeats([1, 2], [{ id: 'a', time: 1.02, note: '', color: '' }], () => 'id');
    expect(made.map((m) => m.time)).toEqual([2]);
  });

  it('cuts on every nth beat and never leaves a sliver', () => {
    const clip = { startTime: 1, duration: 4 };
    expect(beatCutPoints(clip, [0.5, 1.05, 2, 3, 4, 4.95])).toEqual([2, 3, 4]);
    expect(beatCutPoints(clip, [2, 3, 4], 2)).toEqual([2, 4]);
  });
});

describe('beat actions in the timeline', () => {
  beforeEach(() => {
    useTimelineStore.setState({
      tracks: [{ id: 'video-1', type: 'video', name: 'Video' }],
      clips: [
        {
          id: 'a', trackId: 'video-1', type: 'video', src: 'a.mp4', name: 'a', startTime: 0, duration: 4, inPoint: 0, outPoint: 4,
          transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, color: '#000',
        },
      ],
      markers: [], beatMarkers: [1, 2, 3], selectedClipId: 'a', past: [], future: [],
    });
  });

  it('cuts the selected clip as one step that undoes and redoes', () => {
    expect(useTimelineStore.getState().cutToBeats()).toBe(3);
    const pieces = useTimelineStore.getState().clips;
    expect(pieces.map((c) => [c.startTime, c.duration, c.inPoint])).toEqual([[0, 1, 0], [1, 1, 1], [2, 1, 2], [3, 1, 3]]);
    useTimelineStore.getState().undo();
    expect(useTimelineStore.getState().clips).toHaveLength(1);
    useTimelineStore.getState().redo();
    expect(useTimelineStore.getState().clips).toHaveLength(4);
  });

  it('does nothing on a locked track', () => {
    useTimelineStore.setState({ tracks: [{ id: 'video-1', type: 'video', name: 'Video', locked: true }] });
    expect(useTimelineStore.getState().cutToBeats()).toBe(0);
    expect(useTimelineStore.getState().past).toHaveLength(0);
  });

  it('adds beat markers as one undoable step', () => {
    expect(useTimelineStore.getState().markBeats()).toBe(3);
    expect(useTimelineStore.getState().markBeats()).toBe(0);
    useTimelineStore.getState().undo();
    expect(useTimelineStore.getState().markers).toEqual([]);
  });
});

describe('splitting a media clip', () => {
  it('starts the right half where the left half stops in the source', () => {
    useTimelineStore.setState({
      tracks: [{ id: 'video-1', type: 'video', name: 'Video' }],
      clips: [{ id: 'a', trackId: 'video-1', type: 'video', src: 'a.mp4', name: 'a', startTime: 2, duration: 4, inPoint: 1, outPoint: 5, transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, color: '#000' }],
      selectedClipId: 'a', playheadTime: 3, past: [], future: [],
    });
    useTimelineStore.getState().splitClipAtPlayhead();
    expect(useTimelineStore.getState().clips.map((c) => [c.inPoint, c.outPoint])).toEqual([[1, 2], [2, 5]]);
  });
});
