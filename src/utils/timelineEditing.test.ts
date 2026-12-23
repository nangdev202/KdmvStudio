import { beforeEach, describe, expect, it } from 'vitest';
import { useTimelineStore } from '../store/useTimelineStore';
import { rippleTrim, rollTrim } from './trimModes';

const clip = (id: string, startTime: number, patch: any = {}): any => ({
  id, trackId: 'video-1', type: 'video', src: '/v.mp4', name: id, startTime, duration: 4, inPoint: 2, outPoint: 6,
  color: '#000', transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, ...patch,
});
const spans = (clips: any[]) => clips.map((c) => [c.startTime, c.duration, c.inPoint]);

describe('trim modes', () => {
  const base = [clip('a', 0), clip('b', 4), clip('c', 8)];

  it('ripple moves what follows along', () => {
    expect(spans(rippleTrim(base, base[0], 'end', 2, 10))).toEqual([[0, 2, 2], [2, 4, 2], [6, 4, 2]]);
    expect(spans(rippleTrim(base, base[1], 'start', 5, 10))).toEqual([[0, 4, 2], [4, 3, 3], [7, 4, 2]]);
  });

  it('roll moves the cut and nothing else, as far as both sources allow', () => {
    expect(spans(rollTrim(base, base[0], 'end', 5, () => 10))).toEqual([[0, 5, 2], [5, 3, 3], [8, 4, 2]]);
    // b has only 2s of source before its in point, so the cut cannot go back further than 2
    expect(spans(rollTrim(base, base[1], 'start', 1, () => 10))).toEqual([[0, 2, 2], [2, 6, 0], [8, 4, 2]]);
  });
});

describe('markers and compound clips', () => {
  const store = () => useTimelineStore.getState();
  beforeEach(() => useTimelineStore.setState({ clips: [clip('a', 0), clip('b', 4), clip('t', 1, { trackId: 'text-1', type: 'text', src: '' })], markers: [], sequences: [], selection: [], selectedClipId: null, past: [], future: [] }));
  const depth = () => store().clips.map((c) => c.compound?.length ?? 0);

  it('adds, edits and undoes markers', () => {
    store().addMarker(3);
    store().updateMarker(store().markers[0].id, { note: 'cut here', color: '#FF6B6B' });
    expect(store().markers[0]).toMatchObject({ time: 3, note: 'cut here' });
    store().undo();
    expect(store().markers[0].note).toBe('');
    store().undo();
    expect(store().markers).toEqual([]);
    store().redo();
    expect(store().markers).toHaveLength(1);
  });

  it('collapses, nests, moves and expands, all undoable', () => {
    store().selectClip('a');
    store().toggleInSelection('t');
    store().collapseSelection('intro');
    expect(depth()).toEqual([1, 0, 1]);
    store().selectClip('a');
    store().toggleInSelection('b');
    store().collapseSelection('act');
    expect(depth()).toEqual([2, 1, 2]);
    const outer = store().clips[0].compound!.at(-1)!.id;
    store().moveCompoundTo(outer, 0, 10);
    expect(store().clips.map((c) => c.startTime)).toEqual([10, 14, 11]);
    store().expandCompound(outer);
    expect(depth()).toEqual([1, 0, 1]);
    store().undo();
    store().undo();
    store().undo();
    expect(depth()).toEqual([1, 0, 1]);
    expect(store().clips[0].startTime).toBe(0);
  });

  it('inserts a saved sequence as an independent copy', () => {
    store().selectClip('a');
    store().toggleInSelection('t');
    store().collapseSelection('intro');
    store().saveSequence(store().clips[0].compound![0].id);
    store().insertSequence(store().sequences[0].id, 20);
    const copies = store().clips.slice(3);
    expect(copies.map((c) => c.startTime)).toEqual([20, 21]);
    expect(new Set(store().clips.map((c) => c.id)).size).toBe(5);
    expect(copies[0].compound![0].id).not.toBe(store().clips[0].compound![0].id);
  });

  it('deletes a whole compound from the keyboard', () => {
    store().selectClip('a');
    store().toggleInSelection('t');
    store().collapseSelection('intro');
    store().selectClip('a');
    store().deleteSelected();
    expect(store().clips.map((c) => c.id)).toEqual(['b']);
  });
});
