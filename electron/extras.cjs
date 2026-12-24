// IPC for batch dubbing and the speech model downloads.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { createBatchDub } = require('./batchDub.cjs');
const audioCleanup = require('./audioCleanup.cjs');
const tools = require('./tools.cjs');

function registerExtras({ app, ipcMain, dialog, BrowserWindow, ai, translatorStudio, translateSubtitlesBatch, stemPython }) {
  const userData = () => app.getPath('userData');
  const send = (channel, data) => {
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send(channel, data);
  };

  const batch = createBatchDub({
    run: (action, payload, listen) => {
      const sender = { id: 'batch', isDestroyed: () => false, send: (_channel, evt) => listen(evt) };
      return translatorStudio.runAction(sender, userData(), action, payload, ai);
    },
    cancelRun: () => translatorStudio.cancelJob('batch'),
    translate: (items, signal) => {
      const [request, fetchImpl] = ai.translateArgs({ items, sourceLang: 'auto', targetLang: 'km', signal });
      return translateSubtitlesBatch(request, fetchImpl);
    },
    hasGeminiKey: () => Boolean(ai.getKey('gemini')),
    stems: (source, onProgress) => {
      translatorStudio.releaseIdleVoice();
      return audioCleanup.run(
        { mode: 'stems', source, outDir: path.join(userData(), 'audio-cleanup') },
        onProgress,
        { ffmpeg: tools.ffmpegBinary(), python: stemPython(), spawn }
      );
    },
    loadConfig: () => translatorStudio.loadConfig(userData()),
    voiceSettings: () => ai.getSettings().voxcpm,
    exists: fs.existsSync,
    onState: (state) => send('batch:state', state),
  });

  ipcMain.handle('batch:state', () => batch.state());
  ipcMain.handle('batch:start', (_e, request) => {
    const { done: _done, ...result } = batch.start(request);
    return result;
  });
  ipcMain.handle('batch:cancel', () => batch.cancel());
  ipcMain.handle('batch:pick-videos', async (event) => {
    const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Video Files', extensions: ['mp4', 'mkv', 'mov', 'webm', 'avi', 'm4v'] }],
    });
    return result.canceled ? [] : result.filePaths;
  });
  ipcMain.handle('batch:pick-folder', async (event) => {
    const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), { properties: ['openDirectory', 'createDirectory'] });
    return result.canceled ? null : result.filePaths[0];
  });

  // ---- speech models
  let download = null;
  /** Runs the model script; resolves with the last list it printed. */
  const models = (args) => new Promise((resolve) => {
    const proc = spawn(tools.pythonBinary(), [tools.script('whisper_models.py'), ...args], {
      env: { ...process.env, PYTHONUTF8: '1', PYTHONUNBUFFERED: '1' },
      windowsHide: true,
    });
    if (args[0] === 'download') download = proc;
    let buffer = '';
    let answer = { ok: false, error: 'The model check did not answer.' };
    proc.stdout.on('data', (chunk) => {
      buffer += chunk;
      for (let nl = buffer.indexOf('\n'); nl !== -1; nl = buffer.indexOf('\n')) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        try {
          const data = JSON.parse(line);
          if (data.models) answer = { ok: true, models: data.models };
          else if (data.error) answer = { ok: false, error: data.error };
          else send('models:progress', { name: args[1], percent: data.percent });
        } catch { /* noise from libraries */ }
      }
    });
    proc.stderr.resume();
    proc.on('error', () => resolve({ ok: false, error: `Python was not found. ${tools.SETUP}` }));
    proc.on('close', () => {
      if (download === proc) download = null;
      resolve(answer);
    });
  });

  ipcMain.handle('models:list', () => models(['list']));
  ipcMain.handle('models:download', (_e, name) => (download ? { ok: false, error: 'Another download is running.' } : models(['download', String(name)])));
  ipcMain.handle('models:cancel', () => download?.kill());

  app.on('before-quit', () => {
    batch.cancel();
    download?.kill();
  });
}

module.exports = { registerExtras };
