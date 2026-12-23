import { expect, it } from 'vitest';
import { clipsInView, tracksToShow, viewPage } from './timelineView';

const clips = Array.from({ length: 600 }, (_, i) => ({ id: String(i), trackId: 'sub', startTime: i * 4, duration: 2 }));

it('draws only the clips around the view, plus the selected one', () => {
  const shown = clipsInView(clips, viewPage(0, 1000), 1000, 20, new Set(['599']));
  expect(shown.length).toBeLessThan(40);
  expect(shown[0].id).toBe('0');
  expect(shown.at(-1)!.id).toBe('599');
});

it('folds away empty tracks only when there is something to show', () => {
  const tracks = [{ id: 'sub' }, { id: 'fx' }];
  expect(tracksToShow(tracks, clips, true)).toEqual([{ id: 'sub' }]);
  expect(tracksToShow(tracks, [], true)).toEqual(tracks);
  expect(tracksToShow(tracks, clips, false)).toEqual(tracks);
});
