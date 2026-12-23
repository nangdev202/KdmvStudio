const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const { spawn } = require('child_process'); const fs = require('fs'); const os = require('os');
const { exportTimeline, unsupported } = require('./ffmpegExport.cjs');
const { generateAudioAsset } = require('./audioGenerate.ts');
const mediaIo = require('./mediaIo.cjs');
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
ipcMain.handle('project:open-path', (_e, filePath) => {
  if (!/\.capproj$/i.test(filePath)) throw new Error('Not a project file.');
  return require('./projectIo.cjs').read(filePath);
});
mediaIo.registerScheme();
ipcMain.handle('media:pick', event => mediaIo.pick(BrowserWindow.fromWebContents(event.sender)));
ipcMain.handle('audio:generate', async (_e, req) => generateAudioAsset(req, { outputDir: path.join(app.getPath('userData'), 'generated-audio') }));
const exportJobs=new Map();
ipcMain.handle('export:startFfmpegExport',async(event,payload)=>{
  const id=event.sender.id, send=(channel,data)=>{if(!event.sender.isDestroyed())event.sender.send(channel,data)};
  if(exportJobs.has(id))return;
  exportJobs.set(id,null);
  try{
    const picked=await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender),{defaultPath:path.join(app.getPath('videos'),'kdmv-export.mp4'),filters:[{name:'MP4 video',extensions:['mp4']}]});
    if(picked.canceled)return send('export:complete',{ok:false,canceled:true});
    const output=picked.filePath;
    if(payload.project.clips.some(c=>c.src&&path.resolve(c.src)===output))throw new Error('Choose a file name that is not one of the source clips.');
    const job=exportTimeline({...payload,output},percent=>send('export:progress',{percent}));
    exportJobs.set(id,job);
    await job.promise;
    send('export:complete',{ok:true,output,skipped:unsupported(payload.project)});
  }catch(error){
    const canceled=error.message==='Export cancelled';
    send('export:complete',{ok:false,canceled,error:error.message});
  }finally{exportJobs.delete(id)}
});
ipcMain.handle('export:cancel',event=>{exportJobs.get(event.sender.id)?.cancel();return {ok:true}});
ipcMain.handle('export:open-folder',(_e,filePath)=>{shell.showItemInFolder(filePath);return {ok:true}});
const projectIo=require('./projectIo.cjs'); const captionsIo=require('./captionsIo.cjs'); const { transcribeKhmerKeepMix } = require('./khmerTranscribe.ts');
ipcMain.handle('captions:transcribe-khmer', async (event, req) => transcribeKhmerKeepMix(req, { workerScriptPath: path.join(__dirname, '..', 'scripts', 'khmer_asr.py'), tempRootDir: path.join(app.getPath('temp'), 'kdmv-caption-jobs'), onProgress: (stage, percent) => event.sender.send('captions:transcribe-progress', { stage, percent }) }));
ipcMain.handle('captions:export',(_e,payload)=>captionsIo.save(BrowserWindow.fromWebContents(_e.sender),payload));
ipcMain.handle('project:save',(_e,{project,filePath})=>projectIo.save(BrowserWindow.fromWebContents(_e.sender),project,filePath));ipcMain.handle('project:save-as',(_e,{project})=>projectIo.save(BrowserWindow.fromWebContents(_e.sender),project));ipcMain.handle('project:open',_e=>projectIo.open(BrowserWindow.fromWebContents(_e.sender)));ipcMain.handle('project:relink-pick',_e=>projectIo.relink(BrowserWindow.fromWebContents(_e.sender)));
const { ensureProxy, abortAll } = require('./proxyManager.cjs');
ipcMain.handle('proxy:ensure', async (event,{clipId,sourcePath})=>ensureProxy(clipId,sourcePath,p=>event.sender.send('proxy:progress',p),path.join(app.getPath('userData'),'proxies')));
ipcMain.handle('proxy:clear-cache', async()=>{const dir=path.join(app.getPath('userData'),'proxies');let freedBytes=0;try{for(const f of fs.readdirSync(dir)){const p=path.join(dir,f);freedBytes+=fs.statSync(p).size;fs.unlinkSync(p)}}catch{}return {freedBytes}});
function run(command,args){return new Promise((resolve,reject)=>{const child=spawn(command,args,{stdio:['ignore','pipe','pipe']});let out='',err='';child.stdout.on('data',d=>out+=d);child.stderr.on('data',d=>err+=d);child.on('error',reject);child.on('close',code=>code===0?resolve(out):reject(new Error(err||`${command} exited with ${code}`)))})}
function createWindow() { const win = new BrowserWindow({ width: 1440, height: 900, minWidth: 1100, minHeight: 700, backgroundColor: '#121212', webPreferences: { contextIsolation: true, preload: path.join(__dirname,'preload.cjs') } }); win.loadURL('http://localhost:5173'); }
app.whenReady().then(() => { mediaIo.handleScheme(); createWindow(); app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow()); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => { abortAll(); for (const job of exportJobs.values()) job?.cancel(); });
