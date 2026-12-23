// Detects host CPU, RAM, architecture, GPU/FFmpeg hardware encoders, and computes optimal performance settings.
const os = require('os');
const { spawnSync } = require('child_process');
const { ffmpegBinary } = require('./tools.cjs');

let cachedProfile = null;

function detectHwEncoder(ffmpeg) {
  try {
    const res = spawnSync(ffmpeg, ['-hide_banner', '-encoders'], { encoding: 'utf8', timeout: 4000 });
    if (res.error || res.status !== 0) return 'libx264';
    const out = res.stdout || '';
    if (process.platform === 'darwin' && /\bh264_videotoolbox\b/.test(out)) return 'h264_videotoolbox';
    if (/\bh264_nvenc\b/.test(out)) return 'h264_nvenc';
    if (/\bh264_qsv\b/.test(out)) return 'h264_qsv';
    if (/\bh264_amf\b/.test(out)) return 'h264_amf';
    return 'libx264';
  } catch {
    return 'libx264';
  }
}

function getDeviceProfile(forceRefresh = false) {
  if (cachedProfile && !forceRefresh) return cachedProfile;

  const cpus = os.cpus() || [];
  const cpuModel = (cpus[0]?.model || `${process.platform} ${process.arch}`).trim();
  const cpuCores = Math.max(1, cpus.length || 4);
  const ramGb = Math.max(1, Math.round(os.totalmem() / (1024 ** 3)));
  const isAppleSilicon = process.platform === 'darwin' && process.arch === 'arm64';
  const ffmpeg = ffmpegBinary();
  const hwEncoder = detectHwEncoder(ffmpeg);
  const hasHwEncoder = hwEncoder !== 'libx264';

  const tier =
    cpuCores >= 10 && ramGb >= 16
      ? 'ultra'
      : cpuCores >= 6 && ramGb >= 8
      ? 'balanced'
      : 'lite';

  const recommended = {
    tier,
    whisperModel: tier === 'ultra' ? 'small' : tier === 'balanced' ? 'base' : 'tiny',
    whisperThreads: Math.max(2, Math.min(10, cpuCores - 2)),
    ttsWorkers: tier === 'ultra' ? 6 : tier === 'balanced' ? 4 : 2,
    geminiWorkers: tier === 'ultra' ? 3 : tier === 'balanced' ? 2 : 1,
    proxyConcurrency: tier === 'ultra' ? 3 : tier === 'balanced' ? 2 : 1,
    // Conservative caps keep background media work from starving the editor.
    proxyHeight: tier === 'ultra' ? 720 : tier === 'balanced' ? 720 : 540,
    ffmpegThreads: tier === 'ultra' ? Math.max(2, Math.floor(cpuCores * 0.7)) : tier === 'balanced' ? Math.max(2, Math.floor(cpuCores * 0.6)) : Math.max(1, Math.floor(cpuCores * 0.5)),
    previewFps: tier === 'ultra' ? 60 : 30,
    voxcpmDevice: isAppleSilicon ? 'mps' : hwEncoder === 'h264_nvenc' ? 'cuda' : 'cpu',
    hardwareAcceleration: hasHwEncoder,
    hwEncoder,
    exportPreset: hasHwEncoder ? 'veryfast' : tier === 'ultra' ? 'medium' : 'veryfast',
  };

  cachedProfile = {
    cpuModel,
    cpuCores,
    ramGb,
    arch: process.arch,
    platform: process.platform,
    isAppleSilicon,
    hwEncoder,
    hasHwEncoder,
    tier,
    recommended,
  };
  return cachedProfile;
}

module.exports = { getDeviceProfile };
