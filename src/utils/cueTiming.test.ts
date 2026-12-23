import { describe, expect, it } from 'vitest';
import { clampNaturalSpeed, cueSignature, planSubtitleAudioTrack, staleCueIds, type DurationFitMode } from './subtitleAudio';
import { unmarkedMusicIds } from './audioDucking';
import type { TimelineClipState } from '../types/editor';
import type { TimelineTrack } from '../store/useTimelineStore';

const cue = (id: string, startTime: number, duration: number): TimelineClipState => ({
  id, trackId: 't', type: 'text', src: '', name: id, startTime, duration, inPoint: 0, outPoint: duration,
  transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, color: '#000',
});
const spoken = (clipId: string, durationSec: number) => ({ clipId, ok: true, filePath: `/${clipId}.wav`, durationSec });
const plan = (subs: TimelineClipState[], seconds: number[], fitMode: DurationFitMode, extra = {}) =>
  planSubtitleAudioTrack(subs, subs.map((s, i) => spoken(s.id, seconds[i])), { trackId: 'vo', syncMode: 'match-timestamps', fitMode, ...extra });

describe('duration clamping', () => {
  it('keeps every speed limit inside 0.85x to 1.18x', () => {
    expect([0.5, 0.85, 1, 1.18, 2, NaN].map(clampNaturalSpeed)).toEqual([0.85, 0.85, 1, 1.18, 1.18, 1]);
  });

  it('cannot be pushed outside the range by the caller', () => {
    const speed = (seconds: number) => plan([cue('a', 0, 2)], [seconds], 'tempo-stretch', { minSpeed: 0.1, maxSpeed: 4 }).audioClips[0].speed;
    expect(speed(9)).toBe(1.18);
    expect(speed(0.5)).toBe(0.85);
  });

  it('reports what still does not fit at the fastest speed', () => {
    expect(plan([cue('a', 0, 2)], [3], 'tempo-stretch').fits.get('a')).toMatchObject({ speed: 1.18, overflowSec: 0.542 });
  });
});

describe('cue timeline alignment', () => {
  const subs = [cue('a', 1, 2), cue('b', 6, 2)];

  it('starts each line on its cue and fits it to the cue window, not the silence after', () => {
    const { audioClips } = plan(subs, [3, 1], 'trim-soft');
    expect(audioClips.map((c) => [c.startTime, c.duration])).toEqual([[1, 2], [6, 1]]);
  });

  it('pads with silence by leaving a short line at its natural speed', () => {
    const { audioClips, fits } = plan(subs, [1, 1], 'pad-silence');
    expect(audioClips[0]).toMatchObject({ startTime: 1, duration: 1, speed: undefined });
    expect(fits.get('a')?.overflowSec).toBe(0);
  });

  it('ends the window where an overlapping next cue starts', () => {
    expect(plan([cue('a', 0, 3), cue('b', 2, 2)], [3, 1], 'trim-soft').audioClips[0].duration).toBe(2);
  });

  it('pushes a line back rather than speaking over the one before', () => {
    expect(plan([cue('a', 0, 2), cue('b', 2, 2)], [3, 1], 'pad-silence').audioClips[1].startTime).toBe(3);
  });
});

describe('stale cues', () => {
  const item = { text: 'hello', voiceId: 'v', language: 'km' as const, speed: 1, pitchSemitones: 0 };
  const subs = [cue('a', 0, 2), cue('b', 4, 2)];
  const signatures = new Map(subs.map((s) => [s.id, cueSignature(item)]));
  const voiced = plan(subs, [1, 1], 'pad-silence', { signatures }).audioClips;

  it('is empty straight after generating', () => {
    expect(staleCueIds(subs, voiced, (id) => signatures.get(id))).toEqual([]);
  });

  it('finds edited text and moved cues, but not unvoiced lines', () => {
    const edited = cueSignature({ ...item, text: 'goodbye' });
    const moved = [subs[0], cue('b', 9, 2), cue('c', 12, 1)];
    expect(staleCueIds(moved, voiced, (id) => (id === 'a' ? edited : signatures.get(id)))).toEqual(['a', 'b']);
  });

  it('ignores the voice sample that was taken automatically', () => {
    const preset = { provider: 'voxcpm2_local' as const, mode: 'preset' as const };
    expect(cueSignature({ ...item, voiceProfile: { ...preset, referenceAudioPath: '/first.wav' } })).toBe(cueSignature({ ...item, voiceProfile: preset }));
  });
});

describe('sidechain ducking targets', () => {
  it('picks up unmarked audio on a BGM track only', () => {
    const tracks = [{ id: 'bgm', type: 'audio', name: 'BGM Stem' }, { id: 'fx', type: 'audio', name: 'Foley' }] as TimelineTrack[];
    const audio = (id: string, trackId: string, audioRole?: 'sfx') => ({ ...cue(id, 0, 1), type: 'audio' as const, trackId, audioRole });
    expect(unmarkedMusicIds(tracks, [audio('song', 'bgm'), audio('hit', 'bgm', 'sfx'), audio('step', 'fx')])).toEqual(['song']);
  });
});
