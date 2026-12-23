const { spawnSync } = require('child_process');
const { ffmpegBinary } = require('./tools.cjs');

function ffmpegStatus(ffmpeg = ffmpegBinary()) {
  const version = spawnSync(ffmpeg, ['-version'], { encoding: 'utf8' });
  if (version.error || version.status !== 0) return { installed: false, path: ffmpeg };
  const filters = spawnSync(ffmpeg, ['-hide_banner', '-filters'], { encoding: 'utf8' });
  return {
    installed: true,
    path: ffmpeg,
    version: /ffmpeg version (\S+)/.exec(version.stdout)?.[1] ?? 'unknown',
    canDrawText: /\sass\s/.test(filters.stdout),
  };
}

module.exports = { ffmpegStatus };
