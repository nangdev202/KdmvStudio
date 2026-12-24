const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync, spawnSync } = require('node:child_process');
const { exportTimeline } = require('../electron/ffmpegExport.cjs');

test('FFmpeg renders video with the selected bed and no source audio', async t => {
  if (spawnSync('ffmpeg', ['-version']).error) return t.skip('FFmpeg unavailable');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kdmv-stems-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const src = path.join(dir, 'picture.mp4');
  const music = path.join(dir, 'bed.wav');
  const output = path.join(dir, 'out.mp4');
  const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', ...args]);
  ffmpeg('-f', 'lavfi', '-i', 'color=s=64x64:d=0.5', '-an', src);
  ffmpeg('-f', 'lavfi', '-i', 'anullsrc=d=0.5', music);
  const clip = { id: 'video', type: 'video', src, startTime: 0, inPoint: 0, duration: 0.5,
    dialogueStems: { source: src, music }, dialogueMuted: true };
  await exportTimeline({ project: { clips: [clip], tracks: [] }, output,
    options: { resolution: '720p', hardwareAcceleration: false } }, undefined, 'ffmpeg').promise;
  ffmpeg('-i', output, '-map', '0:a:0', '-map', '0:v:0', '-f', 'null', '-');
});
