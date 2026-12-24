const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { ffprobeBinary } = require('./tools.cjs');

function getDialog() {
  return require('electron').dialog;
}

function envelope({ customEffectPresets = [], customCaptionPresets = [], ...project }) {
  return {
    schemaVersion: 1,
    // files saved before the rename have no `app` field, and open the same way
    app: 'kdmv-studio',
    savedAt: new Date().toISOString(),
    appVersion: require('../package.json').version,
    project: {
      ...project,
      clips: project.clips.map((c) => {
        const x = { ...c };
        delete x.proxySrc;
        delete x.proxyStatus;
        return x;
      }),
    },
    mediaManifest: project.clips
      .filter((c) => c.src)
      .map((c) => {
        let st = {};
        try {
          st = fs.statSync(c.src);
        } catch {}
        return {
          clipId: c.id,
          fileName: path.basename(c.src),
          absolutePath: c.src,
          fileSize: st.size,
          mtimeMs: st.mtimeMs,
          mediaType: c.type === 'audio' ? 'audio' : 'video',
          sha256: st.size ? hashFile(c.src) : undefined,
          durationSec: st.size ? mediaDuration(c.src) : undefined,
        };
      }),
    customEffectPresets,
    customCaptionPresets,
  };
}

// Every save lists the hash of each file, and autosave saves often: read a file again only when it has changed.
const hashes = new Map();
function hashFile(filePath) {
  let stamp;
  try { const st = fs.statSync(filePath); stamp = `${st.size}|${st.mtimeMs}`; } catch { return undefined; }
  const known = hashes.get(filePath);
  if (known?.stamp === stamp) return known.hash;
  const hash = readHash(filePath);
  if (hash) hashes.set(filePath, { stamp, hash });
  return hash;
}
function readHash(filePath) {
  let fd; try {const hash=crypto.createHash('sha256');fd=fs.openSync(filePath,'r');const buffer=Buffer.allocUnsafe(1024*1024);let bytes;while((bytes=fs.readSync(fd,buffer,0,buffer.length,null))>0)hash.update(buffer.subarray(0,bytes));return hash.digest('hex');} catch { return undefined; } finally {if(fd!==undefined)fs.closeSync(fd);}
}
function mediaDuration(filePath) { try {const r=spawnSync(ffprobeBinary(),['-v','error','-show_entries','format=duration','-of','default=noprint_wrappers=1:nokey=1',filePath],{encoding:'utf8',timeout:6000});const n=Number((r.stdout||'').trim());return Number.isFinite(n)?n:undefined;}catch{return undefined;} }

let written = 0;
function writeRecovery(root, snapshot) {
  const dir = path.join(root, 'recovery');
  fs.mkdirSync(dir, { recursive: true });
  // the counter keeps two snapshots from the same millisecond apart, in order
  const file = path.join(dir, `${Date.now()}-${String(written++ % 10000).padStart(4, '0')}.json`);
  fs.writeFileSync(`${file}.tmp`, JSON.stringify({ ...snapshot, createdAt: new Date().toISOString() }));
  fs.renameSync(`${file}.tmp`, file);
  const names = fs.readdirSync(dir);
  const old = names.filter((n) => n.endsWith('.json')).sort().reverse().slice(5);
  // a .tmp left behind is from a write the app did not live to finish
  for (const name of [...old, ...names.filter((n) => n.endsWith('.tmp'))]) fs.rmSync(path.join(dir, name), { force: true });
  return file;
}

/** A marker that exists while the app runs. Finding one at startup means the last run did not close. */
const marker = (root) => path.join(root, 'session.lock');
function beginSession(root) {
  const unclean = fs.existsSync(marker(root));
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(marker(root), String(process.pid));
  return unclean;
}
const endSession = (root) => fs.rmSync(marker(root), { force: true });
function listRecovery(root) {
  const dir=path.join(root,'recovery'); if(!fs.existsSync(dir))return [];
  return fs.readdirSync(dir).filter(n=>n.endsWith('.json')).sort().reverse().map(name=>{try{return JSON.parse(fs.readFileSync(path.join(dir,name),'utf8'));}catch{return null;}}).filter(Boolean);
}
function clearRecovery(root) { fs.rmSync(path.join(root,'recovery'),{recursive:true,force:true}); }

const safeName = (text) => String(text).replace(/[<>:"/\\|?*]/g, '_');
const short = (text) => crypto.createHash('sha1').update(text).digest('hex').slice(0, 8);
const srtTime = (seconds) => {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const two = (n) => String(n).padStart(2, '0');
  return `${two(Math.floor(ms / 3600000))}:${two(Math.floor(ms / 60000) % 60)}:${two(Math.floor(ms / 1000) % 60)},${String(ms % 1000).padStart(3, '0')}`;
};

/** Rewrites every file a voice profile points at. */
function mapVoiceFiles(profiles, file, video = file) {
  return Object.fromEntries(Object.entries(profiles).map(([id, p]) => [id, {
    ...p,
    ...(p.referenceAudioPath ? { referenceAudioPath: file(p.referenceAudioPath) } : {}),
    ...(p.character ? { character: {
      ...p.character,
      sourceVideo: video(p.character.sourceVideo),
      references: (p.character.references || []).map(file),
    } } : {}),
  }]));
}

function mapModelFiles(models, file, video = file) {
  return Object.fromEntries(Object.entries(models).map(([id, m]) => {
    const audio = m.referenceAudioPath ? file(m.referenceAudioPath) : m.referenceAudioPath;
    return [id, {
      ...m,
      referenceAudioPath: audio,
      modelOrRefId: m.modelOrRefId === m.referenceAudioPath ? audio : m.modelOrRefId,
      referenceClips: (m.referenceClips || []).map((c) => ({ ...c, path: file(c.path) })),
      ...(m.sourceVideo ? { sourceVideo: video(m.sourceVideo) } : {}),
    }];
  }));
}

/** Copies the project and everything it uses into a new folder inside `parent`, with relative paths. */
function buildPackage(parent, { assSubtitles, ...project }) {
  const folder = path.join(parent, `${safeName(project.title || 'Kdmv Studio Project')}-Package`);
  const mediaDir = path.join(folder, 'media');
  const fontsDir = path.join(folder, 'fonts');
  fs.mkdirSync(mediaDir, { recursive: true });
  fs.mkdirSync(fontsDir, { recursive: true });
  const copied = new Map();
  const missing = new Set();
  /** The path inside the package, or the original one when the file is not there to copy. */
  const take = (source) => {
    if (copied.has(source)) return copied.get(source);
    if (!fs.existsSync(source)) {
      missing.add(path.basename(source));
      return source;
    }
    const name = `${short(source)}-${path.basename(source)}`;
    fs.copyFileSync(source, path.join(mediaDir, name));
    copied.set(source, `media/${name}`);
    return copied.get(source);
  };
  const clips = project.clips.map((clip) => ({
    ...clip,
    ...(clip.src ? { src: take(clip.src), proxySrc: undefined, proxyStatus: undefined } : {}),
    ...(clip.lut?.path ? { lut: { ...clip.lut, path: take(clip.lut.path) } } : {}),
  }));
  const media = project.media?.map((item) => ({ ...item, path: take(item.path) }));
  const speakerVoiceProfiles = project.speakerVoiceProfiles && mapVoiceFiles(project.speakerVoiceProfiles, take, (video) => copied.get(video) ?? video);

  const voiceModels = project.voiceModels && mapModelFiles(project.voiceModels, take, (video) => copied.get(video) ?? video);

  const projectFile = envelope({ ...project, clips, ...(media ? { media } : {}), ...(speakerVoiceProfiles ? { speakerVoiceProfiles } : {}), ...(voiceModels ? { voiceModels } : {}) });
  projectFile.mediaManifest = project.clips.flatMap((original, i) => {
    if (!original.src) return [];
    let size;
    try { size = fs.statSync(original.src).size; } catch {}
    return [{
      clipId: original.id, fileName: path.basename(original.src), absolutePath: clips[i].src,
      mediaType: original.type === 'audio' ? 'audio' : 'video', fileSize: size, sha256: size ? hashFile(original.src) : undefined,
    }];
  });
  fs.writeFileSync(path.join(folder, 'Project.capproj'), JSON.stringify(projectFile, null, 2));

  const captions = clips.filter((c) => c.type === 'text').sort((a, b) => a.startTime - b.startTime);
  fs.writeFileSync(path.join(folder, 'captions.srt'), captions.map((c, i) =>
    `${i + 1}\n${srtTime(c.startTime)} --> ${srtTime(c.startTime + c.duration)}\n${c.name}${c.secondaryText ? `\n${c.secondaryText}` : ''}\n`).join('\n'), 'utf8');
  if (assSubtitles) fs.writeFileSync(path.join(folder, 'captions.ass'), assSubtitles, 'utf8');
  const bundled = path.join(__dirname, '..', 'public', 'fonts');
  if (fs.existsSync(bundled)) {
    for (const name of fs.readdirSync(bundled).filter((n) => /(NotoSansKhmer|KantumruyPro).*\.(ttf|otf)$|^OFL-/i.test(n))) {
      fs.copyFileSync(path.join(bundled, name), path.join(fontsDir, name));
    }
  }
  return { ok: true, folder, mediaCount: copied.size, missing: [...missing] };
}

async function collect(win, project) {
  const result = await getDialog().showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
  if (result.canceled || !result.filePaths[0]) return { ok: false };
  return buildPackage(result.filePaths[0], project);
}

async function save(win, project, filePath) {
  if (!filePath) {
    const r = await getDialog().showSaveDialog(win, {
      defaultPath: 'Untitled.capproj',
      filters: [{ name: 'Kdmv Studio Project', extensions: ['capproj'] }],
    });
    if (r.canceled) return { ok: false };
    filePath = r.filePath;
  }
  const tmp = `${filePath}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(envelope(project), null, 2));
  fs.renameSync(tmp, filePath);
  return { ok: true, filePath };
}

function read(filePath) {
  const file = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (file.schemaVersion !== 1) throw new Error('Unsupported .capproj schema version');
  const projectRoot=path.dirname(filePath);
  for(const clip of file.project?.clips||[]) if(clip.src&&!path.isAbsolute(clip.src)) clip.src=path.resolve(projectRoot,clip.src);
  for(const clip of file.project?.clips||[]) if(clip.lut?.path&&!path.isAbsolute(clip.lut.path)) clip.lut.path=path.resolve(projectRoot,clip.lut.path);
  for(const item of file.project?.media||[]) if(item.path&&!path.isAbsolute(item.path)) item.path=path.resolve(projectRoot,item.path);
  if (file.project?.voiceModels) {
    file.project.voiceModels = mapModelFiles(file.project.voiceModels, (p) => (path.isAbsolute(p) ? p : path.resolve(projectRoot, p)));
  }
  if (file.project?.speakerVoiceProfiles) {
    file.project.speakerVoiceProfiles = mapVoiceFiles(file.project.speakerVoiceProfiles, (p) => (path.isAbsolute(p) ? p : path.resolve(projectRoot, p)));
  }
  for(const entry of file.mediaManifest||[]) if(entry.absolutePath&&!path.isAbsolute(entry.absolutePath)) entry.absolutePath=path.resolve(projectRoot,entry.absolutePath);
  return {
    ok: true,
    filePath,
    file,
    missingMedia: (file.mediaManifest || []).filter((m) => !fs.existsSync(m.absolutePath)),
  };
}

async function open(win) {
  const r = await getDialog().showOpenDialog(win, {
    properties: ['openFile'],
    filters: [{ name: 'Kdmv Studio Project', extensions: ['capproj'] }],
  });
  if (r.canceled) return { ok: false };
  return read(r.filePaths[0]);
}

async function relink(win) {
  const r = await getDialog().showOpenDialog(win, { properties: ['openFile'] });
  if (r.canceled) return { ok: false };
  const p = r.filePaths[0];
  const st = fs.statSync(p);
  return { ok: true, path: p, fileName: path.basename(p), fileSize: st.size, extension: path.extname(p) };
}

module.exports = { save, open, read, relink, writeRecovery, listRecovery, clearRecovery, beginSession, endSession, collect, buildPackage, hashFile };
