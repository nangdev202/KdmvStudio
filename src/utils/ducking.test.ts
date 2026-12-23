import { describe, expect, it } from 'vitest';
import { buildExportArgs } from '../../electron/ffmpegExport.cjs';

const clip = (id: string, audioRole?: string): any => ({ id, type: 'audio', trackId: 'audio-1', src: `/m/${id}.wav`, name: id, startTime: 0, duration: 4, inPoint: 0, audioRole });
const graph = (clips: any[], autoDucking?: object) => {
  const { args } = buildExportArgs({ project: { clips, tracks: [], autoDucking }, output: 'o.mp4', hasAudio: () => true });
  return args[args.indexOf('-filter_complex') + 1];
};

describe('ducking export', () => {
  const on = { enabled: true, duckDb: 12, attackMs: 25, releaseMs: 350 };
  it('lowers music under dialogue', () => {
    expect(graph([clip('m', 'music'), clip('v', 'dialogue')], on)).toContain('[musicbus][voicekey]sidechaincompress=threshold=0.02:ratio=4:attack=25:release=350');
  });
  it('mixes plainly when off or when there is nothing to duck', () => {
    expect(graph([clip('m', 'music'), clip('v', 'dialogue')], { ...on, enabled: false })).not.toContain('sidechaincompress');
    expect(graph([clip('m', 'music'), clip('s', 'sfx')], on)).not.toContain('sidechaincompress');
  });
});
