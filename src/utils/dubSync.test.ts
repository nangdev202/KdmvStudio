import { describe, expect, it } from 'vitest';
import type { TimelineClipState } from '../types/editor';
import { cueHash, DEFAULT_DUB_SETTINGS, outOfSync, realign, stampVoiceClips, type VoiceContext } from './cueTiming';
import { planSubtitleAudioTrack } from './subtitleAudio';

const context: VoiceContext = { settings: DEFAULT_DUB_SETTINGS, profiles: {}, provider: 'edge_tts' };

const cue = (id: string, startTime: number, duration: number, more: Partial<TimelineClipState> = {}): TimelineClipState => ({
  id, trackId: 't', type: 'text', src: '', name: `ជំរាបសួរ ${id}`, startTime, duration, inPoint: 0, outPoint: duration,
  transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, color: '#000', ...more,
});

function voiced(cues: TimelineClipState[], seconds: number[]) {
  const results = cues.map((c, i) => ({ clipId: c.id, ok: true, filePath: `/${c.id}.wav`, durationSec: seconds[i] }));
  const { audioClips } = planSubtitleAudioTrack(cues, results, { trackId: 'vo', syncMode: 'match-timestamps', fitMode: 'tempo-stretch' });
  return stampVoiceClips(audioClips, cues, new Map(results.map((r) => [r.clipId, r.durationSec])), context);
}

const patched = (list: TimelineClipState[], patches: Map<string, Partial<TimelineClipState>>) => list.map((c) => ({ ...c, ...patches.get(c.id) }));

describe('cue hash', () => {
  const base = { text: 'សួស្តី អ្នក', voiceProfileId: 'v', fitMode: 'tempo-stretch' as const, targetDurationMs: 2000 };

  it('changes with each of its four parts', () => {
    const all = [base, { ...base, text: 'លាហើយ' }, { ...base, voiceProfileId: 'w' }, { ...base, fitMode: 'trim-soft' as const }, { ...base, targetDurationMs: 2010 }];
    expect(new Set(all.map(cueHash)).size).toBe(5);
  });

  it('ignores spacing and zero-width word breaks', () => {
    expect(cueHash({ ...base, text: '  សួស្តី\u200B   អ្នក ' })).toBe(cueHash(base));
  });
});

describe('out-of-sync voiceover', () => {
  const cues = [cue('a', 0, 2), cue('b', 4, 2)];
  const voice = voiced(cues, [2, 2]);
  const states = (lines: TimelineClipState[], more: Partial<VoiceContext> = {}) => [...outOfSync(lines, voice, { ...context, ...more })];

  it('is in sync when just made', () => {
    expect(states(cues)).toEqual([]);
  });

  it('asks for new audio when the words or voice change', () => {
    expect(states([{ ...cues[0], name: 'ថ្មី' }, cues[1]])).toEqual([['a', 'content']]);
    expect(states(cues, { settings: { ...DEFAULT_DUB_SETTINGS, pitch: 2 } })).toEqual([['a', 'content'], ['b', 'content']]);
  });

  it('only asks for re-alignment when a cue is resized or moved, or the fit mode changes', () => {
    expect(states([{ ...cues[0], duration: 3 }, { ...cues[1], startTime: 9 }])).toEqual([['a', 'timing'], ['b', 'timing']]);
    expect(states(cues, { settings: { ...DEFAULT_DUB_SETTINGS, fitMode: 'trim-soft' } })).toEqual([['a', 'timing'], ['b', 'timing']]);
  });
});

describe('re-alignment', () => {
  it('fits existing audio to a moved and shortened cue', () => {
    const cues = [cue('a', 0, 2)];
    const voice = voiced(cues, [2]);
    const edited = [cue('a', 5, 1.8, { captionWords: undefined })];
    const { patches, aligned } = realign(edited, voice, { ...context, ids: new Set(['a']), mode: 'fit' });
    const after = patched(voice, patches);
    expect(aligned).toBe(1);
    expect(after[0]).toMatchObject({ startTime: 5, speed: 1.111 });
    expect(after[0].duration).toBeCloseTo(1.8, 2);
    expect(outOfSync(edited, after, context).size).toBe(0);
  });

  it('ripples later cues and their voiceover to make room at natural speed', () => {
    const cues = [cue('a', 0, 2), cue('b', 3, 2, { captionWords: [{ word: 'b', start: 3, end: 4 }] })];
    const voice = voiced(cues, [4, 2]);
    const { patches } = realign(cues, voice, { ...context, ids: new Set(['a']), mode: 'ripple' });
    const lines = patched(cues, patches);
    const spoken = patched(voice, patches);
    expect(lines.map((c) => [c.startTime, c.duration])).toEqual([[0, 4], [5, 2]]);
    expect(lines[1].captionWords).toEqual([{ word: 'b', start: 5, end: 6 }]);
    // the second voiceover was pushed late and sped up; it is back on its cue, its audio untouched
    expect(spoken.map((c) => [c.startTime, c.speed])).toEqual([[0, undefined], [5, 1.18]]);
    expect(outOfSync(lines, spoken, context).size).toBe(0);
  });

  it('leaves a line with changed words for regeneration', () => {
    const cues = [cue('a', 0, 2)];
    const voice = voiced(cues, [2]);
    expect(realign([cue('a', 5, 2, { name: 'ថ្មី' })], voice, { ...context, ids: new Set(['a']), mode: 'fit' }).aligned).toBe(0);
  });
});
