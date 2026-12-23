import { describe, expect, it } from 'vitest';
import { useTimelineStore } from '../store/useTimelineStore';

describe('slider history', () => {
  it('records a whole mask drag as one step', () => {
    const clip: any = { id: 'a', trackId: 'video-1', type: 'video', src: '', name: 'a', startTime: 0, duration: 2, transform: {}, mask: { shape: 'circle', feather: 0 } };
    useTimelineStore.setState({ clips: [clip], past: [], future: [] });
    const { tracks, clips, setClipMaskPreview, commitPreview } = useTimelineStore.getState();
    for (const feather of [10, 20, 30]) setClipMaskPreview('a', { feather });
    commitPreview({ tracks, clips });
    expect(useTimelineStore.getState().past).toHaveLength(1);
    useTimelineStore.getState().undo();
    expect(useTimelineStore.getState().clips[0].mask!.feather).toBe(0);
  });
});
