import { describe, expect, it } from 'vitest';
import { dubCues, keptVoiceEnds } from './dubbing';
import { useDubStore } from '../store/useDubStore';
import { planSubtitleAudioTrack } from './subtitleAudio';
import { duckingForTimeline } from './audioDucking';
import type { SubtitleTtsItem } from '../types/audioGen';
import type { TimelineClipState } from '../types/editor';

const sub = (id: string, startTime: number, duration: number): TimelineClipState => ({
  id, trackId: 'text-1', type: 'text', src: '', name: id, startTime, duration, inPoint: 0, outPoint: duration,
  transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, color: '#000',
});
const spoken = (clipId: string, durationSec: number) => ({ clipId, ok: true, filePath: `/tmp/${clipId}.wav`, durationSec });
const item = (clipId: string): SubtitleTtsItem => ({ clipId, text: `text ${clipId}`, voiceId: 'v', language: 'km', speed: 1, pitchSemitones: 0 });

describe('duration fit', () => {
  const subs = [sub('a', 0, 2), sub('b', 2.08, 2)];
  const plan = (fitMode: 'pad-silence' | 'trim-soft' | 'tempo-stretch', seconds: number) =>
    planSubtitleAudioTrack(subs, [spoken('a', seconds), spoken('b', 2)], { trackId: 'vo', syncMode: 'match-timestamps', fitMode });

  it('pad-silence keeps natural speed and never overlaps the next line', () => {
    const { audioClips, fits } = plan('pad-silence', 3);
    expect(audioClips[0].speed).toBeUndefined();
    expect(fits.get('a')?.overflowSec).toBe(1);
    expect(audioClips[1].startTime).toBe(3);
  });

  it('trim-soft cuts to the slot with a fade', () => {
    const { audioClips, fits } = plan('trim-soft', 3);
    expect(audioClips[0]).toMatchObject({ duration: 2, outPoint: 2, fadeOut: 0.15 });
    expect(fits.get('a')?.trimmedSec).toBe(1);
  });

  it('tempo-stretch stays within the natural speed limits', () => {
    expect(plan('tempo-stretch', 4).audioClips[0].speed).toBe(1.18);
    expect(plan('tempo-stretch', 1).audioClips[0].speed).toBe(0.85);
    expect(plan('tempo-stretch', 2.2).audioClips[0].speed).toBe(1.1);
  });

  it('regenerating one line leaves the others and replaces only its own clip', () => {
    const planned = planSubtitleAudioTrack(subs, [spoken('b', 2)], {
      trackId: 'vo', syncMode: 'match-timestamps', fitMode: 'pad-silence', keptEnds: new Map([['a', 2.5]]),
    });
    expect(planned.audioClips.map((c) => c.id)).toEqual(['vo-b']);
    expect(planned.audioClips[0].startTime).toBe(2.5);
    expect([...planned.subtitleUpdates.keys()]).toEqual(['b']);
  });
});

describe('dubCues', () => {
  it('uses a speaker’s first line as the voice sample for the rest', async () => {
    const references: Array<string | undefined> = [];
    await dubCues([{ item: item('a'), speaker: 'S1' }, { item: item('b'), speaker: 'S1' }, { item: item('c'), speaker: 'S2' }], {
      chain: ['voxcpm2_local'],
      profiles: {},
      generate: async (i) => {
        references.push(i.voiceProfile?.referenceAudioPath);
        return spoken(i.clipId, 1);
      },
    });
    expect(references).toEqual([undefined, '/tmp/a.wav', undefined]);
  });

  it('records a failed line and carries on', async () => {
    const results = await dubCues([{ item: item('a') }, { item: item('b') }], {
      chain: ['edge_tts'],
      profiles: {},
      generate: async (i) => (i.clipId === 'a' ? { clipId: 'a', ok: false, error: 'offline' } : spoken('b', 1)),
    });
    expect(results.map((r) => r.ok)).toEqual([false, true]);
    expect(results[0].error).toContain('offline');
  });
});

describe('regenerating part of a dub', () => {
  it('keeps the end of every voiceover that is not being redone', () => {
    const clips = [
      { id: 'vo-a', startTime: 0, duration: 2 },
      { id: 'vo-b', startTime: 3, duration: 1 },
      { id: 'music', startTime: 0, duration: 9 },
    ];
    expect([...keptVoiceEnds(clips, new Set(['b']))]).toEqual([['a', 2]]);
  });

  it('remembers failed lines until they succeed', () => {
    const { finish } = useDubStore.getState();
    finish([{ clipId: 'a', ok: false, error: 'offline' }, { clipId: 'b', ok: false, error: 'offline' }]);
    finish([spoken('a', 1)]);
    expect(useDubStore.getState().failed).toEqual({ b: 'offline' });
  });

  it('does not count a cancelled line as failed', async () => {
    let cancelled = false;
    const results = await dubCues([{ item: item('a') }, { item: item('b') }], {
      chain: ['edge_tts'],
      profiles: {},
      isCancelled: () => cancelled,
      generate: async () => {
        cancelled = true;
        return { clipId: 'a', ok: false, error: 'worker exited' };
      },
    });
    expect(results).toEqual([]);
  });
});

describe('duckingForTimeline', () => {
  it('turns a percentage into the decibels the export takes', () => {
    expect(duckingForTimeline()).toEqual({ enabled: true, duckDb: 8, attackMs: 20, releaseMs: 300 });
    expect(duckingForTimeline({ amount: 99 }).duckDb).toBe(15);
  });
});
