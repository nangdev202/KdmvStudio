const { app, BrowserWindow, ipcMain, dialog, shell, protocol, net, safeStorage } = require('electron');
// before anything logs, so no API key reaches the console
require('./redact.cjs').installLogRedaction();
const { createAiService } = require('./aiService.cjs');
const { pathToFileURL } = require('url');
const path = require('path');
const { spawn } = require('child_process');
const fs = require('fs');
const { exportTimeline, unsupported, measureLoudness } = require('./ffmpegExport.cjs');
const { createTtsProviders, generateAudioAsset, generateSubtitlesAudioBatch, synthesizeTts, cancelLocalTts, releaseLocalTts, setLocalVoiceHook, resolveTtsWorkerPath, localCloneHealth } = require('./audioGenerate.ts');
const { checkRemoteVoice, registerRemoteVoice } = require('./voxcpmRemote.ts');
const { translateSubtitlesBatch } = require('./translateSubtitles.ts');
const { transcribeKhmerKeepMix } = require('./khmerTranscribe.ts');
const mediaIo = require('./mediaIo.cjs');
const tools = require('./tools.cjs');
const translatorStudio = require('./translatorStudio.cjs');
// only one copy of the voice model at a time
translatorStudio.setVoiceStartHook(releaseLocalTts);
setLocalVoiceHook(translatorStudio.releaseIdleVoice);
const { detectDevice } = require('./deviceProfile.cjs');

// Enable hardware GPU video decoding & compositing for smooth 60fps timeline playback
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
// Lets the Windows taskbar show our window icon instead of Electron's
app.setAppUserModelId('com.kdmv.kdmvstudio');

// Keep using the data folder from before the rename, so projects and settings are not lost
const oldUserData = path.join(app.getPath('appData'), 'kdmv-cut');
if (fs.existsSync(oldUserData)) app.setPath('userData', oldUserData);

const ai = createAiService({ userDataDir: app.getPath('userData'), safeStorage, tools });
ai.migrateLegacyKeys();
ai.register(ipcMain);
ipcMain.handle('secrets:setProviderKey', (_event, { providerId, apiKey }) => {
  const result=ai.setKey(providerId,apiKey);
  if(!result.persisted)throw new Error('Secure key storage is unavailable. On Linux/headless systems, configure a supported OS keyring before saving provider keys.');
  return {ok:true,configured:true,maskedHint:ai.state().keys[providerId]?.hint};
});
ipcMain.handle('secrets:clearProviderKey', (_event, providerId) => { ai.deleteKey(providerId); return {ok:true,configured:false}; });
ipcMain.handle('secrets:getProviderStatus', () => ai.state().keys);
ipcMain.handle('ai:testProvider', async (_event, { providerId, model }) => {
  if(providerId==='voxcpm2_local'){const result=await ttsHealth();return {ok:Boolean(result.ok),message:result.ok?`Local model ready on ${result.device}.`:result.error??'Local model is unavailable.'};}
  return ai.test(providerId,model);
});
/** The VoxCPM2 Python path from the Translate page; the default Python may only have a CPU build of PyTorch. */
const voxPython = () => {
  const chosen = String(translatorStudio.loadConfig(app.getPath('userData')).voxcpmPythonPath || '').trim();
  return chosen && fs.existsSync(chosen) ? chosen : tools.pythonBinary();
};
const ttsProviders = () =>
  createTtsProviders({ pythonBinary: tools.pythonBinary(), voxPythonBinary: voxPython(),workerPath: resolveTtsWorkerPath(process.env.KDMV_TTS_WORKER, tools.script('tts_worker.py')), cloneWorkerPath: tools.script('voice_clone_worker.py'), ...ai.ttsOptions() });
ipcMain.handle('voice-clone:health', async () => {
  const options = ai.ttsOptions();
  const [remote, local] = await Promise.all([
    checkRemoteVoice({ url: options.remoteUrl, key: options.remoteKey, type: options.remoteType }),
    localCloneHealth(voxPython(), tools.script('voice_clone_worker.py'), options).catch((error) => ({ ok: false, error: error.message, engines: [] })),
  ]);
  return { remote, local };
});
const voiceLibrary = require('./voiceLibrary.cjs');
ipcMain.handle('voice-library:keep', (_event, voice) => voiceLibrary.keepVoice(app.getPath('userData'), voice));
ipcMain.handle('voice-library:remove', (_event, id) => voiceLibrary.removeVoice(app.getPath('userData'), id));
ipcMain.handle('voice-clone:register', async (_event, voice) => {
  const options = ai.ttsOptions();
  try {
    // a file trained for this character is a model already
    if (options.localCloneEngine === 'rvc' && options.rvcModelsDir && /^[A-Za-z0-9_-]+$/.test(voice.characterId)) {
      const trained = path.join(options.rvcModelsDir, `${voice.characterId}.pth`);
      if (fs.existsSync(trained)) return { ok: true, method: 'registered', voiceId: trained, note: 'Using the trained RVC model.' };
    }
    // the clips' own manifest says how they were picked
    let manifest;
    try {
      const all = JSON.parse(fs.readFileSync(path.join(path.dirname(voice.clips[0]), 'manifest.json'), 'utf8'));
      manifest = all.characters.find((c) => c.speakerId === voice.characterId);
    } catch {}
    const result = await registerRemoteVoice({ url: options.remoteUrl, key: options.remoteKey, type: options.remoteType }, { ...voice, manifest });
    console.log(`[voice-clone] registered ${voice.characterId}: ${result.method}`);
    return { ok: true, url: options.remoteUrl, ...result };
  } catch (error) {
    console.warn(`[voice-clone] could not register ${voice.characterId}: ${error.message}`);
    return { ok: false, error: error.message };
  }
});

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
ipcMain.handle('system:device-profile', (_e, forceRefresh = false) => detectDevice(Boolean(forceRefresh)));
// probed in the background at start, so the first export or proxy does not wait for it
void detectDevice();
ipcMain.handle('project:open-path', (_e, filePath) => {
  if (!/\.capproj$/i.test(filePath)) throw new Error('Not a project file.');
  return require('./projectIo.cjs').read(filePath);
});
mediaIo.registerScheme();
ipcMain.handle('media:pick', (event) => mediaIo.pick(BrowserWindow.fromWebContents(event.sender)));
ipcMain.handle('media:find-matches', (event, missing) => mediaIo.findMatches(BrowserWindow.fromWebContents(event.sender), missing));
ipcMain.handle('audio:generate', async (_e, req) =>
  generateAudioAsset(req, {
    outputDir: path.join(app.getPath('userData'), 'generated-audio'),
    pythonBinary: tools.pythonBinary(),
    ttsScriptPath: resolveTtsWorkerPath(process.env.KDMV_TTS_WORKER, tools.script('tts_worker.py')),
    setupHint: tools.SETUP,
    providers: ttsProviders(),
    ttsRoute: ai.getSettings().routes.tts,
    musicApiUrl: process.env.MUSIC_API_URL,
    musicApiKey: process.env.MUSIC_API_KEY,
  })
);
const subtitleAudioJobs=new Map();
ipcMain.handle('audio:generate-from-subtitles', async (event, req) => {
  const id=String(req.requestId||`${event.sender.id}-${Date.now()}`);const controller=new AbortController();subtitleAudioJobs.set(id,controller);
  try{return await generateSubtitlesAudioBatch({...req,route:ai.getSettings().routes.tts}, {
    outputDir: path.join(app.getPath('userData'), 'generated-audio','projects',require('crypto').createHash('sha256').update(String(req.projectCacheId||'default')).digest('hex').slice(0,24)),
    pythonBinary: tools.pythonBinary(),
    ttsScriptPath: resolveTtsWorkerPath(process.env.KDMV_TTS_WORKER, tools.script('tts_worker.py')),
    setupHint: tools.SETUP,
    providers: ttsProviders(),
    onSubtitleProgress: (p) => {
      if (!event.sender.isDestroyed()) event.sender.send('audio:subtitle-tts-progress', {...p,requestId:id});
    },
  },controller.signal);}finally{subtitleAudioJobs.delete(id);}
});
ipcMain.handle('audio:cancel-subtitles',(_event,requestId)=>{subtitleAudioJobs.get(String(requestId))?.abort();return {ok:true};});
ipcMain.handle('audio:tts-health', async () => {
  const device = await detectDevice();
  const providers = ttsProviders();
  const local = await providers.voxcpm2_local.health();
  return { ...local, deviceProfile: device, remoteConfigured: Boolean(ai.ttsOptions().remoteUrl) };
});
ipcMain.handle('audio:tts-cancel', () => { cancelLocalTts(); return {ok:true}; });
const ttsRequests=new Map();
async function ttsHealth(){
  const deviceProfile=await detectDevice();const providers=ttsProviders();
  const local=await providers.voxcpm2_local.health();
  return {...local,deviceProfile,remoteConfigured:Boolean(ai.ttsOptions().remoteUrl)};
}
ipcMain.handle('tts:health', ttsHealth);
require('./diagnostics.cjs').registerDiagnostics({ app, ipcMain, dialog, BrowserWindow, ttsHealth, deviceProfile: () => detectDevice() });
ipcMain.handle('tts:synthesize', async(event,req)=>{
  const requestId=String(req.requestId||`${event.sender.id}-${Date.now()}`);const controller=new AbortController();ttsRequests.set(requestId,controller);
  // The local model loads on first use and is slow on a small GPU, so it gets much longer.
  const local=Boolean(req.voiceProfile?.character)||(req.provider||ai.getSettings().routes.tts.primaryProvider)==='voxcpm2_local';
  const timeoutMs=local?900000:Math.max(5000,Math.min(600000,Number(req.timeoutMs)||ai.ttsOptions().timeoutMs||120000));let timedOut=false;
  const timer=setTimeout(()=>{timedOut=true;controller.abort();},timeoutMs);
  try{const settings=ai.getSettings();const route=req.route||{...settings.routes.tts,primaryProvider:req.provider||settings.routes.tts.primaryProvider,fallbackOrder:settings.routes.tts.fallbackOrder};const cfg={outputDir:path.join(app.getPath('userData'),'generated-audio'),pythonBinary:tools.pythonBinary(),ttsScriptPath:resolveTtsWorkerPath(process.env.KDMV_TTS_WORKER,tools.script('tts_worker.py')),setupHint:tools.SETUP,providers:ttsProviders()};const result=await synthesizeTts({...req,route},cfg,controller.signal);return timedOut?{...result,ok:false,error:'TTS synthesis timed out.',errorCode:'TIMEOUT'}:result;}
  finally{clearTimeout(timer);ttsRequests.delete(requestId);}
});
ipcMain.handle('tts:cancel', (_event,requestId)=>{if(requestId&&ttsRequests.has(String(requestId)))ttsRequests.get(String(requestId)).abort();else cancelLocalTts();return {ok:true};});
ipcMain.handle('audio:pick-voice-reference', async (event) => {
  const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {properties:['openFile'],filters:[{name:'Audio',extensions:['wav','mp3','m4a','flac','ogg']}]});
  return result.canceled ? null : result.filePaths[0];
});
const captionJobs=new Map();
ipcMain.handle('captions:export-references', async (event, { job, assignments }) => {
  if (!/^characters-[a-zA-Z0-9]{6}$/.test(job) || !Array.isArray(assignments))
    throw new Error('Invalid character review.');
  const transcript = path.join(app.getPath('temp'), 'kdmv-caption-jobs', job, 'captions.json');
  if (!fs.existsSync(transcript)) throw new Error('This review expired. Analyze the source again.');
  const picked = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
    title: 'Choose where to save character references', properties: ['openDirectory', 'createDirectory'],
  });
  if (picked.canceled) return null;
  const folder = fs.mkdtempSync(path.join(picked.filePaths[0], 'Character-References-'));
  try {
    const profiles = await new Promise((resolve, reject) => {
      const child = spawn(tools.pythonBinary(), [tools.script('character_references.py'), transcript, folder]);
      let output = '', error = '';
      child.stdout.on('data', data => { output += data; });
      child.stderr.on('data', data => { error = (error + data).slice(-1200); });
      child.on('error', reject);
      child.stdin.on('error', reject);
      child.on('close', code => {
        if (code !== 0) return reject(new Error(error.trim() || 'Reference export failed.'));
        try { resolve(JSON.parse(output)); } catch (e) { reject(e); }
      });
      child.stdin.end(JSON.stringify(assignments));
    });
    return { folder, profiles };
  } catch (error) {
    fs.rmSync(folder, { recursive: true, force: true });
    throw error;
  }
});
ipcMain.handle('captions:translate', async (_event, req) => {
  const id=String(req.requestId||`translate-${Date.now()}`);const controller=new AbortController();captionJobs.set(id,controller);
  try{const [request,fetchImpl]=ai.translateArgs({...req,signal:controller.signal});return await translateSubtitlesBatch(request,fetchImpl);}finally{captionJobs.delete(id);}
});
ipcMain.handle('captions:transcribe-khmer', async (event, req) => {
  const id=String(req.requestId||`${event.sender.id}-${Date.now()}`);const controller=new AbortController();captionJobs.set(id,controller);
  releaseLocalTts(); translatorStudio.releaseIdleVoice();
  try{return await transcribeKhmerKeepMix(req, {
    pythonBinary: tools.pythonBinary(),
    stemPythonBinary: voxPython(),
    ffmpegBinary: tools.ffmpegBinary(),
    setupHint: tools.SETUP,
    workerScriptPath: tools.script('khmer_transcribe_worker.py'),
    workerEnv: ai.sttEnv(),
    tempRootDir: path.join(app.getPath('temp'), 'kdmv-caption-jobs'),
    signal:controller.signal,
    onProgress: (stage, percent) => {
      if (!event.sender.isDestroyed()) event.sender.send('captions:transcribe-progress', { requestId:id,stage, percent });
    },
  });}finally{captionJobs.delete(id);}
});
ipcMain.handle('captions:cancel',(_event,requestId)=>{captionJobs.get(String(requestId))?.abort();return {ok:true};});

require('./extras.cjs').registerExtras({ app, ipcMain, dialog, BrowserWindow, ai, translatorStudio, translateSubtitlesBatch, stemPython: voxPython });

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
  translatorStudio.runAction(event.sender, app.getPath('userData'), action, payload, ai)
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
require('./renderQueue.cjs').registerExportTools({ app, ipcMain, dialog, BrowserWindow, exportTimeline, measureLoudness });
const projectIo = require('./projectIo.cjs');
const captionsIo = require('./captionsIo.cjs');
ipcMain.handle('captions:export', (_e, payload) => captionsIo.save(BrowserWindow.fromWebContents(_e.sender), payload));
ipcMain.handle('project:save', (_e, { project, filePath }) => projectIo.save(BrowserWindow.fromWebContents(_e.sender), project, filePath));
ipcMain.handle('project:save-as', (_e, { project }) => projectIo.save(BrowserWindow.fromWebContents(_e.sender), project));
ipcMain.handle('project:open', (_e) => projectIo.open(BrowserWindow.fromWebContents(_e.sender)));
ipcMain.handle('project:relink-pick', (_e) => projectIo.relink(BrowserWindow.fromWebContents(_e.sender)));
ipcMain.handle('project:recovery-save', (_e, snapshot) => projectIo.writeRecovery(app.getPath('userData'), snapshot));
ipcMain.handle('project:recovery-list', () => projectIo.listRecovery(app.getPath('userData')));
require('./audioCleanup.cjs').registerAudioCleanup({ app, ipcMain, otherPython: voxPython });
let uncleanExit = false;
app.whenReady().then(() => { uncleanExit = projectIo.beginSession(app.getPath('userData')); });
app.on('will-quit', () => projectIo.endSession(app.getPath('userData')));
ipcMain.handle('project:recovery-status', () => {
  // only once: reloading the window is not another crash
  const status = { uncleanExit, snapshots: projectIo.listRecovery(app.getPath('userData')) };
  uncleanExit = false;
  return status;
});
ipcMain.handle('proxy:relink', (_e, { oldPath, newPath, fileSize, mtimeMs }) =>
  require('./proxyManager.cjs').relinkProxy(oldPath, newPath, { fileSize, mtimeMs }, path.join(app.getPath('userData'), 'proxies')));
ipcMain.handle('project:recovery-clear', () => { projectIo.clearRecovery(app.getPath('userData')); return {ok:true}; });
ipcMain.handle('project:collect', (event, project) => projectIo.collect(BrowserWindow.fromWebContents(event.sender), project));

const { ensureProxy, abortAll, clearCache } = require('./proxyManager.cjs');
const proxyDir = () => path.join(app.getPath('userData'), 'proxies');
ipcMain.handle('proxy:ensure', async (event, { clipId, sourcePath }) =>
  ensureProxy(clipId, sourcePath, (p) => event.sender.send('proxy:progress', p), proxyDir())
);
ipcMain.handle('proxy:invalidate-source', (_event, sourcePath) => { require('./proxyManager.cjs').invalidateSource(sourcePath); return {ok:true}; });
ipcMain.handle('proxy:clear-cache', async () => clearCache(proxyDir()));
const mediaCache=require('./mediaCache.cjs');
const projectAudioDir=id=>path.join(app.getPath('userData'),'generated-audio','projects',require('crypto').createHash('sha256').update(String(id||'default')).digest('hex').slice(0,24));
ipcMain.handle('media-cache:inspect', (_event, {clips,projectCacheId}) => mediaCache.inspect(clips,{proxyDir:proxyDir(),audioDir:projectAudioDir(projectCacheId)}));
ipcMain.handle('media-cache:prune', (_event, {paths,projectCacheId}) => mediaCache.prune(paths,{proxyDir:proxyDir(),audioDir:projectAudioDir(projectCacheId)}));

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
    title: 'Kdmv Studio',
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
