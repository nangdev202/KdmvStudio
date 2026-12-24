const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('kdmv', {
  generateAudio: (request) => ipcRenderer.invoke('audio:generate', request),
  generateSubtitlesAudio: (request) => ipcRenderer.invoke('audio:generate-from-subtitles', request),
  cancelSubtitleAudio: (requestId) => ipcRenderer.invoke('audio:cancel-subtitles', requestId),
  ttsHealth: () => ipcRenderer.invoke('audio:tts-health'),
  cancelTts: () => ipcRenderer.invoke('audio:tts-cancel'),
  ttsHealthV2: () => ipcRenderer.invoke('tts:health'),
  ttsSynthesize: (request) => ipcRenderer.invoke('tts:synthesize', request),
  voiceCloneHealth: () => ipcRenderer.invoke('voice-clone:health'),
  voiceCloneRegister: (voice) => ipcRenderer.invoke('voice-clone:register', voice),
  voiceLibraryKeep: (voice) => ipcRenderer.invoke('voice-library:keep', voice),
  voiceLibraryRemove: (id) => ipcRenderer.invoke('voice-library:remove', id),
  ttsCancel: (requestId) => ipcRenderer.invoke('tts:cancel', requestId),
  pickVoiceReference: () => ipcRenderer.invoke('audio:pick-voice-reference'),
  onSubtitleTtsProgress: (callback) => {
    const l = (_, p) => callback(p);
    ipcRenderer.on('audio:subtitle-tts-progress', l);
    return () => ipcRenderer.removeListener('audio:subtitle-tts-progress', l);
  },
  aiGetState: () => ipcRenderer.invoke('ai:get-state'),
  aiSaveSettings: (patch) => ipcRenderer.invoke('ai:save-settings', patch),
  aiSetKey: (provider, key) => ipcRenderer.invoke('ai:set-key', { provider, key }),
  aiDeleteKey: (provider) => ipcRenderer.invoke('ai:delete-key', provider),
  aiTest: (provider, model) => ipcRenderer.invoke('ai:test', { provider, model }),
  setProviderKey: (providerId, apiKey) => ipcRenderer.invoke('secrets:setProviderKey', { providerId, apiKey }),
  clearProviderKey: (providerId) => ipcRenderer.invoke('secrets:clearProviderKey', providerId),
  getProviderStatus: () => ipcRenderer.invoke('secrets:getProviderStatus'),
  testProvider: (providerId, model) => ipcRenderer.invoke('ai:testProvider', { providerId, model }),
  translateSubtitles: (request) => ipcRenderer.invoke('captions:translate', request),
  cancelCaptionTranslation: (requestId) => ipcRenderer.invoke('captions:cancel', requestId),
  exportCharacterReferences: request => ipcRenderer.invoke('captions:export-references', request),
  transcribeKhmerKeepMix: (request) => ipcRenderer.invoke('captions:transcribe-khmer', request),
  cancelKhmerTranscription: (requestId) => ipcRenderer.invoke('captions:cancel', requestId),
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
  findMediaMatches: (missing) => ipcRenderer.invoke('media:find-matches', missing),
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
  pickLut: () => ipcRenderer.invoke('lut:pick'),
  readLut: (filePath) => ipcRenderer.invoke('lut:read', filePath),
  measureLoudness: (payload) => ipcRenderer.invoke('audio:measure-loudness', payload),
  renderQueueList: () => ipcRenderer.invoke('renderQueue:list'),
  renderQueueEnqueue: (payload) => ipcRenderer.invoke('renderQueue:enqueue', payload),
  renderQueueControl: (command) => ipcRenderer.invoke('renderQueue:control', command),
  onRenderQueueProgress: (callback) => {
    const l = (_e, state) => callback(state);
    ipcRenderer.on('renderQueue:onProgress', l);
    return () => ipcRenderer.removeListener('renderQueue:onProgress', l);
  },
  saveProject: (payload) => ipcRenderer.invoke('project:save', payload),
  saveProjectAs: (payload) => ipcRenderer.invoke('project:save-as', payload),
  openProject: () => ipcRenderer.invoke('project:open'),
  saveRecoverySnapshot: (snapshot) => ipcRenderer.invoke('project:recovery-save', snapshot),
  listRecoverySnapshots: () => ipcRenderer.invoke('project:recovery-list'),
  clearRecoverySnapshots: () => ipcRenderer.invoke('project:recovery-clear'),
  audioCleanStatus: () => ipcRenderer.invoke('audioClean:status'),
  audioCleanRun: (payload) => ipcRenderer.invoke('audioClean:run', payload),
  audioCleanCancel: () => ipcRenderer.invoke('audioClean:cancel'),
  onAudioCleanProgress: (callback) => {
    const l = (_e, event) => callback(event);
    ipcRenderer.on('audioClean:progress', l);
    return () => ipcRenderer.removeListener('audioClean:progress', l);
  },
  exportDiagnostics: () => ipcRenderer.invoke('diagnostics:export'),
  recoveryStatus: () => ipcRenderer.invoke('project:recovery-status'),
  relinkProxy: (payload) => ipcRenderer.invoke('proxy:relink', payload),
  collectProject: (project) => ipcRenderer.invoke('project:collect', project),
  relinkPick: () => ipcRenderer.invoke('project:relink-pick'),
  ensureProxy: (payload) => ipcRenderer.invoke('proxy:ensure', payload),
  invalidateProxySource: (sourcePath) => ipcRenderer.invoke('proxy:invalidate-source', sourcePath),
  clearProxyCache: () => ipcRenderer.invoke('proxy:clear-cache'),
  inspectMediaCache: (payload) => ipcRenderer.invoke('media-cache:inspect', payload),
  pruneMediaCache: (payload) => ipcRenderer.invoke('media-cache:prune', payload),
  onProxyProgress: (callback) => {
    const listener = (_, progress) => callback(progress);
    ipcRenderer.on('proxy:progress', listener);
    return () => ipcRenderer.removeListener('proxy:progress', listener);
  },
  batchState: () => ipcRenderer.invoke('batch:state'),
  batchStart: (request) => ipcRenderer.invoke('batch:start', request),
  batchCancel: () => ipcRenderer.invoke('batch:cancel'),
  batchPickVideos: () => ipcRenderer.invoke('batch:pick-videos'),
  batchPickFolder: () => ipcRenderer.invoke('batch:pick-folder'),
  onBatchState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('batch:state', listener);
    return () => ipcRenderer.removeListener('batch:state', listener);
  },
  modelsList: () => ipcRenderer.invoke('models:list'),
  modelsDownload: (name) => ipcRenderer.invoke('models:download', name),
  modelsCancel: () => ipcRenderer.invoke('models:cancel'),
  onModelProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on('models:progress', listener);
    return () => ipcRenderer.removeListener('models:progress', listener);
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
