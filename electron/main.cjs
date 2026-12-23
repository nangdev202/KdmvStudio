const { app, BrowserWindow, ipcMain, dialog, shell, protocol, net } = require('electron');
const { pathToFileURL } = require('url');
const path = require('path');
const { spawn } = require('child_process');
const fs = require('fs');
const { exportTimeline, unsupported } = require('./ffmpegExport.cjs');
const { generateAudioAsset, generateSubtitlesAudioBatch } = require('./audioGenerate.ts');
const { translateSubtitlesBatch } = require('./translateSubtitles.ts');
const { transcribeKhmerKeepMix } = require('./khmerTranscribe.ts');
const mediaIo = require('./mediaIo.cjs');
const tools = require('./tools.cjs');
const translatorStudio = require('./translatorStudio.cjs');
const { getDeviceProfile } = require('./deviceProfile.cjs');

// Enable hardware GPU video decoding & compositing for smooth 60fps timeline playback
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
// Lets the Windows taskbar show our window icon instead of Electron's
app.setAppUserModelId('com.kdmv.kdmvstudio');

// Keep using the data folder from before the rename, so projects and settings are not lost
const oldUserData = path.join(app.getPath('appData'), 'kdmv-cut');
if (fs.existsSync(oldUserData)) app.setPath('userData', oldUserData);

ipcMain.handle('cutout:save', (_e, data) => {
  const folder = path.join(app.getPath('userData'), 'cutouts');
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `cutout-${Date.now()}.png`);
  fs.writeFileSync(file, Buffer.from(data));
  return file;
});
ipcMain.handle('record:allow', () => (process.platform === 'darwin' ? require('electron').systemPreferences.askForMediaAccess('microphone') : true));
ipcMain.handle('record:save', (_e, data) => {
  const folder = path.join(app.getPath('userData'), 'recordings');
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `voiceover-${new Date().toISOString().replace(/[:.]/g, '-')}.wav`);
  fs.writeFileSync(file, Buffer.from(data));
  return file;
});
const { ffmpegStatus } = require('./system.cjs');
ipcMain.handle('system:ffmpeg', () => ffmpegStatus());
const setup = require('./setup.cjs');
tools.setManagedEnv(path.join(app.getPath('userData'), 'python-env'));
ipcMain.handle('setup:check', () => setup.check());
ipcMain.handle('setup:install', (event, id) =>
  setup.install(id, (line) => {
    if (!event.sender.isDestroyed()) event.sender.send('setup:progress', line);
  })
);
ipcMain.handle('system:device-profile', (_e, forceRefresh = false) => getDeviceProfile(Boolean(forceRefresh)));
ipcMain.handle('project:open-path', (_e, filePath) => {
  if (!/\.capproj$/i.test(filePath)) throw new Error('Not a project file.');
  return require('./projectIo.cjs').read(filePath);
});
mediaIo.registerScheme();
ipcMain.handle('media:pick', (event) => mediaIo.pick(BrowserWindow.fromWebContents(event.sender)));
ipcMain.handle('audio:generate', async (_e, req) =>
  generateAudioAsset(req, {
    outputDir: path.join(app.getPath('userData'), 'generated-audio'),
    pythonBinary: tools.pythonBinary(),
    ttsScriptPath: tools.script('tts_worker.py'),
    setupHint: tools.SETUP,
    musicApiUrl: process.env.MUSIC_API_URL,
    musicApiKey: process.env.MUSIC_API_KEY,
  })
);
ipcMain.handle('audio:generate-from-subtitles', async (event, req) =>
  generateSubtitlesAudioBatch(req, {
    outputDir: path.join(app.getPath('userData'), 'generated-audio'),
    pythonBinary: tools.pythonBinary(),
    ttsScriptPath: tools.script('tts_worker.py'),
    setupHint: tools.SETUP,
    onSubtitleProgress: (p) => {
      if (!event.sender.isDestroyed()) event.sender.send('audio:subtitle-tts-progress', p);
    },
  })
);
ipcMain.handle('captions:translate', async (_e, req) => translateSubtitlesBatch(req));
ipcMain.handle('captions:transcribe-khmer', async (event, req) =>
  transcribeKhmerKeepMix(req, {
    pythonBinary: tools.pythonBinary(),
    ffmpegBinary: tools.ffmpegBinary(),
    setupHint: tools.SETUP,
    workerScriptPath: tools.script('khmer_transcribe_worker.py'),
    tempRootDir: path.join(app.getPath('temp'), 'kdmv-caption-jobs'),
    onProgress: (stage, percent) => {
      if (!event.sender.isDestroyed()) event.sender.send('captions:transcribe-progress', { stage, percent });
    },
  })
);

ipcMain.handle('translator:pick-video', (event) => translatorStudio.pickVideo(BrowserWindow.fromWebContents(event.sender)));
ipcMain.handle('translator:pick-audio', (event) => translatorStudio.pickAudioFile(BrowserWindow.fromWebContents(event.sender)));
ipcMain.handle('translator:pick-export-path', (event, defaultName) =>
  translatorStudio.pickExportPath(BrowserWindow.fromWebContents(event.sender), defaultName)
);
ipcMain.handle('translator:import-srt', (event) => translatorStudio.importSrt(BrowserWindow.fromWebContents(event.sender)));
ipcMain.handle('translator:export-srt', (event, { content, defaultName }) =>
  translatorStudio.exportSrt(BrowserWindow.fromWebContents(event.sender), content, defaultName)
);
ipcMain.handle('translator:load-config', () => translatorStudio.loadConfig(app.getPath('userData')));
ipcMain.handle('translator:save-config', (_e, patch) => translatorStudio.saveConfig(app.getPath('userData'), patch));
ipcMain.handle('translator:open-prompt', () => translatorStudio.openPromptFile());
ipcMain.handle('translator:run', (event, { action, payload }) =>
  translatorStudio.runAction(event.sender, app.getPath('userData'), action, payload)
);
ipcMain.handle('translator:cancel', (event) => translatorStudio.cancelJob(event.sender.id));

const exportJobs = new Map();
ipcMain.handle('export:startFfmpegExport', async (event, payload) => {
  const id = event.sender.id;
  const send = (channel, data) => {
    if (!event.sender.isDestroyed()) event.sender.send(channel, data);
  };
  if (exportJobs.has(id)) return;
  exportJobs.set(id, null);
  try {
    const picked = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
      defaultPath: path.join(app.getPath('videos'), 'kdmv-export.mp4'),
      filters: [{ name: 'MP4 video', extensions: ['mp4'] }],
    });
    if (picked.canceled) return send('export:complete', { ok: false, canceled: true });
    const output = picked.filePath;
    if (payload.project.clips.some((c) => c.src && path.resolve(c.src) === output)) {
      throw new Error('Choose a file name that is not one of the source clips.');
    }
    const job = exportTimeline({ ...payload, output }, (percent) => send('export:progress', { percent }));
    exportJobs.set(id, job);
    await job.promise;
    send('export:complete', { ok: true, output, skipped: unsupported(payload.project) });
  } catch (error) {
    const canceled = error.message === 'Export cancelled';
    send('export:complete', { ok: false, canceled, error: error.message });
  } finally {
    exportJobs.delete(id);
  }
});
ipcMain.handle('export:cancel', (event) => {
  exportJobs.get(event.sender.id)?.cancel();
  return { ok: true };
});
ipcMain.handle('export:open-folder', (_e, filePath) => {
  shell.showItemInFolder(filePath);
  return { ok: true };
});
const projectIo = require('./projectIo.cjs');
const captionsIo = require('./captionsIo.cjs');
ipcMain.handle('captions:export', (_e, payload) => captionsIo.save(BrowserWindow.fromWebContents(_e.sender), payload));
ipcMain.handle('project:save', (_e, { project, filePath }) => projectIo.save(BrowserWindow.fromWebContents(_e.sender), project, filePath));
ipcMain.handle('project:save-as', (_e, { project }) => projectIo.save(BrowserWindow.fromWebContents(_e.sender), project));
ipcMain.handle('project:open', (_e) => projectIo.open(BrowserWindow.fromWebContents(_e.sender)));
ipcMain.handle('project:relink-pick', (_e) => projectIo.relink(BrowserWindow.fromWebContents(_e.sender)));

const { ensureProxy, abortAll } = require('./proxyManager.cjs');
ipcMain.handle('proxy:ensure', async (event, { clipId, sourcePath }) =>
  ensureProxy(clipId, sourcePath, (p) => event.sender.send('proxy:progress', p), path.join(app.getPath('userData'), 'proxies'))
);
ipcMain.handle('proxy:clear-cache', async () => {
  const dir = path.join(app.getPath('userData'), 'proxies');
  let freedBytes = 0;
  try {
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      freedBytes += fs.statSync(p).size;
      fs.unlinkSync(p);
    }
  } catch {}
  return { freedBytes };
});

// The installed app has no Vite server, so answer its address with the built files.
// Keeping the same address as development keeps the saved projects list and settings.
function serveBuiltApp() {
  const dist = path.join(__dirname, '..', 'dist');
  protocol.handle('http', (request) => {
    const url = new URL(request.url);
    if (url.host !== 'localhost:5173') return net.fetch(request, { bypassCustomProtocolHandlers: true });
    const file = path.join(dist, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname));
    if (!file.startsWith(dist + path.sep)) return new Response(null, { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
}

function createWindow() {
  const win = new BrowserWindow({
    title: 'KdmvStudio',
    icon: path.join(__dirname, '..', 'public', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#0B0D12',
    webPreferences: { contextIsolation: true, preload: path.join(__dirname, 'preload.cjs') },
  });
  win.loadURL('http://localhost:5173');
}
app.whenReady().then(() => {
  mediaIo.handleScheme();
  if (app.isPackaged) serveBuiltApp();
  createWindow();
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
app.on('before-quit', () => {
  abortAll();
  translatorStudio.cancelAllJobs();
  for (const job of exportJobs.values()) job?.cancel();
});
