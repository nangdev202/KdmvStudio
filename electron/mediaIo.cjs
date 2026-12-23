// Lets the renderer (served over http) read imported files: kdmv-media://file/<encoded absolute path>
const { protocol, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { ffprobeBinary } = require('./tools.cjs');
const { Readable } = require('stream');

const SCHEME = 'kdmv-media';
const TYPES = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', avi: 'video/x-msvideo',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', flac: 'audio/flac',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', bmp: 'image/bmp',
};
function hashFile(file){let fd;try{const h=crypto.createHash('sha256');fd=fs.openSync(file,'r');const b=Buffer.allocUnsafe(1024*1024);let n;while((n=fs.readSync(fd,b,0,b.length,null))>0)h.update(b.subarray(0,n));return h.digest('hex');}catch{return undefined;}finally{if(fd!==undefined)fs.closeSync(fd);}}

function registerScheme() {
  protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
}

async function serve(request) {
  const file = decodeURIComponent(new URL(request.url).pathname.slice(1));
  const type = TYPES[path.extname(file).slice(1).toLowerCase()];
  if (!type || !path.isAbsolute(file)) return new Response(null, { status: 403 });
  let size;
  try { size = (await fs.promises.stat(file)).size; } catch { return new Response(null, { status: 404 }); }

  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' };
  const range = /bytes=(\d*)-(\d*)/.exec(request.headers.get('range') ?? '');
  let start = 0;
  let end = size - 1;
  if (range && (range[1] || range[2])) {
    start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    if (range[1] && range[2]) end = Math.min(end, Number(range[2]));
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['Content-Length'] = String(Math.max(0, end - start + 1));
  const body = size ? Readable.toWeb(fs.createReadStream(file, { start, end })) : null;
  return new Response(body, { status: headers['Content-Range'] ? 206 : 200, headers });
}

const handleScheme = () => protocol.handle(SCHEME, serve);

async function pick(window) {
  const result = await dialog.showOpenDialog(window, {
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Video, audio and images', extensions: Object.keys(TYPES) }],
  });
  return result.canceled ? [] : result.filePaths;
}

/**
 * How likely `candidate` is the missing file. Identical contents settle it; otherwise name, size and length add up.
 * A converted copy keeps its name stem and length, so those alone are enough to be offered.
 */
function scoreCandidate(missing, candidate) {
  const reasons = [];
  let score = 0;
  const add = (points, reason) => { score += points; reasons.push(reason); };
  const wanted = String(missing.fileName || '').toLowerCase();
  const found = String(candidate.fileName || '').toLowerCase();
  const stem = (name) => name.slice(0, name.length - path.extname(name).length);
  if (missing.sha256 && candidate.sha256 === missing.sha256) add(100, 'contents');
  if (found === wanted) add(40, 'name');
  else if (stem(found) === stem(wanted)) add(25, 'name without extension');
  if (missing.fileSize && candidate.fileSize === missing.fileSize) add(30, 'size');
  if (missing.durationSec && candidate.durationSec) {
    const off = Math.abs(missing.durationSec - candidate.durationSec);
    if (off <= 0.1) add(20, 'length');
    else if (off <= 0.75) add(10, 'similar length');
    // a namesake of another length is probably another take
    else score -= 15;
  }
  if (score && path.extname(found) === path.extname(wanted)) add(5, 'type');
  return { score, reasons };
}

function probeDuration(file) {
  return new Promise((resolve) => {
    execFile(ffprobeBinary(), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', file],
      { timeout: 5000 }, (error, stdout) => {
        const seconds = Number(String(stdout || '').trim());
        resolve(!error && Number.isFinite(seconds) && seconds > 0 ? seconds : undefined);
      });
  });
}

/** Searches `root` and its folders. Without blocking: the window stays responsive during a long scan. */
async function matchMissing(root, missing, probe = probeDuration) {
  const files = [];
  const stack = [root];
  while (stack.length && files.length < 20000) {
    const dir = stack.pop();
    let entries = [];
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch {}
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (TYPES[path.extname(full).slice(1).toLowerCase()]) {
        try { files.push({ path: full, fileName: entry.name, fileSize: (await fs.promises.stat(full)).size }); } catch {}
      }
    }
  }
  const durations = new Map();
  const hashed = new Map();
  const results = [];
  for (const item of missing || []) {
    const candidates = [];
    for (const file of files) {
      const candidate = { ...file };
      // hashing and probing read the file, so only do it where it can change the answer
      if (item.sha256 && item.fileSize === file.fileSize) {
        if (!hashed.has(file.path)) hashed.set(file.path, hashFile(file.path));
        candidate.sha256 = hashed.get(file.path);
      }
      const rough = scoreCandidate(item, candidate).score;
      if (rough && item.durationSec) {
        if (!durations.has(file.path)) durations.set(file.path, await probe(file.path));
        candidate.durationSec = durations.get(file.path);
      }
      const { score, reasons } = scoreCandidate(item, candidate);
      if (score >= 30) candidates.push({ path: file.path, fileName: file.fileName, fileSize: file.fileSize, durationSec: candidate.durationSec, score, reasons });
    }
    results.push({ clipId: item.clipId, candidates: candidates.sort((a, b) => b.score - a.score).slice(0, 8) });
  }
  return results;
}

async function findMatches(window, missing) {
  const picked = await dialog.showOpenDialog(window, { properties: ['openDirectory'] });
  if (picked.canceled || !picked.filePaths[0]) return [];
  return matchMissing(picked.filePaths[0], missing);
}

module.exports = { registerScheme, handleScheme, pick, findMatches, matchMissing, scoreCandidate };
