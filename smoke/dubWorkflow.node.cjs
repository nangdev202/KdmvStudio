/**
 * What is actually heard in an exported dub. Every sound gets its own pitch, so the exported file can be asked
 * which of them are in it. The stems are made here: how well Demucs splits a real recording is not tested.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync, spawn, spawnSync } = require('node:child_process');
const cleanup = require('../electron/audioCleanup.cjs');
const { exportTimeline, buildExportArgs } = require('../electron/ffmpegExport.cjs');

const HZ = { music: 220, song: 440, effects: 880, speakerA: 1500, speakerB: 2300, voA: 600, voB: 700, door: 3000 };
const RATE = 8000;
const noFfmpeg = Boolean(spawnSync('ffmpeg', ['-version']).error);
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { maxBuffer: 1 << 26 });

/** A wav holding one steady tone per pitch given. */
function tones(file, pitches, seconds) {
  const inputs = pitches.flatMap((hz) => ['-f', 'lavfi', '-i', `sine=f=${hz}:r=48000:d=${seconds}`]);
  ffmpeg(...inputs, '-filter_complex', `amix=inputs=${pitches.length}:normalize=0`, '-ac', '2', file);
  return file;
}

/** How loud one pitch is between two times of a file (Goertzel). */
function loudness(file, hz, from, to) {
  const raw = ffmpeg('-i', file, '-vn', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-');
  const start = Math.round(from * RATE);
  const count = Math.round((to - from) * RATE);
  const turn = 2 * Math.cos((2 * Math.PI * hz) / RATE);
  let a = 0;
  let b = 0;
  for (let i = start; i < start + count; i++) [a, b] = [raw.readFloatLE(i * 4) + turn * a - b, a];
  return (2 * Math.sqrt(Math.max(0, a * a + b * b - turn * a * b))) / count;
}

/** A film whose sound is speech, a song, music and effects at once, with the two stems a separator would make. */
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kdmv-workflow-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const at = (name) => path.join(dir, name);
  const bed = tones(at('no_vocals.wav'), [HZ.music, HZ.song, HZ.effects], 3);
  const vocals = tones(at('vocals.wav'), [HZ.speakerA, HZ.speakerB], 3);
  ffmpeg('-i', bed, '-i', vocals, '-filter_complex', 'amix=inputs=2:normalize=0', at('mix.wav'));
  const film = at('film.mp4');
  ffmpeg('-f', 'lavfi', '-i', 'color=s=320x180:d=3', '-i', at('mix.wav'), '-shortest', film);
  const clip = { startTime: 0, inPoint: 0, duration: 3 };
  return {
    at, film, bed, vocals,
    voA: { ...clip, id: 'vo-a', type: 'audio', trackId: 'vo', src: tones(at('a.wav'), [HZ.voA], 0.8), name: 'VO a', startTime: 0.9, duration: 0.8, audioRole: 'dialogue' },
    voB: { ...clip, id: 'vo-b', type: 'audio', trackId: 'vo', src: tones(at('b.wav'), [HZ.voB], 0.8), name: 'VO b', startTime: 1.9, duration: 0.8, audioRole: 'dialogue' },
    door: { ...clip, id: 'door', type: 'audio', trackId: 'fx', src: tones(at('door.wav'), [HZ.door], 3), name: 'door', audioRole: 'sfx' },
    video: { ...clip, id: 'film', type: 'video', trackId: 'video', src: film, name: 'film' },
  };
}

const ducking = { enabled: true, duckDb: 12, attackMs: 25, releaseMs: 200 };
const options = { resolution: '720p', hardwareAcceleration: false, preset: 'ultrafast' };
const render = (project, output, extra = {}) =>
  exportTimeline({ project: { tracks: [], autoDucking: ducking, ...project }, output, options: { ...options, ...extra } }, undefined, 'ffmpeg').promise;

/** VO, the added effect and the bed are all heard, the speakers are not, and only the bed gives way to the VO. */
function assertDubbed(output) {
  for (const name of ['speakerA', 'speakerB']) assert.ok(loudness(output, HZ[name], 0.2, 2.8) < 0.005, `${name} is still heard`);
  for (const name of ['music', 'song', 'effects']) assert.ok(loudness(output, HZ[name], 0.2, 0.8) > 0.05, `${name} was lost`);
  assert.ok(loudness(output, HZ.voA, 1.0, 1.6) > 0.05, 'first voice is missing');
  assert.ok(loudness(output, HZ.voB, 2.0, 2.6) > 0.05, 'second voice is missing');
  assert.ok(loudness(output, HZ.music, 1.2, 1.6) < 0.6 * loudness(output, HZ.music, 0.2, 0.8), 'the bed was not ducked');
  assert.ok(loudness(output, HZ.door, 1.2, 1.6) > 0.85 * loudness(output, HZ.door, 0.2, 0.8), 'the effect was ducked');
}

test('a muted-dialogue export keeps music, song and effects under the new voices', { skip: noFfmpeg && 'FFmpeg unavailable' }, async (t) => {
  const f = fixture(t);
  const muted = { ...f.video, dialogueMuted: true, dialogueStems: { source: f.film, music: f.bed, vocals: f.vocals } };
  await render({ clips: [muted, f.voA, f.voB, f.door] }, f.at('out.mp4'));
  assertDubbed(f.at('out.mp4'));
});

test('the same holds when the video is silenced and the bed sits on its own music track', { skip: noFfmpeg && 'FFmpeg unavailable' }, async (t) => {
  const f = fixture(t);
  const bed = { ...f.door, id: 'bed', trackId: 'music', src: f.bed, name: 'film (Music & Effects)', audioRole: 'music' };
  await render({ clips: [{ ...f.video, volume: 0 }, bed, f.voA, f.voB, f.door] }, f.at('out.mp4'));
  assertDubbed(f.at('out.mp4'));
});

test('a line marked as a song keeps its original singing, and only that line', { skip: noFfmpeg && 'FFmpeg unavailable' }, async (t) => {
  const f = fixture(t);
  // the separator is stood in for: it leaves the two stems where Demucs would
  const separate = `const fs=require('fs'),path=require('path');const dir=path.join(process.argv[1],'x');fs.mkdirSync(dir,{recursive:true});
    fs.copyFileSync(${JSON.stringify(f.vocals)},path.join(dir,'vocals.wav'));fs.copyFileSync(${JSON.stringify(f.bed)},path.join(dir,'no_vocals.wav'));`;
  const tools = {
    ffmpeg: 'ffmpeg', python: 'demucs-stand-in',
    spawn: (command, args) => (command === 'demucs-stand-in' ? spawn(process.execPath, ['-e', separate, args[args.indexOf('-o') + 1]]) : spawn(command, args)),
  };
  const job = { mode: 'stems', source: f.film, outDir: f.at('stems') };
  const bedOf = (files) => files.find((file) => file.role === 'music').path;
  const bed = bedOf(await cleanup.run({ ...job, keep: [[1, 2]] }, undefined, tools).promise);
  assert.ok(loudness(bed, HZ.speakerA, 1.1, 1.9) > 0.05, 'the singing was removed');
  for (const [from, to] of [[0.1, 0.7], [2.3, 2.9]]) assert.ok(loudness(bed, HZ.speakerA, from, to) < 0.005, 'voices stayed outside the song');
  assert.ok(loudness(bed, HZ.music, 0.1, 2.9) > 0.05, 'the music was lost');
  // the plain stem is left as it was, for the lines that are not songs any more
  const plain = bedOf(await cleanup.run(job, undefined, tools).promise);
  assert.notEqual(plain, bed);
  assert.ok(loudness(plain, HZ.speakerA, 1.1, 1.9) < 0.005);
});

/** Stands in for Demucs for one test. */
function fakeSeparator(t, run) {
  const real = { run: cleanup.run, pythonFor: cleanup.pythonFor };
  t.after(() => Object.assign(cleanup, real));
  Object.assign(cleanup, { pythonFor: async () => 'no-such-python', run: run ?? real.run });
}

test('an instrumental export separates a film that has no stems yet', { skip: noFfmpeg && 'FFmpeg unavailable' }, async (t) => {
  const f = fixture(t);
  fakeSeparator(t, () => ({
    promise: Promise.resolve([{ role: 'music', path: f.bed }, { role: 'vocals', path: f.vocals }]), cancel: () => {},
  }));
  await render({ clips: [f.video, f.voA] }, f.at('out.mp4'), { instrumentalOnly: true });
  for (const name of ['speakerA', 'speakerB', 'voA']) assert.ok(loudness(f.at('out.mp4'), HZ[name], 0.2, 2.8) < 0.005, `${name} is still heard`);
  for (const name of ['music', 'song', 'effects']) assert.ok(loudness(f.at('out.mp4'), HZ[name], 0.2, 2.8) > 0.05, `${name} was lost`);
});

test('without a separator the export fails and writes nothing', { skip: noFfmpeg && 'FFmpeg unavailable' }, async (t) => {
  const f = fixture(t);
  fakeSeparator(t);
  await assert.rejects(render({ clips: [f.video] }, f.at('out.mp4'), { instrumentalOnly: true }), /no-such-python|Demucs/);
  assert.equal(fs.existsSync(f.at('out.mp4')), false);
});

test('Khmer captions are drawn with the bundled Kantumruy Pro', { skip: noFfmpeg && 'FFmpeg unavailable' }, (t) => {
  if (!/\sass\s/.test(execFileSync('ffmpeg', ['-hide_banner', '-filters']).toString())) return t.skip('FFmpeg has no libass');
  const f = fixture(t);
  const fonts = path.join(__dirname, '..', 'public', 'fonts');
  fs.writeFileSync(f.at('captions.ass'), `[Script Info]\nScriptType: v4.00+\nPlayResX: 320\nPlayResY: 180\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour\nStyle: Default,Kantumruy Pro,28,&H00FFFFFF\n\n[Events]\nFormat: Layer, Start, End, Style, Text\nDialogue: 0,0:00:00.00,0:00:03.00,Default,សួស្តីបង\n`);
  const { args } = buildExportArgs({
    project: { clips: [f.video], tracks: [] }, output: f.at('out.mp4'), options, hasAudio: () => true, subtitles: 'captions.ass', fontsDir: fonts,
  });
  const run = spawnSync('ffmpeg', ['-v', 'verbose', ...args], { cwd: f.at('.'), maxBuffer: 1 << 26 });
  const log = run.stderr.toString();
  assert.equal(run.status, 0, log.slice(-800));
  assert.match(log, /fontselect: \(Kantumruy Pro[^\n]*->[^\n]*Kantumruy/i);
  const frame = ffmpeg('-ss', '1', '-i', f.at('out.mp4'), '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-');
  assert.ok(frame.some((v) => v > 160), 'no text on the black picture');
});

/** One line to the worker's server mode, one line back: the way the app talks to it. */
function ask(python, request) {
  return new Promise((resolve, reject) => {
    const child = spawn(python, [path.join(__dirname, '..', 'scripts', 'voice_clone_worker.py'), '--server']);
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', reject);
    child.on('close', () => { try { resolve(JSON.parse(out.trim())); } catch (error) { reject(error); } });
    child.stdin.end(`${JSON.stringify(request)}\n`);
  });
}

test('the local voice worker says what is missing instead of crashing', async (t) => {
  const python = process.env.KDMV_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  if (spawnSync(python, ['--version']).status !== 0) return t.skip('Python unavailable');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kdmv-worker-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clip = path.join(dir, 'CHAR_01.wav');
  fs.writeFileSync(clip, 'x');
  // an empty RVC folder and a language XTTS lacks: neither can run, whatever is installed
  for (const engine of ['rvc', 'xtts']) {
    const reply = await ask(python, { id: engine, engine, characterId: 'CHAR_01', referenceClips: [clip], text: 'សួស្តី', language: 'km', out: path.join(dir, 'out.wav'), rvcModelsDir: dir });
    assert.deepEqual([reply.id, reply.ok, reply.errorCode], [engine, false, 'MODEL_MISSING']);
    assert.ok(reply.error.length > 10);
  }
});
