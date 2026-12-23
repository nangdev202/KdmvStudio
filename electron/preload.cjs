const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('kdmv', {
  generateAudio: (request) => ipcRenderer.invoke('audio:generate', request),
  generateSubtitlesAudio: (request) => ipcRenderer.invoke('audio:generate-from-subtitles', request),
  onSubtitleTtsProgress: (callback) => {
    const l = (_, p) => callback(p);
    ipcRenderer.on('audio:subtitle-tts-progress', l);
    return () => ipcRenderer.removeListener('audio:subtitle-tts-progress', l);
  },
  translateSubtitles: (request) => ipcRenderer.invoke('captions:translate', request),
  transcribeKhmerKeepMix: (request) => ipcRenderer.invoke('captions:transcribe-khmer', request),
  onKhmerTranscribeProgress: (callback) => {
    const l = (_, p) => callback(p);
    ipcRenderer.on('captions:transcribe-progress', l);
    return () => ipcRenderer.removeListener('captions:transcribe-progress', l);
  },
  saveCutout: (data) => ipcRenderer.invoke('cutout:save', data),
  allowMicrophone: () => ipcRenderer.invoke('record:allow'),
  saveRecording: (data) => ipcRenderer.invoke('record:save', data),
  openProjectPath: (filePath) => ipcRenderer.invoke('project:open-path', filePath),
  ffmpegStatus: () => ipcRenderer.invoke('system:ffmpeg'),
  checkRequirements: () => ipcRenderer.invoke('setup:check'),
  installRequirement: (id) => ipcRenderer.invoke('setup:install', id),
  onSetupProgress: (callback) => {
    const l = (_, line) => callback(line);
    ipcRenderer.on('setup:progress', l);
    return () => ipcRenderer.removeListener('setup:progress', l);
  },
  deviceProfile: (forceRefresh) => ipcRenderer.invoke('system:device-profile', forceRefresh),
  pickMedia: () => ipcRenderer.invoke('media:pick'),
  getPathForFile: (file) => webUtils.getPathForFile(file),
  startFfmpegExport: (payload) => ipcRenderer.invoke('export:startFfmpegExport', payload),
  cancelFfmpegExport: () => ipcRenderer.invoke('export:cancel'),
  openExportFolder: (filePath) => ipcRenderer.invoke('export:open-folder', filePath),
  onExportProgress: (callback) => {
    const l = (_, p) => callback(p);
    ipcRenderer.on('export:progress', l);
    return () => ipcRenderer.removeListener('export:progress', l);
  },
  onExportComplete: (callback) => {
    const l = (_, p) => callback(p);
    ipcRenderer.on('export:complete', l);
    return () => ipcRenderer.removeListener('export:complete', l);
  },
  exportCaptions: (payload) => ipcRenderer.invoke('captions:export', payload),
  saveProject: (payload) => ipcRenderer.invoke('project:save', payload),
  saveProjectAs: (payload) => ipcRenderer.invoke('project:save-as', payload),
  openProject: () => ipcRenderer.invoke('project:open'),
  relinkPick: () => ipcRenderer.invoke('project:relink-pick'),
  ensureProxy: (payload) => ipcRenderer.invoke('proxy:ensure', payload),
  clearProxyCache: () => ipcRenderer.invoke('proxy:clear-cache'),
  onProxyProgress: (callback) => {
    const listener = (_, progress) => callback(progress);
    ipcRenderer.on('proxy:progress', listener);
    return () => ipcRenderer.removeListener('proxy:progress', listener);
  },
  translatorPickVideo: () => ipcRenderer.invoke('translator:pick-video'),
  translatorPickAudio: () => ipcRenderer.invoke('translator:pick-audio'),
  translatorPickExportPath: (defaultName) => ipcRenderer.invoke('translator:pick-export-path', defaultName),
  translatorImportSrt: () => ipcRenderer.invoke('translator:import-srt'),
  translatorExportSrt: (payload) => ipcRenderer.invoke('translator:export-srt', payload),
  translatorLoadConfig: () => ipcRenderer.invoke('translator:load-config'),
  translatorSaveConfig: (patch) => ipcRenderer.invoke('translator:save-config', patch),
  translatorOpenPrompt: () => ipcRenderer.invoke('translator:open-prompt'),
  translatorRun: (action, payload) => ipcRenderer.invoke('translator:run', { action, payload }),
  translatorCancel: () => ipcRenderer.invoke('translator:cancel'),
  onTranslatorEvent: (callback) => {
    const listener = (_, evt) => callback(evt);
    ipcRenderer.on('translator:event', listener);
    return () => ipcRenderer.removeListener('translator:event', listener);
  },
});
