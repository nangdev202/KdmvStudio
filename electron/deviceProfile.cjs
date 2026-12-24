// Detects the CPU, RAM, graphics card and working video encoder, and picks performance settings to match.
const os = require('os');
const { execFile } = require('child_process');
const { ffmpegBinary } = require('./tools.cjs');

/** An Intel i7 7th gen (4 cores, 8 threads), 8 GB of RAM and a GeForce GTX 1050 (2 GB). */
const MINIMUM = { cpuThreads: 8, ramGb: 8, vramGb: 1.9 };
/** The local VoxCPM2 voice does not fit on a smaller graphics card. */
const LOCAL_VOICE_VRAM_GB = 5.5;

let cached = null;
let pending = null;

function output(command, args, timeout) {
  return new Promise((resolve) => {
    execFile(command, args, { timeout, windowsHide: true }, (error, stdout) => resolve(error ? null : String(stdout)));
  });
}

/** Reads one line of `nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader,nounits`. */
function parseGpu(text) {
  const [name, memory, driver] = String(text || '').trim().split(/\r?\n/)[0].split(',').map((part) => part.trim());
  const mib = Number(memory);
  if (!name || !mib) return null;
  return { name, vramGb: Math.round((mib / 1024) * 10) / 10, driver: driver || '' };
}

async function queryGpu() {
  return parseGpu(await output('nvidia-smi', ['--query-gpu=name,memory.total,driver_version', '--format=csv,noheader,nounits'], 5000));
}

/**
 * The first hardware encoder that really encodes. FFmpeg lists encoders it was built with, whether or not this
 * computer has the hardware for them, so each one is tried on a few frames.
 */
async function findHwEncoder(ffmpeg) {
  const candidates = process.platform === 'darwin' ? ['h264_videotoolbox'] : ['h264_nvenc', 'h264_qsv', 'h264_amf'];
  for (const encoder of candidates) {
    const args = ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=black:s=256x256:r=30', '-frames:v', '3', '-pix_fmt', 'yuv420p', '-c:v', encoder, '-f', 'null', '-'];
    if ((await output(ffmpeg, args, 8000)) !== null) return encoder;
  }
  return 'libx264';
}

function buildProfile({ cpuModel, cpuCores, ramGb, arch, platform, gpu = null, hwEncoder = 'libx264' }) {
  const isAppleSilicon = platform === 'darwin' && arch === 'arm64';
  const hasHwEncoder = hwEncoder !== 'libx264';
  const vramGb = gpu?.vramGb ?? 0;
  const tier = cpuCores >= 12 && ramGb >= 15 ? 'ultra' : cpuCores >= MINIMUM.cpuThreads && ramGb >= MINIMUM.ramGb ? 'balanced' : 'lite';
  const pick = (ultra, balanced, lite) => (tier === 'ultra' ? ultra : tier === 'balanced' ? balanced : lite);
  const gpuWhisper = vramGb >= MINIMUM.vramGb && ramGb >= MINIMUM.ramGb;

  const requirements = [
    {
      id: 'cpu', label: 'Processor', required: `${MINIMUM.cpuThreads} threads or more (Intel i7 7th gen or better)`,
      found: `${cpuModel} (${cpuCores} threads)`, ok: isAppleSilicon || cpuCores >= MINIMUM.cpuThreads,
    },
    { id: 'ram', label: 'Memory', required: `${MINIMUM.ramGb} GB RAM or more`, found: `${ramGb} GB`, ok: ramGb >= MINIMUM.ramGb },
    {
      id: 'gpu', label: 'Graphics card', required: 'NVIDIA GeForce GTX 1050 (2 GB) or better',
      found: gpu ? `${gpu.name} (${gpu.vramGb} GB)` : isAppleSilicon ? 'Apple GPU' : 'No NVIDIA card found',
      ok: isAppleSilicon || vramGb >= MINIMUM.vramGb,
    },
  ];

  const recommended = {
    tier,
    // turbo is as accurate as the large model and fits a 4 GB card
    whisperModel: vramGb >= 3.5 && ramGb >= MINIMUM.ramGb ? 'large-v3-turbo' : gpuWhisper ? 'small' : pick('small', 'base', 'tiny'),
    whisperThreads: Math.max(2, Math.min(10, cpuCores - 2)),
    ttsWorkers: pick(6, 4, 2),
    geminiWorkers: pick(3, 2, 1),
    // Conservative caps keep background media work from starving the editor.
    proxyConcurrency: pick(3, 2, 1),
    proxyHeight: pick(720, 720, 540),
    ffmpegThreads: Math.max(1, Math.floor(cpuCores * pick(0.7, 0.6, 0.5))),
    previewFps: tier === 'ultra' ? 60 : 30,
    voxcpmDevice: isAppleSilicon ? 'mps' : vramGb >= LOCAL_VOICE_VRAM_GB ? 'cuda' : 'cpu',
    hardwareAcceleration: hasHwEncoder,
    hwEncoder,
    exportPreset: hasHwEncoder || tier !== 'ultra' ? 'veryfast' : 'medium',
  };

  return {
    cpuModel, cpuCores, ramGb, arch, platform, isAppleSilicon, gpu, hwEncoder, hasHwEncoder, tier, requirements,
    meetsMinimum: requirements.every((item) => item.ok),
    localVoiceFits: isAppleSilicon || vramGb >= LOCAL_VOICE_VRAM_GB,
    recommended,
  };
}

function host() {
  const cpus = os.cpus() || [];
  return {
    cpuModel: (cpus[0]?.model || `${process.platform} ${process.arch}`).trim(),
    cpuCores: Math.max(1, cpus.length || 4),
    ramGb: Math.max(1, Math.round(os.totalmem() / (1024 ** 3))),
    arch: process.arch,
    platform: process.platform,
  };
}

/** Probes the graphics card and encoders without blocking the app. The result is kept until `forceRefresh`. */
function detectDevice(forceRefresh = false) {
  if (!pending || forceRefresh) {
    pending = Promise.all([queryGpu(), findHwEncoder(ffmpegBinary())])
      .then(([gpu, hwEncoder]) => (cached = buildProfile({ ...host(), gpu, hwEncoder })));
  }
  return pending;
}

/** What is known right now; before `detectDevice` finishes, that is the CPU and memory only. */
function getDeviceProfile() {
  return cached || buildProfile(host());
}

module.exports = { getDeviceProfile, detectDevice, buildProfile, parseGpu, MINIMUM };
