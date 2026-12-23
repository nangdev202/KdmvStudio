// Electron main-process controller for the integrated AI Khmer Translator Studio.
const { dialog, shell } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const tools = require('./tools.cjs');
const { getDeviceProfile } = require('./deviceProfile.cjs');
const { redact } = require('./redact.cjs');

const ROOT = path.join(__dirname, '..');
const activeJobs = new Map();

function configPath(userDataDir) {
  return path.join(userDataDir, 'translator-studio-config.json');
}

function loadConfig(userDataDir) {
  try {
    const raw = fs.readFileSync(configPath(userDataDir), 'utf8');
    // API keys live in encrypted storage and never reach the interface
    const { geminiApiKey, ...config } = JSON.parse(raw);
    return config;
  } catch {
    return {};
  }
}

function saveConfig(userDataDir, patch) {
  let prev = {};
  try {
    prev = JSON.parse(fs.readFileSync(configPath(userDataDir), 'utf8'));
  } catch {}
  // a key still in the file is left for the encrypted-storage migration to move
  const { geminiApiKey: _ignoredKey, ...changes } = patch ?? {};
  const next = { ...prev, ...changes };
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.writeFileSync(configPath(userDataDir), JSON.stringify(next, null, 2), 'utf8');
  const { geminiApiKey: _keptKey, ...visible } = next;
  return visible;
}

async function pickVideo(win) {
  const result = await dialog.showOpenDialog(win, {
    title: 'Import Video for Translation & Dubbing',
    properties: ['openFile'],
    filters: [
      { name: 'Video Files', extensions: ['mp4', 'mkv', 'mov', 'webm', 'avi', 'm4v'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  });
  return result.canceled || !result.filePaths.length ? null : result.filePaths[0];
}

async function pickAudioFile(win) {
  const result = await dialog.showOpenDialog(win, {
    title: 'Select Reference Voice Audio (for VoxCPM2 Voice Cloning)',
    properties: ['openFile'],
    filters: [
      { name: 'Audio Files', extensions: ['wav', 'mp3', 'm4a', 'flac', 'ogg'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  });
  return result.canceled || !result.filePaths.length ? null : result.filePaths[0];
}

async function pickExportPath(win, defaultName = 'dubbed_khmer.mp4') {
  const result = await dialog.showSaveDialog(win, {
    title: 'Export Dubbed Khmer MP4',
    defaultPath: defaultName,
    filters: [{ name: 'MP4 Video', extensions: ['mp4'] }],
  });
  return result.canceled ? null : result.filePath;
}

async function importSrt(win) {
  const result = await dialog.showOpenDialog(win, {
    title: 'Import SRT Subtitles',
    properties: ['openFile'],
    filters: [{ name: 'SubRip Subtitle', extensions: ['srt'] }],
  });
  if (result.canceled || !result.filePaths.length) return null;
  const filePath = result.filePaths[0];
  const content = fs.readFileSync(filePath, 'utf8');
  return { filePath, fileName: path.basename(filePath), content };
}

async function exportSrt(win, content, defaultName = 'subtitles_khmer.srt') {
  const result = await dialog.showSaveDialog(win, {
    title: 'Export SRT Subtitles',
    defaultPath: defaultName,
    filters: [{ name: 'SubRip Subtitle', extensions: ['srt'] }],
  });
  if (result.canceled || !result.filePath) return { ok: false };
  fs.writeFileSync(result.filePath, content, 'utf8');
  return { ok: true, filePath: result.filePath };
}

async function openPromptFile() {
  const promptPath = path.join(ROOT, 'prompts', 'translate.txt');
  if (!fs.existsSync(promptPath)) {
    throw new Error(`Prompt file not found at ${promptPath}`);
  }
  await shell.openPath(promptPath);
  return { ok: true, filePath: promptPath };
}

function cancelJob(senderId) {
  const job = activeJobs.get(senderId);
  if (job && !job.killed) {
    job.canceled = true;
    try {
      job.proc.kill('SIGTERM');
    } catch {}
    activeJobs.delete(senderId);
    return { ok: true, canceled: true };
  }
  return { ok: true, canceled: false };
}

function cancelAllJobs() {
  for (const [id] of activeJobs) cancelJob(id);
}

function runAction(sender, userDataDir, action, payload = {}, ai) {
  const senderId = sender.id;
  // Allow fast probe/tts_preview alongside or sequentially, cancel overlapping long jobs cleanly
  const isLongJob = ['transcribe', 'translate', 'dub_all', 'export', 'mix_audio', 'detect_voices'].includes(action);
  if (isLongJob && activeJobs.has(senderId)) {
    return Promise.reject(new Error('Another translator task is already running. Cancel it first.'));
  }

  return new Promise((resolve, reject) => {
    const tmpDir = path.join(os.tmpdir(), 'kdmv-translator-ipc');
    fs.mkdirSync(tmpDir, { recursive: true });
    const payloadFile = path.join(tmpDir, `req_${action}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.json`);

    const device = getDeviceProfile();
    // the key goes to the worker in its environment, not in the request file on disk
    const { apiKey: _ignored, ...request } = payload;
    const gemini = action === 'translate' ? ai?.getSettings().providers.gemini : undefined;
    const geminiKey = action === 'translate' ? ai?.getKey('gemini') : '';
    const enrichedPayload = {
      ...request,
      ...(gemini ? { timeoutSec: gemini.timeoutSec, maxRetries: gemini.retries } : {}),
      ffmpegBinary: tools.ffmpegBinary(),
      workDir: path.join(userDataDir, 'translator-work'),
      fontsDir: path.join(ROOT, 'public', 'fonts'),
      promptPath: path.join(ROOT, 'prompts', 'translate.txt'),
      deviceProfile: device.recommended,
    };
    fs.writeFileSync(payloadFile, JSON.stringify(enrichedPayload), 'utf8');

    const customPy =
      payload.provider === 'voxcpm2' && typeof payload.voxcpmPythonPath === 'string' && payload.voxcpmPythonPath.trim()
        ? payload.voxcpmPythonPath.trim()
        : '';
    const python = customPy && fs.existsSync(customPy) ? customPy : tools.pythonBinary();
    const script = tools.script('translator_worker.py');
    const proc = spawn(python, [script, '--action', action, '--payload', payloadFile], {
      cwd: ROOT,
      env: { ...process.env, PYTHONUTF8: '1', PYTHONUNBUFFERED: '1', ...(geminiKey ? { KDMV_GEMINI_API_KEY: geminiKey } : {}) },
      windowsHide: true,
    });

    const jobRecord = { proc, canceled: false };
    if (isLongJob) activeJobs.set(senderId, jobRecord);

    let buffer = '';
    let stderrBuf = '';
    let resultData = null;
    let workerError = null;

    const sendEvent = (evt) => {
      if (!sender.isDestroyed()) {
        sender.send('translator:event', { action, ...evt, ...(typeof evt.message === 'string' ? { message: redact(evt.message) } : {}) });
      }
    };

    proc.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let nl = buffer.indexOf('\n');
      while (nl !== -1) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line) {
          try {
            const evt = JSON.parse(line);
            if (evt.type === 'result') {
              resultData = evt.data;
            } else if (evt.type === 'error') {
              workerError = evt.error || 'Worker error';
            } else {
              sendEvent(evt);
            }
          } catch {
            // Ignore non-JSON noise from libraries
          }
        }
        nl = buffer.indexOf('\n');
      }
    });

    proc.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
    });

    proc.on('error', (err) => {
      if (isLongJob) activeJobs.delete(senderId);
      try { fs.unlinkSync(payloadFile); } catch {}
      reject(new Error(`Failed to launch Python AI worker (${python}): ${err.message}. ${tools.SETUP}`));
    });

    proc.on('close', (code) => {
      if (isLongJob) activeJobs.delete(senderId);
      try { fs.unlinkSync(payloadFile); } catch {}

      if (jobRecord.canceled) {
        sendEvent({ type: 'log', level: 'WARN', message: `Task '${action}' cancelled by user.` });
        sendEvent({ type: 'progress', percent: 0, message: 'Cancelled' });
        return resolve({ canceled: true });
      }
      if (workerError) {
        return reject(new Error(redact(workerError)));
      }
      if (code !== 0) {
        const tail = stderrBuf.trim().split('\n').slice(-4).join(' ');
        return reject(new Error(redact(tail) || `Translator worker exited with code ${code}`));
      }
      resolve(resultData ?? { ok: true });
    });
  });
}

module.exports = {
  loadConfig,
  saveConfig,
  pickVideo,
  pickAudioFile,
  pickExportPath,
  importSrt,
  exportSrt,
  openPromptFile,
  runAction,
  cancelJob,
  cancelAllJobs,
};
