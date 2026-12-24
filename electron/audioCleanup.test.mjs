import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { afterAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { run } = require('./audioCleanup.cjs');
const { duckingRole } = require('./ffmpegExport.cjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kdmv-clean-'));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

/** Stands in for FFmpeg and Demucs: writes the files they would, or waits to be killed. */
const fake = ({ hang = false } = {}) => ({
  ffmpeg: 'ffmpeg',
  python: 'python',
  spawn: (command, args) => {
    const child = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), kill: () => setTimeout(() => child.emit('close', null), 0) });
    if (!hang) {
      setTimeout(() => {
        if (command === 'ffmpeg') fs.writeFileSync(args.at(-1), 'wav');
        else {
          const out = path.join(args[args.indexOf('-o') + 1], 'htdemucs', 'input');
          fs.mkdirSync(out, { recursive: true });
          for (const name of ['vocals.wav', 'no_vocals.wav']) fs.writeFileSync(path.join(out, name), name);
          child.stderr.emit('data', ' 50%|#####     |');
        }
        child.emit('close', 0);
      }, 0);
    }
    return child;
  },
});

describe('audio clean-up', () => {
  it('returns both stems at Demucs native 44.1kHz stereo and reports progress', async () => {
    const outDir = path.join(root, 'a');
    const seen = [];
    const spawnedArgs = [];
    const baseFake = fake();
    const trackingTools = {
      ...baseFake,
      spawn: (cmd, args) => {
        spawnedArgs.push([cmd, args]);
        return baseFake.spawn(cmd, args);
      },
    };
    const files = await run({ mode: 'stems', source: '/x/song.mp4', outDir }, (p) => seen.push(p), trackingTools).promise;
    expect(files.map((f) => f.role)).toEqual(['vocals', 'music']);
    expect(files.every((f) => fs.existsSync(f.path))).toBe(true);
    expect(seen).toContain(55);
    expect(fs.readdirSync(outDir)).toHaveLength(2);
    const ffmpegArgs = spawnedArgs.find(([cmd]) => cmd === 'ffmpeg')[1];
    expect(ffmpegArgs[ffmpegArgs.indexOf('-ar') + 1]).toBe('44100');
    expect(ffmpegArgs[ffmpegArgs.indexOf('-ac') + 1]).toBe('2');
  });

  it('leaves nothing behind when cancelled', async () => {
    const outDir = path.join(root, 'b');
    const job = run({ mode: 'denoise', source: '/x/a.wav', outDir }, () => {}, fake({ hang: true }));
    job.cancel();
    await expect(job.promise).rejects.toThrow('Cancelled');
    expect(fs.readdirSync(outDir)).toEqual([]);
  });
});

describe('bus routing matches the timeline badges', () => {
  it('routes by the chosen role first, then by name, as the badge does', async () => {
    const { classifyAudioRole } = await import('../src/utils/audioRoleBadge');
    const bus = { dialogue: 'voice', music: 'music', sfx: 'other' };
    for (const [track, type] of [['Audio 1', 'audio'], ['BGM', 'audio'], ['Video 1', 'video'], ['Voice', 'audio']]) {
      for (const name of ['take', 'music bed', 'sfx hit', 'vocal']) {
        for (const audioRole of [undefined, 'music', 'sfx', 'dialogue']) {
          const clip = { type, name, audioRole };
          const badge = classifyAudioRole({ name: track, type }, clip);
          expect([track, name, audioRole, duckingRole(clip, { name: track, type })]).toEqual([track, name, audioRole, bus[badge]]);
        }
      }
    }
  });
});

it('reports missing Demucs weights without replacing the source', async () => {
  const source = path.join(root, 'original.wav');
  fs.writeFileSync(source, 'original');
  const tools = fake();
  const spawn = tools.spawn;
  tools.spawn = (cmd, args) => {
    if (cmd === 'ffmpeg') return spawn(cmd, args);
    const child = Object.assign(new EventEmitter(), { stderr: new EventEmitter() });
    setTimeout(() => {
      child.stderr.emit('data', 'download failed');
      child.emit('close', 1);
    }, 0);
    return child;
  };
  const outDir = path.join(root, 'failed');
  await expect(run({ mode: 'stems', source, outDir }, undefined, tools).promise)
    .rejects.toThrow(/htdemucs weights.*download failed/);
  expect(fs.readFileSync(source, 'utf8')).toBe('original');
  expect(fs.readdirSync(outDir)).toEqual([]);
});
