import { describe, expect, it } from 'vitest';
import { translateSubtitlesBatch } from '../../electron/translateSubtitles';
import { useTimelineStore } from '../store/useTimelineStore';

describe('translateSubtitlesBatch', () => {
  it('sends Google several lines in one request', async () => {
    let calls = 0;
    const fetchImpl = (async (url: string) => {
      calls++;
      const lines = new URL(url).searchParams.get('q')!.split('\n');
      return { ok: true, json: async () => [lines.map((l, n) => [`km:${l}${n < lines.length - 1 ? '\n' : ''}`])] };
    }) as unknown as typeof fetch;
    const items = Array.from({ length: 25 }, (_, n) => ({ id: String(n), text: `line ${n}` }));
    const res = await translateSubtitlesBatch({ items, sourceLang: 'en', targetLang: 'km', provider: 'google' }, fetchImpl);
    expect(calls).toBe(2);
    expect(res.items[24].translated).toBe('km:line 24');
  });

  it('stops asking once Google refuses this computer', async () => {
    let calls = 0;
    const fetchImpl = (async () => { calls++; return { ok: false, status: 429 }; }) as unknown as typeof fetch;
    const items = Array.from({ length: 100 }, (_, n) => ({ id: String(n), text: `line ${n}` }));
    const res = await translateSubtitlesBatch({ items, sourceLang: 'en', targetLang: 'km', provider: 'google' }, fetchImpl);
    expect(calls).toBeLessThanOrEqual(2);
    expect(res.ok).toBe(false);
    expect(res.error).toContain('blocking this computer');
  });

  it('asks the chosen AI for the chosen language', async () => {
    const bodies: any[] = [];
    const fetchImpl = (async (_url: string, init: any) => {
      bodies.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Hello' }] }) };
    }) as unknown as typeof fetch;
    const res = await translateSubtitlesBatch({
      items: [{ id: '1', text: 'សួស្តី' }], sourceLang: 'km', targetLang: 'en', provider: 'anthropic',
      route: { primaryProvider: 'gemini', fallbackOrder: ['google'], timeoutMs: 5000, retries: 0 },
      providerCredentials: { anthropic: 'test-key' },
    }, fetchImpl);
    expect(res.items).toEqual([{ id: '1', translated: 'Hello' }]);
    expect(bodies[0].model).toBe('claude-haiku-5-5');
    expect(bodies[0].system).toContain('from Khmer into natural conversational English');
  });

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

