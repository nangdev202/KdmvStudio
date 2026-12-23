// Checks for the programs KdmvStudio needs and installs the missing ones when asked.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const tools = require('./tools.cjs');

const MODULES = ['faster_whisper', 'edge_tts', 'gtts', 'av'];
const win = process.platform === 'win32';

function run(command, args, onLine = () => {}, timeout = 0) {
  return new Promise((resolve) => {
    let output = '';
    const child = spawn(command, args, { windowsHide: true, timeout });
    const read = (data) => {
      output = (output + data).slice(-4000);
      const line = String(data).split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean).pop();
      if (line) onLine(line);
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.on('error', (error) => resolve({ ok: false, output: error.message }));
    child.on('close', (code) => resolve({ ok: code === 0, output: output.trim() }));
  });
}

/** A Python 3.9+ that can create the app's environment, or null. */
async function findPython() {
  const local = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python');
  const candidates = win
    ? [...['312', '311', '310', '313'].map((v) => [path.join(local, `Python${v}`, 'python.exe')]), ['py', '-3'], ['python']]
    : [['python3'], ['/opt/homebrew/bin/python3'], ['/usr/local/bin/python3']];
  for (const [command, ...pre] of candidates) {
    const result = await run(command, [...pre, '-c', 'import sys; print(sys.version.split()[0]); sys.exit(sys.version_info < (3, 9))'], undefined, 15000);
    if (result.ok) return { command, pre, version: result.output };
  }
  return null;
}

async function missingModules() {
  const code = `import importlib.util as u; print(",".join(m for m in ${JSON.stringify(MODULES)} if u.find_spec(m) is None))`;
  const result = await run(tools.pythonBinary(), ['-c', code], undefined, 30000);
  return result.ok ? result.output.split(',').filter(Boolean) : MODULES;
}

async function check() {
  const [ffmpeg, python, missing, installer] = await Promise.all([
    run(tools.ffmpegBinary(), ['-version'], undefined, 15000),
    findPython(),
    missingModules(),
    run(win ? 'winget' : 'brew', ['--version'], undefined, 15000),
  ]);
  return [
    {
      id: 'ffmpeg', label: 'FFmpeg', use: 'Export and media processing', ok: ffmpeg.ok,
      detail: ffmpeg.ok ? ffmpeg.output.split(/\r?\n/)[0].split(' Copyright')[0] : 'Not found',
      canInstall: installer.ok,
    },
    {
      id: 'python', label: 'Python', use: 'Captions, translation and voices', ok: Boolean(python),
      detail: python ? `Version ${python.version}` : 'Not found',
      canInstall: installer.ok,
    },
    {
      id: 'packages', label: 'Python packages', use: 'Transcription and voice generation', ok: missing.length === 0,
      detail: missing.length ? `Missing: ${missing.join(', ')}` : 'Installed',
      canInstall: Boolean(python), needs: python ? undefined : 'Install Python first',
    },
  ];
}

/** Picks up the PATH an installer has just changed, so no restart is needed. */
async function refreshPath() {
  if (!win) return;
  const result = await run('powershell', ['-NoProfile', '-Command', "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')"], undefined, 20000);
  if (result.ok && result.output) process.env.PATH = `${result.output};${process.env.PATH}`;
}

async function installProgram(id, onLine) {
  const [command, args] = win
    ? ['winget', ['install', '--exact', '--id', id === 'ffmpeg' ? 'Gyan.FFmpeg' : 'Python.Python.3.12', '--source', 'winget', '--accept-source-agreements', '--accept-package-agreements', '--disable-interactivity']]
    : ['brew', ['install', id === 'ffmpeg' ? 'ffmpeg' : 'python@3.12']];
  const result = await run(command, args, onLine);
  await refreshPath();
  return result;
}

/** Installs into KDMV_PYTHON or the project's .venv if there is one, otherwise into the app's own environment. */
async function installPackages(onLine) {
  let target = tools.ownPython();
  if (!target) {
    const python = await findPython();
    if (!python) return { ok: false, output: 'Install Python first.' };
    onLine('Creating the Python environment…');
    const made = await run(python.command, [...python.pre, '-m', 'venv', tools.managedEnv()], onLine);
    if (!made.ok) return made;
    target = tools.ownPython();
    if (!target) return { ok: false, output: 'The Python environment could not be created.' };
  }
  return run(target, ['-m', 'pip', 'install', '--disable-pip-version-check', '-r', tools.script('requirements.txt')], onLine);
}

async function install(id, onLine = () => {}) {
  if (!['ffmpeg', 'python', 'packages'].includes(id)) return { ok: false, error: 'Unknown requirement.' };
  const result = id === 'packages' ? await installPackages(onLine) : await installProgram(id, onLine);
  return { ok: result.ok, error: result.ok ? undefined : result.output.split(/\r?\n/).slice(-4).join('\n') };
}

module.exports = { check, install };
