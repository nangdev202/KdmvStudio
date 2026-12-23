const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { ffmpegBinary, ffprobeBinary } = require('./tools.cjs');
const { getDeviceProfile } = require('./deviceProfile.cjs');

function key(file, st) {
  const height = getDeviceProfile().recommended.proxyHeight || 720;
  return crypto.createHash('sha256').update(`${file}|${st.size}|${st.mtimeMs}|proxy-v2-${height}`).digest('hex');
}

const queue = [];
const active = new Map();

function maxConcurrency() {
  return getDeviceProfile().recommended.proxyConcurrency || 2;
}

function pump() {
  while (queue.length && active.size < maxConcurrency()) {
    const job = queue.shift();
    run(job);
  }
}

function run({ clipId, sourcePath, emit, root, resolve, reject }) {
  fs.stat(sourcePath, (err, st) => {
    if (err) return reject(err);
    const out = path.join(root, `${key(sourcePath, st)}.mp4`);
    fs.mkdirSync(root, { recursive: true });
    if (fs.existsSync(out)) return resolve({ clipId, proxySrc: out });
    emit({ clipId, percent: 0, status: 'encoding' });

    const profile = getDeviceProfile();
    const hw = profile.hwEncoder;
    const videoArgs =
      hw === 'h264_videotoolbox'
        ? ['-c:v', 'h264_videotoolbox', '-q:v', '60', '-allow_sw', '1']
        : hw === 'h264_nvenc'
        ? ['-c:v', 'h264_nvenc', '-preset', 'p2', '-cq', '26']
        : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-threads', String(profile.recommended.ffmpegThreads)];

    const p = spawn(ffmpegBinary(), [
      '-y', '-i', sourcePath,
      '-vf', `scale=-2:${profile.recommended.proxyHeight}:flags=fast_bilinear`,
      ...videoArgs,
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart',
      out,
    ]);
    active.set(clipId, p);
    p.stderr.on('data', (d) => {
      const m = d.toString().match(/time=(\d+):(\d+):(\d+\.\d+)/);
      if (m) emit({ clipId, percent: Math.min(99, Number(m[1]) * 4 + Number(m[2]) / 15), status: 'encoding' });
    });
    p.on('error', (e) => {
      active.delete(clipId);
      emit({ clipId, percent: 0, status: 'error', error: `FFmpeg unavailable: ${e.message}` });
      reject(e);
      pump();
    });
    p.on('close', (c) => {
      active.delete(clipId);
      if (c === 0) {
        emit({ clipId, percent: 100, status: 'ready' });
        resolve({ clipId, proxySrc: out });
      } else {
        emit({ clipId, percent: 0, status: 'error', error: `Proxy encoding failed (${c})` });
        reject(new Error(`Proxy encoding failed (${c})`));
      }
      pump();
    });
  });
}

function ensureProxy(clipId, sourcePath, emit, root) {
  try {
    const probe = spawnSync(
      ffprobeBinary(),
      ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x', sourcePath],
      { encoding: 'utf8' }
    ).stdout.trim();
    const h = Number(probe.split('x')[1]);
    const maxProxyHeight = getDeviceProfile().recommended.proxyHeight || 720;
    if (h && h <= maxProxyHeight) return Promise.resolve({ clipId, proxySrc: sourcePath });
  } catch {}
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

module.exports = { ensureProxy, abortAll };
