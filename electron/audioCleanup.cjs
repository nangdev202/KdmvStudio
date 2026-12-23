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
function run({ mode, source, outDir }, onProgress = () => {}, tools = { ffmpeg: ffmpegBinary(), python: pythonBinary(), spawn }) {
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
    if (mode === 'stems' && earlier.every((f) => fs.existsSync(f.path))) return earlier;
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
        await step(tools.ffmpeg, ['-y', '-i', source, '-vn', '-af', 'highpass=f=60,afftdn=nr=12:nf=-30:tn=1', '-ar', '48000', out], ffmpegPercent, 0, 100);
        return [keep(out, 'clean')];
      }
      await step(tools.ffmpeg, ['-y', '-i', source, '-vn', '-ar', '48000', '-ac', '2', input], ffmpegPercent, 0, 10);
      const out = path.join(temp, 'out');
      if (mode === 'dereverb') {
        await step(tools.python, ['-m', 'df.enhance', '--output-dir', out, input], tqdmPercent, 10, 100);
        return [keep(fs.existsSync(out) ? findFile(out, /\.wav$/i) : null, 'dry')];
      }
      await step(tools.python, ['-m', 'demucs', '--two-stems=vocals', '-o', out, input], tqdmPercent, 10, 100);
      const made = (name) => (fs.existsSync(out) ? findFile(out, name) : null);
      return [keep(made(/^vocals\.wav$/i), 'vocals'), keep(made(/^no_vocals\.wav$/i), 'music')];
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  }

  return {
    promise: work(),
    cancel: () => {
      cancelled = true;
      child?.kill('SIGKILL');
    },
  };
}

/** One job at a time, per app. */
function registerAudioCleanup({ app, ipcMain, otherPython }) {
  let current = null;
  /** The voice engine's own Python, which may have the GPU, is used when it has the tool. */
  const pythonFor = async (mode) => {
    const other = otherPython?.();
    return other && mode !== 'denoise' && (await status(other))[mode]?.available ? other : pythonBinary();
  };
  ipcMain.handle('audioClean:status', async () => {
    const [own, other] = await Promise.all([status(), otherPython ? status(otherPython()) : null]);
    for (const mode of ['dereverb', 'stems']) if (other?.[mode]?.available) own[mode] = other[mode];
    return own;
  });
  ipcMain.handle('audioClean:run', async (event, { mode, source }) => {
    if (current) return { ok: false, error: 'Another clean-up is still running.' };
    try {
      if (!path.isAbsolute(source || '') || !fs.existsSync(source)) throw new Error('The source file was not found.');
      current = { cancel: () => {} };
      const tools = { ffmpeg: ffmpegBinary(), python: await pythonFor(mode), spawn };
      current = run({ mode, source, outDir: path.join(app.getPath('userData'), 'audio-cleanup') }, (percent) => {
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

module.exports = { status, run, registerAudioCleanup };
