/** Local, offline sound repair: noise reduction (FFmpeg), de-reverb (DeepFilterNet) and stem separation (Demucs). */
const { spawn, execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { ffmpegBinary, pythonBinary } = require('./tools.cjs');

const MODULES = { dereverb: 'df', stems: 'demucs' };
const INSTALL = { dereverb: 'pip install deepfilternet', stems: 'pip install demucs' };

/** Which of the three can run on this computer. */
function status(python = pythonBinary()) {
  const code = 'import importlib.util as u, json; print(json.dumps({m: bool(u.find_spec(m)) for m in ["df","demucs"]}))';
  return new Promise((resolve) => {
    execFile(python, ['-c', code], { timeout: 15000 }, (error, stdout) => {
      let found = {};
      try { found = error ? {} : JSON.parse(stdout); } catch {}
      const mode = (name) => (found[MODULES[name]] ? { available: true } : { available: false, install: INSTALL[name] });
      resolve({ denoise: { available: true }, dereverb: mode('dereverb'), stems: mode('stems') });
    });
  });
}

function findFile(dir, name) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const inside = findFile(full, name);
      if (inside) return inside;
    } else if (name.test(entry.name)) return full;
  }
  return null;
}

/**
 * Processes the whole of `source` into new WAV files in `outDir`; the source is not touched.
 * Returns { promise: [{ role, path }], cancel }. Nothing is left behind on failure or cancel.
 */
function run({ mode, source, outDir, keep: songs }, onProgress = () => {}, tools = { ffmpeg: ffmpegBinary(), python: pythonBinary(), spawn }) {
  if (!['denoise', 'dereverb', 'stems'].includes(mode)) throw new Error('Unknown audio tool.');
  let child;
  let cancelled = false;
  // Splitting a long video takes minutes, so the same file is always written under the same name and reused.
  let tag = crypto.randomUUID().slice(0, 8);
  if (mode === 'stems' && fs.existsSync(source)) {
    const info = fs.statSync(source);
    tag = crypto.createHash('sha1').update(`${path.resolve(source)}|${info.size}|${info.mtimeMs}`).digest('hex').slice(0, 8);
  }
  const stem = `${path.basename(source, path.extname(source))}-${tag}`;
  const finished = (role) => ({ role, path: path.join(outDir, `${stem}-${role}.wav`) });

  /** Runs one program. `percentOf` turns a line of its log into 0..1, which lands between `from` and `to`. */
  const step = (command, args, percentOf, from, to) => new Promise((resolve, reject) => {
    if (cancelled) return reject(new Error('Cancelled'));
    child = tools.spawn(command, args);
    let log = '';
    child.stderr.on('data', (data) => {
      log = (log + data).slice(-3000);
      const done = percentOf(String(data), log);
      if (done !== null) onProgress(Math.round(from + Math.min(1, done) * (to - from)));
    });
    child.stdout?.resume();
    child.on('error', reject);
    child.on('close', (code) => {
      if (cancelled) reject(new Error('Cancelled'));
      else if (code === 0) resolve();
      else reject(new Error(`${mode} failed: ${log.trim().split('\n').slice(-3).join(' ')}`));
    });
  });

  const ffmpegPercent = (chunk, log) => {
    const total = /Duration: (\d+):(\d+):([\d.]+)/.exec(log);
    const at = [...chunk.matchAll(/time=(\d+):(\d+):([\d.]+)/g)].at(-1);
    const seconds = (m) => Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    return total && at ? seconds(at) / seconds(total) : null;
  };
  const tqdmPercent = (chunk) => {
    const last = [...chunk.matchAll(/(\d{1,3})%/g)].at(-1);
    return last ? Number(last[1]) / 100 : null;
  };

  async function work() {
    const earlier = [finished('vocals'), finished('music')];
    if (mode === 'stems' && earlier.every((f) => fs.statSync(f.path, { throwIfNoEntry: false })?.size > 0)) return earlier;
    fs.mkdirSync(outDir, { recursive: true });
    const temp = fs.mkdtempSync(path.join(outDir, '.work-'));
    try {
      const keep = (from, role) => {
        if (!from || !fs.existsSync(from)) throw new Error(`${mode} finished without producing audio.`);
        const file = path.join(outDir, `${stem}-${role}.wav`);
        fs.renameSync(from, file);
        return { role, path: file };
      };
      const input = path.join(temp, 'input.wav');
      if (mode === 'denoise') {
        const out = path.join(temp, 'clean.wav');
        await step(tools.ffmpeg, ['-y', '-i', source, '-vn', '-af', 'highpass=f=70,afftdn=nr=10:nf=-38:tn=0', '-ar', '48000', out], ffmpegPercent, 0, 100);
        return [keep(out, 'clean')];
      }
      // DeepFilterNet (`df.enhance`) runs at 48 kHz; Demucs (`htdemucs`) runs natively at 44.1 kHz stereo
      const targetRate = mode === 'dereverb' ? '48000' : '44100';
      await step(tools.ffmpeg, ['-y', '-i', source, '-vn', '-ar', targetRate, '-ac', '2', input], ffmpegPercent, 0, 10);
      const out = path.join(temp, 'out');
      if (mode === 'dereverb') {
        await step(tools.python, ['-m', 'df.enhance', '--output-dir', out, input], tqdmPercent, 10, 100);
        return [keep(fs.existsSync(out) ? findFile(out, /\.wav$/i) : null, 'dry')];
      }
      try {
        await step(tools.python, ['-m', 'demucs', '-n', 'htdemucs', '--two-stems=vocals', '-o', out, input], tqdmPercent, 10, 100);
      } catch (error) {
        if (cancelled) throw error;
        throw new Error(`Demucs separation failed. Check Python, pip install demucs and htdemucs weights (first use requires a download). ${error.message}`);
      }
      const made = (name) => (fs.existsSync(out) ? findFile(out, name) : null);
      const vocals = made(/^vocals\.wav$/i);
      const music = made(/^no_vocals\.wav$/i);
      if (![vocals, music].every(file => file && fs.statSync(file).size > 0))
        throw new Error('Demucs did not produce both vocal and instrumental stems.');
      return [keep(vocals, 'vocals'), keep(music, 'music')];
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  }

  /**
   * The music track with the original voices left in during the given [start, end] seconds: songs are sung by
   * voices, so the separator takes them out with the speech. The plain stems stay as they are.
   */
  async function keepSongs(files) {
    const edge = 0.15;
    const ranges = (mode === 'stems' && Array.isArray(songs) ? songs : [])
      .map(([from, to]) => [Number(from), Number(to)])
      .filter(([from, to]) => Number.isFinite(from) && Number.isFinite(to) && to > from)
      .sort((a, b) => a[0] - b[0])
      .reduce((all, [from, to]) => {
        const last = all.at(-1);
        if (last && from <= last[1] + 2 * edge) last[1] = Math.max(last[1], to);
        else all.push([from, to]);
        return all;
      }, []);
    if (!ranges.length) return files;
    const id = crypto.createHash('sha1').update(JSON.stringify(ranges)).digest('hex').slice(0, 8);
    const file = path.join(outDir, `${stem}-music-songs-${id}.wav`);
    if (!(fs.statSync(file, { throwIfNoEntry: false })?.size > 0)) {
      // fades in and out over `edge` seconds, so the voices do not click on
      const gain = ranges.map(([from, to]) => `clip((t-${(from - edge).toFixed(3)})/${edge},0,1)*clip((${(to + edge).toFixed(3)}-t)/${edge},0,1)`).join('+');
      const of = (role) => files.find((f) => f.role === role).path;
      const partial = `${file}.part.wav`;
      try {
        await step(tools.ffmpeg, ['-y', '-i', of('music'), '-i', of('vocals'), '-filter_complex',
          `[1:a]volume='min(1,${gain})':eval=frame[sung];[0:a][sung]amix=inputs=2:duration=first:normalize=0[out]`,
          '-map', '[out]', partial], () => null, 100, 100);
        fs.renameSync(partial, file);
      } finally {
        fs.rmSync(partial, { force: true });
      }
    }
    return files.map((f) => (f.role === 'music' ? { ...f, path: file } : f));
  }

  return {
    promise: work().then(keepSongs),
    cancel: () => {
      cancelled = true;
      child?.kill('SIGKILL');
    },
  };
}

/** One job at a time, per app. */
// Timeline and queued exports must discover the same optional voice environment.
let voicePython;
async function pythonFor(mode) {
  const other = voicePython?.();
  return other && mode !== 'denoise' && (await status(other))[mode]?.available ? other : pythonBinary();
}

function registerAudioCleanup({ app, ipcMain, otherPython }) {
  voicePython = otherPython;
  let current = null;
  ipcMain.handle('audioClean:status', async () => {
    const [own, other] = await Promise.all([status(), otherPython ? status(otherPython()) : null]);
    for (const mode of ['dereverb', 'stems']) if (other?.[mode]?.available) own[mode] = other[mode];
    return own;
  });
  ipcMain.handle('audioClean:run', async (event, { mode, source, keep }) => {
    if (current) return { ok: false, error: 'Another clean-up is still running.' };
    try {
      if (!path.isAbsolute(source || '') || !fs.existsSync(source)) throw new Error('The source file was not found.');
      current = { cancel: () => {} };
      const tools = { ffmpeg: ffmpegBinary(), python: await pythonFor(mode), spawn };
      current = run({ mode, source, keep, outDir: path.join(app.getPath('userData'), 'audio-cleanup') }, (percent) => {
        if (!event.sender.isDestroyed()) event.sender.send('audioClean:progress', { percent });
      }, tools);
      return { ok: true, files: await current.promise };
    } catch (error) {
      return { ok: false, canceled: error.message === 'Cancelled', error: error.message };
    } finally {
      current = null;
    }
  });
  ipcMain.handle('audioClean:cancel', () => current?.cancel());
  app.on('before-quit', () => current?.cancel());
}

module.exports = { status, run, pythonFor, registerAudioCleanup };
