const { spawnSync } = require('child_process');

function ffmpegStatus(ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg') {
  const version = spawnSync(ffmpeg, ['-version'], { encoding: 'utf8' });
  if (version.error || version.status !== 0) return { installed: false };
  const filters = spawnSync(ffmpeg, ['-hide_banner', '-filters'], { encoding: 'utf8' });
  return { installed: true, version: /ffmpeg version (\S+)/.exec(version.stdout)?.[1] ?? 'unknown', canDrawText: /\sass\s/.test(filters.stdout) };
}

module.exports = { ffmpegStatus };
