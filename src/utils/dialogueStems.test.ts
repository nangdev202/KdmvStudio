import { describe, expect, it } from 'vitest';
import { buildExportArgs, buildLoudnessArgs } from '../../electron/ffmpegExport.cjs';
import { useTimelineStore } from '../store/useTimelineStore';
import { previewMusicGain } from './audioDucking';

const stems = { source: '/movie.mp4', music: '/bed.wav', vocals: '/vocals.wav' };
const movie = { id: 'source', type: 'video', trackId: 'video', src: stems.source, name: 'movie',
  startTime: 0, duration: 4, inPoint: 2, dialogueStems: stems, dialogueMuted: true };
const audio = (audioRole: string) => ({ id: audioRole, audioRole, name: audioRole, src: '/' + audioRole + '.wav',
  trackId: 'audio', type: 'audio', startTime: 0, duration: 4, inPoint: 0 });
const autoDucking = { enabled: true, duckDb: 12, attackMs: 25, releaseMs: 350 };
const project = { tracks: [], clips: [movie, audio('dialogue'), audio('music'), audio('sfx')], autoDucking };
const input = { project, output: 'out.mp4', hasAudio: () => true };

describe('dialogue stems', () => {
  it('keeps the picture, trims the bed and ducks under VO', () => {
    const { args } = buildExportArgs(input);
    const graph = args[args.indexOf('-filter_complex') + 1];
    expect(graph).toContain('[0:v]');
    expect(graph).not.toContain('[0:a]');
    expect(graph).toContain('[1:a]atrim=start=2');
    expect(graph).toContain('sidechaincompress');
    expect(args).toContain(stems.music);
  });

  it('excludes VO from both clean passes even with dialogue restored', () => {
    const clean = { ...input, project: { ...project, clips: [{ ...movie, dialogueMuted: false }, ...project.clips.slice(1)] },
      options: { instrumentalOnly: true } };
    for (const args of [buildExportArgs(clean).args, buildLoudnessArgs({ ...clean, target: { i: -16, tp: -1, lra: 11 } })]) {
      expect(args).toEqual(expect.arrayContaining([stems.music, '/music.wav', '/sfx.wav']));
      expect(args).not.toContain('/dialogue.wav');
      expect(args?.join(' ')).not.toContain('sidechaincompress');
    }
  });

  it('never falls back to speech on a missing stem', () => {
    expect(() => buildExportArgs({ ...input, hasAudio: (path: string) => path !== stems.music })).toThrow(/Missing instrumental/);
  });

  it('restores clip state and preview ducking with undo and redo', () => {
    const store = useTimelineStore;
    const before = store.getState();
    try {
      store.setState({ clips: [movie as any], tracks: [{ id: 'video', name: 'Video', type: 'video' }] });
      const gain = () => previewMusicGain(store.getState().clips, store.getState().tracks, 1, autoDucking);
      expect(gain()).toBe(1);
      store.getState().updateProperties(movie.id, { dialogueMuted: false });
      expect(gain()).toBeLessThan(1);
      store.getState().undo();
      expect(gain()).toBe(1);
      store.getState().redo();
      expect(store.getState().clips[0]).toEqual({ ...movie, dialogueMuted: false });
    } finally {
      store.setState(before);
    }
  });
});
