/** A support report: machine, tools and recent logs, with keys and personal folder names removed. */
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { redact, redactObject, recentLogs } = require('./redact.cjs');
const tools = require('./tools.cjs');

const run = (command, args) =>
  new Promise((resolve) => {
    execFile(command, args, { timeout: 15000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) =>
      resolve(error ? { ok: false, output: String(stderr || error.message).slice(0, 500) } : { ok: true, output: String(stdout || stderr) }));
  });

/** What the export can use, from FFmpeg's own lists. */
function codecSupport(encoders, filters) {
  const has = (list, name) => new RegExp(`\\s${name}\\s`).test(list);
  return {
    encoders: Object.fromEntries(['libx264', 'h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_videotoolbox', 'prores_ks', 'libvpx-vp9', 'libopus', 'aac'].map((n) => [n, has(encoders, n)])),
    filters: Object.fromEntries(['ass', 'lut3d', 'loudnorm', 'sidechaincompress', 'afftdn'].map((n) => [n, has(filters, n)])),
  };
}

/** Replaces the home folder and user name, and anything that looks like a key, anywhere in the report. */
function scrub(report, home = os.homedir()) {
  const names = [home, home.replace(/\\/g, '/'), home.replace(/\\/g, '\\\\')];
  let text = JSON.stringify(redactObject(report), null, 2);
  for (const name of names.filter((n) => n.length > 3)) text = text.split(name).join('~');
  return redact(text);
}

async function collect({ appVersion, ttsHealth, gpuInfo, deviceProfile, logs = recentLogs(), ffmpeg = tools.ffmpegBinary(), python = tools.pythonBinary() }) {
  const safely = async (task) => {
    try {
      return await task();
    } catch (error) {
      return { error: error.message };
    }
  };
  const [version, encoders, filters, py] = await Promise.all([
    run(ffmpeg, ['-version']),
    run(ffmpeg, ['-hide_banner', '-encoders']),
    run(ffmpeg, ['-hide_banner', '-filters']),
    run(python, ['-c', 'import sys, importlib.util as u; print(sys.version); print({m: bool(u.find_spec(m)) for m in ["voxcpm","torch","edge_tts","faster_whisper","demucs","df"]})']),
  ]);
  return {
    createdAt: new Date().toISOString(),
    app: { name: 'kdmv-studio', version: appVersion },
    os: { platform: process.platform, release: os.release(), arch: process.arch, cpus: os.cpus().length, cpu: os.cpus()[0]?.model, memoryGb: Math.round(os.totalmem() / 1024 ** 3) },
    device: await safely(() => deviceProfile()),
    gpu: await safely(() => gpuInfo()),
    ffmpeg: { found: version.ok, version: version.output.split(/\r?\n/)[0], ...codecSupport(encoders.output, filters.output) },
    python: { found: py.ok, detail: py.output.trim() },
    voxcpm2: await safely(() => ttsHealth()),
    logs,
  };
}

function registerDiagnostics({ app, ipcMain, dialog, BrowserWindow, ttsHealth, deviceProfile }) {
  ipcMain.handle('diagnostics:export', async (event) => {
    const picked = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
      title: 'Export Diagnostics Bundle',
      defaultPath: path.join(app.getPath('documents'), `kdmv-studio-diagnostics-bundle-${new Date().toISOString().slice(0, 10)}.json`),
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (picked.canceled) return { ok: false };
    try {
      const report = await collect({ appVersion: app.getVersion(), ttsHealth, deviceProfile, gpuInfo: () => app.getGPUInfo('basic') });
      fs.writeFileSync(picked.filePath, scrub(report), 'utf8');
      return { ok: true, filePath: picked.filePath };
    } catch (error) {
      return { ok: false, error: redact(error.message) };
    }
  });
}

module.exports = { collect, scrub, codecSupport, registerDiagnostics };
