// Finds the external programs (Python, FFmpeg, ffprobe) the studio workers run.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');

/** The project's own .venv when there is one, so nothing has to be installed system-wide. */
function pythonBinary(base = root) {
  if (process.env.KDMV_PYTHON) return process.env.KDMV_PYTHON;
  const local = process.platform === 'win32'
    ? path.join(base, '.venv', 'Scripts', 'python.exe')
    : path.join(base, '.venv', 'bin', 'python');
  return fs.existsSync(local) ? local : 'python3';
}

function findExecutable(envKey, binaryName) {
  const envVal = process.env[envKey];
  if (envVal && fs.existsSync(envVal)) return envVal;

  const ext = process.platform === 'win32' ? '.exe' : '';
  const exe = `${binaryName}${ext}`;
  const candidates = process.platform === 'win32'
    ? [
        path.join(root, 'bin', exe),
        path.join(process.env.ProgramFiles || 'C:\\Program Files', 'ffmpeg', 'bin', exe),
        path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links', exe),
      ]
    : [
        path.join(root, 'bin', exe),
        `/opt/homebrew/opt/ffmpeg-full/bin/${exe}`,
        `/usr/local/opt/ffmpeg-full/bin/${exe}`,
        `/opt/homebrew/bin/${exe}`,
        `/usr/local/bin/${exe}`,
        `/opt/local/bin/${exe}`,
        `/usr/bin/${exe}`,
      ];

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return binaryName;
}

function ffmpegBinary() {
  return findExecutable('FFMPEG_PATH', 'ffmpeg');
}

function ffprobeBinary() {
  const ff = ffmpegBinary();
  if (path.isAbsolute(ff)) {
    const ext = process.platform === 'win32' ? '.exe' : '';
    const sibling = path.join(path.dirname(ff), `ffprobe${ext}`);
    if (fs.existsSync(sibling)) return sibling;
  }
  return findExecutable('FFPROBE_PATH', 'ffprobe');
}

module.exports = {
  pythonBinary,
  ffmpegBinary,
  ffprobeBinary,
  script: name => path.join(root, 'scripts', name),
  SETUP: 'In the project folder run: python3 -m venv .venv && .venv/bin/pip install -r scripts/requirements.txt',
};
