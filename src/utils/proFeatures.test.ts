import { describe, expect, it } from 'vitest';
import { translateSubtitlesBatch } from '../../electron/translateSubtitles';
import { useTimelineStore } from '../store/useTimelineStore';

describe('translateSubtitlesBatch', () => {
  it('translates Khmer and English lines in batch', async () => {
    const mockFetch = (async (url: string) => ({
      ok: true,
      status: 200,
      json: async () => [[[`Translated: ${decodeURIComponent(url.split('&q=')[1])}`]]],
    })) as unknown as typeof fetch;

    const res = await translateSubtitlesBatch(
      {
        sourceLang: 'en',
        targetLang: 'km',
        items: [
          { id: 'c1', text: 'Hello' },
          { id: 'c2', text: 'Welcome' },
        ],
      },
      mockFetch
    );
    expect(res.ok).toBe(true);
    expect(res.items).toEqual([
      { id: 'c1', translated: 'Translated: Hello' },
      { id: 'c2', translated: 'Translated: Welcome' },
    ]);
  });
});

describe('CapCut Pro timeline store actions', () => {
  it('extracts audio from video clip and manages tracks', () => {
    const store = useTimelineStore.getState();
    const vidId = store.addClip({
      trackId: 'video-1',
      type: 'video',
      src: '/tmp/demo.mp4',
      name: 'Demo',
      startTime: 2,
      duration: 5,
      inPoint: 0,
      outPoint: 5,
      transform: { x: 10, y: 20, scale: 1.5, rotation: 15, opacity: 0.8 },
      color: '#1E4D6B',
    });

    const extractedId = useTimelineStore.getState().extractAudioFromClip(vidId);
    expect(extractedId).toBeTruthy();

    const updatedVideo = useTimelineStore.getState().clips.find((c) => c.id === vidId);
    const audioClip = useTimelineStore.getState().clips.find((c) => c.id === extractedId);
    expect(updatedVideo?.volume).toBe(0);
    expect(audioClip?.type).toBe('audio');
    expect(audioClip?.groupId).toBe(updatedVideo?.groupId);

    useTimelineStore.getState().resetTransform(vidId);
    expect(useTimelineStore.getState().clips.find((c) => c.id === vidId)?.transform.scale).toBe(1);

    const voTrack = useTimelineStore.getState().ensureTrack('audio', 'Voiceover');
    expect(useTimelineStore.getState().ensureTrack('audio', 'Voiceover')).toBe(voTrack);
  });
});

