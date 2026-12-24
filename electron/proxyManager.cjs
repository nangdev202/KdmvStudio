const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { ffmpegBinary, ffprobeBinary, background } = require('./tools.cjs');
const { getDeviceProfile, detectDevice } = require('./deviceProfile.cjs');

function key(file, st) {
  const height = getDeviceProfile().recommended.proxyHeight || 720;
  return crypto.createHash('sha256').update(`${file}|${st.size}|${st.mtimeMs}|proxy-v2-${height}`).digest('hex');
}

const queue = [];
const active = new Map();
const sourceByClip = new Map();

function maxConcurrency() {
  return getDeviceProfile().recommended.proxyConcurrency || 2;
}

function pump() {
  while (queue.length && active.size < maxConcurrency()) {
    const job = queue.shift();
    run(job);
  }
}

function videoArgsFor(encoder, threads) {
  if (encoder === 'h264_videotoolbox') return ['-c:v', 'h264_videotoolbox', '-q:v', '60', '-allow_sw', '1'];
  if (encoder === 'h264_nvenc') return ['-c:v', 'h264_nvenc', '-preset', 'p2', '-cq', '26'];
  if (encoder === 'h264_qsv') return ['-c:v', 'h264_qsv', '-global_quality', '26'];
  if (encoder === 'h264_amf') return ['-c:v', 'h264_amf', '-quality', 'speed', '-qp_i', '26', '-qp_p', '26'];
  return ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-threads', String(threads)];
}

const seconds = (match) => Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);

function run({ clipId, sourcePath, emit, root, resolve, reject }) {
  sourceByClip.set(clipId, sourcePath);
  // holds this clip's place in the queue while the file and the hardware are looked at
  const waiting = { killed: false, kill() { this.killed = true; } };
  active.set(clipId, waiting);
  const fail = (error) => {
    active.delete(clipId);
    emit({ clipId, percent: 0, status: 'error', error: error.message });
    reject(error);
    pump();
  };

  Promise.all([fs.promises.stat(sourcePath), detectDevice()]).then(([st, profile]) => {
    const out = path.join(root, `${key(sourcePath, st)}.mp4`);
    // encoded under another name, so a cancelled or failed proxy is never mistaken for a finished one
    const partial = `${out}.part.mp4`;
    if (waiting.killed) return fail(new Error('Proxy encoding was cancelled.'));
    fs.mkdirSync(root, { recursive: true });
    if (fs.existsSync(out)) {
      active.delete(clipId);
      resolve({ clipId, proxySrc: out });
      return pump();
    }
    emit({ clipId, percent: 0, status: 'encoding' });

    const encode = (encoder) => {
      const p = background(spawn(ffmpegBinary(), [
        '-y', '-i', sourcePath,
        '-vf', `scale=-2:${profile.recommended.proxyHeight}:flags=fast_bilinear`,
        ...videoArgsFor(encoder, profile.recommended.ffmpegThreads),
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart',
        partial,
      ], { windowsHide: true }));
      active.set(clipId, p);
      let total = 0;
      p.stderr.on('data', (d) => {
        const line = d.toString();
        const length = line.match(/Duration: (\d+):(\d+):(\d+\.\d+)/);
        if (length) total = seconds(length);
        const at = line.match(/time=(\d+):(\d+):(\d+\.\d+)/);
        if (at && total) emit({ clipId, percent: Math.min(99, (seconds(at) / total) * 100), status: 'encoding' });
      });
      p.on('error', (e) => fail(new Error(`FFmpeg unavailable: ${e.message}`)));
      p.on('close', (c) => {
        if (c === 0 && !p.killed) {
          fs.renameSync(partial, out);
          active.delete(clipId);
          emit({ clipId, percent: 100, status: 'ready' });
          resolve({ clipId, proxySrc: out });
          return pump();
        }
        fs.rmSync(partial, { force: true });
        // a busy or unsupported graphics encoder: the processor can still do it
        if (!p.killed && encoder !== 'libx264') return encode('libx264');
        fail(new Error(`Proxy encoding failed (${c})`));
      });
    };
    encode(profile.hwEncoder);
  }).catch(fail);
}

/** The picture's height, or 0 when it cannot be read. */
function videoHeight(sourcePath) {
  return new Promise((resolve) => {
    execFile(
      ffprobeBinary(),
      ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x', sourcePath],
      { windowsHide: true, timeout: 20000 },
      (error, stdout) => resolve(error ? 0 : Number(String(stdout).trim().split('x')[1]) || 0),
    );
  });
}

async function ensureProxy(clipId, sourcePath, emit, root) {
  const h = await videoHeight(sourcePath);
  if (h && h <= (getDeviceProfile().recommended.proxyHeight || 720)) return { clipId, proxySrc: sourcePath };
  emit({ clipId, percent: 0, status: 'queued' });
  return new Promise((resolve, reject) => {
    queue.push({ clipId, sourcePath, emit, root, resolve, reject });
    pump();
  });
}

function abortAll() {
  for (const p of active.values()) p.kill('SIGTERM');
  active.clear();
  queue.length = 0;
}
function invalidateSource(sourcePath) {
  for(const [clipId,source] of sourceByClip) if(source===sourcePath){active.get(clipId)?.kill('SIGTERM');active.delete(clipId);sourceByClip.delete(clipId);}
  for(let i=queue.length-1;i>=0;i--)if(queue[i].sourcePath===sourcePath){const [job]=queue.splice(i,1);job.reject(new Error('Proxy source was relinked.'));}
}

/**
 * The source moved. When it is the same file (same size), its proxy is renamed to match the new place instead of
 * being encoded again. `was` is what the project recorded about the old file.
 */
function relinkProxy(oldPath, newPath, was, root) {
  invalidateSource(oldPath);
  try {
    const now = fs.statSync(newPath);
    if (!was?.fileSize || !was.mtimeMs || now.size !== was.fileSize) return {};
    const before = path.join(root, `${key(oldPath, { size: was.fileSize, mtimeMs: was.mtimeMs })}.mp4`);
    if (!fs.existsSync(before)) return {};
    const after = path.join(root, `${key(newPath, now)}.mp4`);
    if (before !== after) fs.renameSync(before, after);
    return { proxySrc: after };
  } catch {
    return {};
  }
}

/** Deletes the cached proxies in `root` and says how much space that freed. */
function clearCache(root) {
  let freedBytes = 0;
  try {
    for (const name of fs.readdirSync(root)) {
      const file = path.join(root, name);
      freedBytes += fs.statSync(file).size;
      fs.unlinkSync(file);
    }
  } catch {}
  return { freedBytes };
}

module.exports = { ensureProxy, abortAll, clearCache, invalidateSource, relinkProxy };
