// Fixture frames through the real FFmpeg, compared pixel by pixel with the math the preview uses.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { despill, keyAlpha, maskAlpha, maskExpression } from './compositing';
import { evaluateKeyframes } from '../src/types/timeline';

const require = createRequire(import.meta.url);
const { ffmpegBinary } = require('./tools.cjs');
const { buildExportArgs } = require('./ffmpegExport.cjs');
const ffmpeg = ffmpegBinary();
const available = spawnSync(ffmpeg, ['-version']).status === 0;
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kdmv-comp-'));
afterAll(() => fs.rmSync(work, { recursive: true, force: true }));

const W = 96;
const H = 54;
const run = (args, input) => {
  const result = spawnSync(ffmpeg, ['-v', 'error', ...args], { cwd: work, input, maxBuffer: 1 << 24 });
  expect(result.status, String(result.stderr)).toBe(0);
  return result.stdout;
};
const raw = ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`];
/** Flat blocks of colour, so the 3x3 neighbourhood of a block's middle is one colour. */
const COLOURS = [[0, 255, 0], [40, 200, 60], [120, 180, 110], [200, 40, 40], [30, 60, 220], [128, 128, 128], [90, 160, 70], [255, 255, 255]];
const frame = Buffer.alloc(W * H * 4);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) frame.set([...COLOURS[Math.floor(x / 12)], 255], (y * W + x) * 4);

const clip = (patch) => ({ id: 'a', trackId: 't', type: 'video', src: 'in.png', name: 'a', startTime: 0, duration: 1, inPoint: 0, outPoint: 1, transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, ...patch });
/** The first frame of the real export graph for one clip, as transparent RGBA. */
function exported(patch) {
  run([...raw, '-i', 'pipe:0', '-frames:v', '1', '-y', 'in.png'], frame);
  const { args } = buildExportArgs({ project: { tracks: [], clips: [clip(patch)] }, output: 'out.mov', hasAudio: () => false, options: { alpha: 'prores', resolution: '720p' } });
  // only the clip's own chain is under test: take it from the graph and run it on the fixture at its own size
  const graph = args[args.indexOf('-filter_complex') + 1];
  const chain = graph.slice(graph.indexOf('[0:v]') + 5, graph.indexOf('[layer0]'))
    .replace(/trim=start=[^,]+,setpts=PTS-STARTPTS,setpts=PTS\/1,/, '')
    .replace(/scale=\d+:\d+:force_original_aspect_ratio=decrease/, 'null')
    .replace(/,setpts=PTS\+0\/TB$/, '');
  return run(['-i', 'in.png', '-filter_complex', `[0:v]${chain},format=rgba[o]`, '-map', '[o]', '-frames:v', '1', ...raw, 'pipe:1']);
}
const at = (buffer, x, y) => [...buffer.subarray((y * W + x) * 4, (y * W + x) * 4 + 4)];

describe.skipIf(!available)('export matches the preview math', () => {
  it.each([
    ['circle', {}],
    ['rectangle', { rotation: 30, feather: 120 }],
    ['linear', { y: 100, rotation: -20, feather: 200 }],
    ['mirror', { scale: 0.8, invert: true }],
    ['heart', { x: -120, scale: 1.3, feather: 60 }],
  ])('%s mask', (shape, extra) => {
    const mask = { shape, ...extra };
    const out = run(['-f', 'lavfi', '-i', `color=black:s=${W}x${H}:d=0.1,format=gray`, '-vf', `geq=lum='${maskExpression(mask)}'`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1']);
    let worst = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) worst = Math.max(worst, Math.abs(out[y * W + x] - 255 * maskAlpha(mask, x, y, W, H)));
    expect(worst).toBeLessThanOrEqual(1.5);
  });

  it('keys and removes spill like the preview', () => {
    const chromaKey = { enabled: true, color: '#00FF00', similarity: 0.15, smoothness: 0.2, spillSuppression: 1 };
    const out = exported({ chromaKey });
    COLOURS.forEach((colour, i) => {
      const [r, g, b, a] = at(out, i * 12 + 6, 27);
      expect(Math.abs(a - 255 * keyAlpha(chromaKey, Array(9).fill(colour))), `alpha of ${colour}`).toBeLessThanOrEqual(6);
      if (a > 200) despill(chromaKey, colour).forEach((want, c) => expect(Math.abs([r, g, b][c] - want), `colour of ${colour}`).toBeLessThanOrEqual(6));
    });
  });

  it('keeps the key and mask transparent when the colours are adjusted', () => {
    const out = exported({ chromaKey: { enabled: true, color: '#00FF00', similarity: 0.15, smoothness: 0 }, mask: { shape: 'rectangle' }, adjustments: { exposure: 10, contrast: 5 } });
    expect(at(out, 18, 27)[3]).toBeGreaterThan(200);
    expect(at(out, 6, 27)[3]).toBeLessThan(10); // green screen
    expect(at(out, 42, 1)[3]).toBeLessThan(10); // above the mask
  });
});

/** Reads an FFmpeg expression the way FFmpeg would. */
const evaluate = (expression, t) => new Function('t', 'lt', 'iff', `return ${expression.replace(/\bif\(/g, 'iff(')}`)(t, (a, b) => Number(a < b), (c, a, b) => (c ? a : b));

describe('keyframes', () => {
  it('interpolates the same in the export expression and the preview', () => {
    const keyframes = [[0.5, 10], [1, 110], [3, -90]].map(([time, value], i) => ({ id: `${i}`, property: 'x', time, value }));
    const { args } = buildExportArgs({ project: { tracks: [], clips: [clip({ duration: 4, transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, keyframes } })] }, output: 'o.mp4', hasAudio: () => false });
    const expression = /overlay=x='\(W-w\)\/2\+\((.*?)\)':y=/.exec(args[args.indexOf('-filter_complex') + 1])[1].replaceAll('(t-0)', 't');
    for (const t of [0, 0.5, 0.75, 1, 2.2, 3, 3.9]) expect(evaluate(expression, t)).toBeCloseTo(evaluateKeyframes(keyframes, t, 0), 3);
  });
});
