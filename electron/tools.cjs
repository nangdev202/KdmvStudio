// Finds the external programs (Python, FFmpeg, ffprobe) the studio workers run.
const fs = require('fs');
const os = require('os');
const path = require('path');
const root = path.join(__dirname, '..');

// Environment the app creates for itself from the requirements screen
let managed = null;
const setManagedEnv = dir => { managed = dir; };
const inEnv = dir => process.platform === 'win32' ? path.join(dir, 'Scripts', 'python.exe') : path.join(dir, 'bin', 'python');

/** KDMV_PYTHON, the project's .venv or the app's environment, if any of them exists. */
function ownPython(base = root) {
  if (process.env.KDMV_PYTHON) return process.env.KDMV_PYTHON;
  return [path.join(base, '.venv'), managed].filter(Boolean).map(inEnv).find(file => fs.existsSync(file)) ?? null;
}

/** The app's own Python when there is one, so nothing has to be installed system-wide. */
function pythonBinary(base = root) {
  return ownPython(base) ?? (process.platform === 'win32' ? 'python' : 'python3');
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

/**
 * Runs a heavy child below normal priority, so the editor stays responsive while every core is busy. On an idle
 * computer it is just as fast. Programs it starts inherit the priority.
 */
function background(child) {
  try {
    if (child?.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {}
  return child;
}

module.exports = {
  background,
  pythonBinary,
  ownPython,
  setManagedEnv,
  managedEnv: () => managed,
  ffmpegBinary,
  ffprobeBinary,
  script: name => path.join(root, 'scripts', name),
  SETUP: 'Open Settings and choose Check requirements to install what is missing.',
};
