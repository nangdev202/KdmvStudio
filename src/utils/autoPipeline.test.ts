import { beforeEach, describe, expect, it } from 'vitest';
import { applyPostTranscriptionEnrichment } from '../hooks/useAutoPipeline';
import { useAutoPipelineStore } from '../store/useAutoPipelineStore';
import { useDubStore } from '../store/useDubStore';
import { useTimelineStore } from '../store/useTimelineStore';
import type { PipelineAdapters, PipelineControl, PipelineCue } from '../types/autoPipeline';
import type { TimelineClipState } from '../types/editor';
import { createPauseGate, runAutoPipeline } from './autoPipeline';
import { DEFAULT_DUB_SETTINGS, fitCues } from './cueTiming';

const context = { settings: DEFAULT_DUB_SETTINGS, profiles: {}, provider: 'edge_tts' };
const ducking = { duckMusicDb: 9, attackMs: 40, releaseMs: 500 };
const cue = (cueId: string, startSec: number, endSec: number, more: Partial<PipelineCue> = {}): PipelineCue => ({
  cueId, groupId: `group-${cueId}`, startSec, endSec, sourceText: cueId, khmerText: 'សួស្តី', status: 'voiced',
  wavPath: `/${cueId}.wav`, durationSec: endSec - startSec, ...more,
});
const music: TimelineClipState = {
  id: 'song', trackId: 'bgm', type: 'audio', src: '/song.mp3', name: 'song', startTime: 0, duration: 30, inPoint: 0, outPoint: 30,
  transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, color: '#000',
};
const off = { enabled: false, duckDb: 12, attackMs: 25, releaseMs: 350, targetRole: 'music' as const };
const state = () => useTimelineStore.getState();
const insert = (cues: PipelineCue[]) => state().applyAutoPipeline({ cues, context, ducking });

beforeEach(() => {
  useTimelineStore.setState({ tracks: [{ id: 'bgm', type: 'audio', name: 'BGM' }], clips: [music], autoDucking: off, past: [], future: [] });
});

describe('track assignment', () => {
  it('puts captions, linked voiceover and ducking where they belong', () => {
    insert([cue('a', 0, 2), cue('b', 3, 5)]);
    const track = (id: string) => state().tracks.find((t) => t.id === state().clips.find((c) => c.id === id)!.trackId)!.name;
    expect([track('a'), track('vo-a'), track('b'), track('vo-b')]).toEqual(['Captions', 'VO', 'Captions', 'VO']);
    const [caption, voice] = ['a', 'vo-a'].map((id) => state().clips.find((c) => c.id === id)!);
    expect(voice).toMatchObject({ cueId: 'a', groupId: caption.groupId, audioRole: 'dialogue' });
    expect(voice.voiceSignature).toMatch(/^h1:/);
    expect(state().clips.find((c) => c.id === 'song')!.audioRole).toBe('music');
    expect(state().autoDucking).toEqual({ enabled: true, duckDb: 9, attackMs: 40, releaseMs: 500, targetRole: 'music' });
  });

  it('replaces a line in place when it is inserted again', () => {
    insert([cue('a', 0, 2)]);
    insert([cue('a', 0, 2, { wavPath: '/new.wav' })]);
    expect(state().clips.filter((c) => c.id === 'vo-a').map((c) => c.src)).toEqual(['/new.wav']);
    expect(state().tracks.filter((t) => t.name === 'VO')).toHaveLength(1);
  });
});

describe('duration fit', () => {
  const overlaps = (list: TimelineClipState[]) => list.sort((a, b) => a.startTime - b.startTime).some((c, i, all) => i > 0 && c.startTime < all[i - 1].startTime + all[i - 1].duration - 1e-6);

  it('clamps speed and pushes later lines so nothing overlaps', () => {
    insert([cue('a', 0, 2, { durationSec: 6 }), cue('b', 2, 4, { durationSec: 0.5 }), cue('c', 3, 6)]);
    const voices = state().clips.filter((c) => c.id.startsWith('vo-'));
    for (const v of voices) expect((v.speed ?? 1) >= 0.85 && (v.speed ?? 1) <= 1.4).toBe(true);
    expect(overlaps(voices)).toBe(false);
    expect(overlaps(state().clips.filter((c) => c.type === 'text'))).toBe(false);
  });

  it('uses the pause after a line before pushing the next one', () => {
    const places = fitCues([{ id: 'a', start: 0, end: 1, seconds: 2.4 }, { id: 'b', start: 3, end: 4, seconds: 1 }]);
    expect(places.get('a')).toMatchObject({ speed: 1, duration: 2.4 });
    expect(places.get('b')!.start).toBe(3);
  });

  it('steps past audio that is already on the VO track', () => {
    expect(fitCues([{ id: 'a', start: 0, end: 2, seconds: 2 }], [{ start: 1, end: 5 }]).get('a')!.start).toBe(5);
  });
});

describe('atomic insert', () => {
  const before = () => ({ tracks: state().tracks, clips: state().clips, autoDucking: state().autoDucking, past: state().past });

  it('changes nothing when a cue has no audio', () => {
    const was = before();
    expect(() => insert([cue('a', 0, 2), cue('b', 3, 5, { wavPath: undefined })])).toThrow(/no audio/);
    expect(before()).toEqual(was);
    expect(state().tracks).toBe(was.tracks);
  });

  it('changes nothing when the VO track is locked', () => {
    useTimelineStore.setState({ tracks: [...state().tracks, { id: 'vo', type: 'audio', name: 'VO', locked: true }] });
    const was = before();
    expect(() => insert([cue('a', 0, 2)])).toThrow(/Unlock/);
    expect(before()).toEqual(was);
  });

  it('is one Undo step that Redo restores', () => {
    insert([cue('a', 0, 2), cue('b', 3, 5)]);
    const after = before();
    expect(after.past).toHaveLength(1);
    state().undo();
    expect([state().clips, state().autoDucking, state().tracks.length]).toEqual([[music], off, 1]);
    state().redo();
    expect([state().clips, state().autoDucking, state().tracks]).toEqual([after.clips, after.autoDucking, after.tracks]);
  });
});

describe('orchestrator', () => {
  const control = (signal = new AbortController().signal): PipelineControl => ({ signal, waitWhilePaused: async () => {}, onStage: () => {}, onCues: () => {} });
  const heard = [cue('a', 0, 2, { khmerText: '', status: 'pending', wavPath: undefined }), cue('b', 3, 5, { khmerText: '', status: 'pending', wavPath: undefined })];
  const spoken: string[] = [];
  const ports = (more: Partial<PipelineAdapters> = {}): PipelineAdapters => ({
    transcribe: async () => heard,
    translate: async (cues) => new Map(cues.map((c) => [c.cueId, `ខ្មែរ ${c.cueId}`])),
    contentHash: (c) => `${c.khmerText}:${c.endSec - c.startSec}`,
    voice: async (c) => { spoken.push(c.cueId); return { path: `/${c.cueId}.wav`, durationSec: 1 }; },
    insert: async (cues) => cues,
    ...more,
  });
  beforeEach(() => { spoken.length = 0; });

  it('retries only what failed, keeping the other audio', async () => {
    const first = await runAutoPipeline([], ports({ voice: async (c) => { if (c.cueId === 'b') throw new Error('no voice'); return { path: '/a.wav', durationSec: 1 }; } }), control());
    expect(first.map((c) => c.status)).toEqual(['inserted', 'failed']);
    const again = await runAutoPipeline(first, ports({ transcribe: async () => { throw new Error('transcribed twice'); } }), control());
    expect(spoken).toEqual(['b']);
    expect(again.map((c) => c.status)).toEqual(['inserted', 'inserted']);
  });

  it('speaks a line again only when its content hash changed', async () => {
    const done = await runAutoPipeline([], ports(), control());
    spoken.length = 0;
    await runAutoPipeline(done.map((c) => (c.cueId === 'a' ? { ...c, khmerText: 'ថ្មី' } : c)), ports(), control());
    expect(spoken).toEqual(['a']);
  });

  it('keeps the audio when the insert fails, and inserts it later without speaking again', async () => {
    let kept: PipelineCue[] = [];
    const watch = { ...control(), onCues: (next: PipelineCue[]) => { kept = next; } };
    await expect(runAutoPipeline([], ports({ insert: async () => { throw new Error('locked'); } }), watch)).rejects.toThrow('locked');
    expect(kept.map((c) => [c.status, c.wavPath])).toEqual([['voiced', '/a.wav'], ['voiced', '/b.wav']]);
    spoken.length = 0;
    const after = await runAutoPipeline(kept, ports(), control());
    expect(spoken).toEqual([]);
    expect(after.every((c) => c.status === 'inserted')).toBe(true);
  });

  const watched = (base: PipelineControl) => {
    const seen = { cues: [] as PipelineCue[] };
    return { seen, control: { ...base, onCues: (next: PipelineCue[]) => { seen.cues = next; } } };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('holds at the next step while paused and carries on when resumed', async () => {
    const gate = createPauseGate();
    const signal = new AbortController().signal;
    const run = runAutoPipeline(
      [],
      ports({ voice: async (c) => { spoken.push(c.cueId); gate.pause(); return { path: `/${c.cueId}.wav`, durationSec: 1 }; } }),
      { ...control(signal), waitWhilePaused: () => gate.wait(signal) }
    );
    await settle();
    await settle();
    expect(spoken).toEqual(['a']);
    gate.resume();
    await settle();
    expect(spoken).toEqual(['a', 'b']);
    gate.resume();
    expect((await run).map((c) => c.status)).toEqual(['inserted', 'inserted']);
  });

  it('ends with an AbortError when cancelled, without inserting, and keeps the finished audio', async () => {
    const stop = new AbortController();
    let inserted = false;
    const { seen, control: watching } = watched(control(stop.signal));
    const run = runAutoPipeline(
      [],
      ports({
        voice: async (c) => { if (c.cueId === 'b') { stop.abort(); throw new Error('killed'); } return { path: '/a.wav', durationSec: 1 }; },
        insert: async (c) => { inserted = true; return c; },
      }),
      watching
    );
    await expect(run).rejects.toMatchObject({ name: 'AbortError' });
    expect(inserted).toBe(false);
    expect(seen.cues.map((c) => [c.status, c.wavPath])).toEqual([['voiced', '/a.wav'], ['translated', undefined]]);
  });

  it('releases a paused run when it is cancelled', async () => {
    const gate = createPauseGate();
    const stop = new AbortController();
    gate.pause();
    const run = runAutoPipeline([], ports(), { ...control(stop.signal), waitWhilePaused: () => gate.wait(stop.signal) });
    stop.abort();
    await expect(run).rejects.toMatchObject({ name: 'AbortError' });
    expect(spoken).toEqual([]);
  });

  it('retryFailed redoes only the failed lines, even with other lines waiting', async () => {
    const cached = [
      cue('a', 0, 2, { status: 'failed', wavPath: undefined }),
      cue('b', 3, 5, { status: 'translated', wavPath: undefined }),
      cue('c', 6, 8, { status: 'inserted', khmerText: 'ថ្មី', contentHash: 'old' }),
      cue('d', 9, 11, { status: 'voiced', contentHash: 'សួស្តី:2' }),
    ];
    const placed: string[] = [];
    const after = await runAutoPipeline(cached, ports({ insert: async (c) => { placed.push(...c.map((x) => x.cueId)); return c; } }), control(), { only: new Set(['a']) });
    expect([spoken, placed]).toEqual([['a'], ['a']]);
    expect(after.slice(1)).toEqual(cached.slice(1));
  });

  it('enriches cues with gender, speaking rate, pauses, QC flags, pre-mapped Khmer voices, and preserves word timings on insert', () => {
    useDubStore.setState({ settings: {}, detectedSpeakers: {}, failed: {}, progress: null, cancelled: false });
    const runCtx = { settings: { ...DEFAULT_DUB_SETTINGS }, profiles: {}, provider: 'edge_tts' };
    const rawCues: PipelineCue[] = [
      cue('k1', 0, 2, {
        sourceText: 'សួស្តី បងប្អូន',
        khmerText: 'សួស្តី បងប្អូន',
        words: [
          { word: 'សួស្តី', start: 0.1, end: 0.9 },
          { word: 'បងប្អូន', start: 1.1, end: 1.9 },
        ],
        speakerId: 'SPEAKER_01',
        gender: 'female',
        genderConfidence: 0.94,
        asrConfidence: 0.35,
      }),
      cue('k2', 2.8, 4.8, {
        sourceText: 'បាទ អរគុណ',
        khmerText: 'បាទ អរគុណ',
        speakerId: 'SPEAKER_02',
        gender: 'male',
        genderConfidence: 0.89,
        asrConfidence: 0.91,
      }),
    ];

    const { cues: enriched, summary } = applyPostTranscriptionEnrichment(rawCues, runCtx, { runKey: 'test-run' });
    expect(enriched[0].assignedVoiceId).toBe('km-KH-SreymomNeural');
    expect(enriched[1].assignedVoiceId).toBe('km-KH-PisethNeural');
    expect(enriched[0].pauseAfterSec).toBeCloseTo(0.8, 2);
    expect(enriched[0].lowConfidence).toBe(true);
    expect(summary.lowConfidenceCount).toBe(1);
    expect(useAutoPipelineStore.getState().enrichment['test-run'].characters).toHaveLength(2);

    insert(enriched);
    const placedK1 = state().clips.find((c) => c.id === 'k1')!;
    expect(placedK1.speakerId).toBe('SPEAKER_01');
    expect(placedK1.detectedGender).toBe('female');
    expect(placedK1.asrConfidence).toBe(0.35);
    expect(placedK1.captionWords).toEqual([
      { word: 'សួស្តី', start: 0.1, end: 0.9 },
      { word: 'បងប្អូន', start: 1.1, end: 1.9 },
    ]);
  });
});
