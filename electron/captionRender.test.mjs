// Burns mixed-script captions with the real FFmpeg and checks nothing is cut off. Skipped without libass.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { afterAll, describe, expect, it } from 'vitest';
import { buildAssSubtitles } from '../src/utils/assSubtitles';

const require = createRequire(import.meta.url);
const { ffmpegBinary } = require('./tools.cjs');
const { withAvailableFonts } = require('./ffmpegExport.cjs');

const ffmpeg = ffmpegBinary();
const canDraw = /\sass\s/.test(spawnSync(ffmpeg, ['-hide_banner', '-filters'], { encoding: 'utf8' }).stdout || '');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kdmv-render-'));
const fonts = path.join(__dirname, '..', 'public', 'fonts');
fs.cpSync(fonts, path.join(work, 'fonts'), { recursive: true });
afterAll(() => fs.rmSync(work, { recursive: true, force: true }));

const W = 640;
const H = 360;
/** The box around the drawn pixels of one caption on black. */
function inkBox(name) {
  const clip = { id: 'a', type: 'text', trackId: 't', src: '', name, startTime: 0, duration: 1, inPoint: 0, outPoint: 1, transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, textStyle: { fontFamily: 'Kantumruy Pro', fontSize: 28 } };
  fs.writeFileSync(path.join(work, 'c.ass'), withAvailableFonts(buildAssSubtitles({ tracks: [], clips: [clip], resolution: { width: W, height: H } }), [fonts]));
  const run = spawnSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', `color=black:s=${W}x${H}:d=0.1`, '-vf', 'ass=c.ass:fontsdir=fonts', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { cwd: work, maxBuffer: W * H * 4 });
  expect(run.status, String(run.stderr)).toBe(0);
  const box = { left: W, right: -1, top: H, bottom: -1 };
  for (let i = 0; i < W * H; i++) {
    if (run.stdout[i] < 60) continue;
    const x = i % W;
    const y = (i / W) | 0;
    box.left = Math.min(box.left, x);
    box.right = Math.max(box.right, x);
    box.top = Math.min(box.top, y);
    box.bottom = Math.max(box.bottom, y);
  }
  return box;
}

describe.skipIf(!canDraw)('burned-in captions', () => {
  it.each([
    ['Khmer with subscripts and vowels above and below', 'ស្ត្រីខ្មែរកំពុងសិក្សាភាសាខ្មែរ'],
    ['long Khmer with no spaces', 'ស្ត្រីខ្មែរកំពុងសិក្សាភាសាខ្មែរនៅសាលារៀន'.repeat(3)],
    ['mixed Khmer and English', 'យើងប្រើ KdmvStudio សម្រាប់ video editing ជាភាសាខ្មែរ'],
    ['mixed with right-to-left text', 'ខ្មែរ English مرحبا שלום 2026'],
  ])('%s stays inside the frame', (_label, text) => {
    const box = inkBox(text);
    expect(box.right).toBeGreaterThan(box.left);
    expect(box.left).toBeGreaterThan(2);
    expect(box.right).toBeLessThan(W - 3);
    expect(box.top).toBeGreaterThan(2);
    expect(box.bottom).toBeLessThan(H - 3);
  });
});
