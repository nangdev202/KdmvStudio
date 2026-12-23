import { spawn, ChildProcessWithoutNullStreams } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import type {
  ProjectState,
  TimelineClip,
  TimelineTrack,
} from '../src/types/timeline';
import {
  buildAssFilterArg,
  generateAssSubtitles,
} from '../src/utils/assSubtitles';

export interface ExportOptions {
  outputPath: string;
  crf?: number; // default 18
  preset?: 'ultrafast' | 'veryfast' | 'medium' | 'slow';
  lutDirectory?: string;
  fontSearchDirs?: string[];
  karaokeHighlight?: boolean;
  /**
   * Optional music/BGM ducking depth in dB during speech segments.
   * Accepts negative (e.g. -12) or positive (e.g. 12) magnitude; 0 or undefined disables ducking.
   */
  duckMusicDb?: number;
  /** Sidechain attack time in ms (default 25) */
  duckAttackMs?: number;
  /** Sidechain release time in ms (default 350) */
  duckReleaseMs?: number;
  onProgress?: (progress: ExportProgress) => void;
}

export interface ExportProgress {
  percent: number;
  outTimeSec: number;
  fps: number;
  bitrate?: string;
}

export interface ExportHandle {
  promise: Promise<string>;
  cancel: () => void;
}

type AudioRole = 'dialogue' | 'music' | 'sfx';

const DEFAULT_FONT_CANDIDATES: Record<string, string[]> = {
  'Kantumruy Pro': [
    '/System/Library/Fonts/Supplemental/KantumruyPro.ttf',
    '/Library/Fonts/KantumruyPro-Regular.ttf',
    'C:\\Windows\\Fonts\\KantumruyPro-Regular.ttf',
    '/usr/share/fonts/truetype/kantumruy/KantumruyPro-Regular.ttf',
  ],
  'Khmer OS Siemreap': [
    '/Library/Fonts/Khmer OS Siemreap.ttf',
    'C:\\Windows\\Fonts\\KhmerOSSiemreap.ttf',
    '/usr/share/fonts/truetype/khmer/KhmerOSSiemreap.ttf',
  ],
  'Khmer OS Muol Light': [
    '/Library/Fonts/Khmer OS Muol Light.ttf',
    'C:\\Windows\\Fonts\\KhmerOSMuolLight.ttf',
    '/usr/share/fonts/truetype/khmer/KhmerOSMuolLight.ttf',
  ],
  'Noto Sans Khmer': [
    '/Library/Fonts/NotoSansKhmer-Regular.ttf',
    'C:\\Windows\\Fonts\\NotoSansKhmer-Regular.ttf',
    '/usr/share/fonts/truetype/noto/NotoSansKhmer-Regular.ttf',
  ],
  Battambang: [
    '/Library/Fonts/Battambang-Regular.ttf',
    'C:\\Windows\\Fonts\\Battambang-Regular.ttf',
    '/usr/share/fonts/truetype/khmer/Battambang-Regular.ttf',
  ],
  Inter: [
    '/System/Library/Fonts/Supplemental/Inter-Regular.ttf',
    'C:\\Windows\\Fonts\\Inter-Regular.ttf',
    '/usr/share/fonts/truetype/inter/Inter-Regular.ttf',
  ],
  Montserrat: [
    '/Library/Fonts/Montserrat-Regular.ttf',
    'C:\\Windows\\Fonts\\Montserrat-Regular.ttf',
    '/usr/share/fonts/truetype/montserrat/Montserrat-Regular.ttf',
  ],
};

function escapeFilterPath(filePath: string): string {
  return filePath
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'");
}

function resolveFontDir(
  fontFamily: string | undefined,
  extraDirs: string[] = []
): string | undefined {
  const candidates = [
    ...(DEFAULT_FONT_CANDIDATES[fontFamily ?? 'Kantumruy Pro'] ?? []),
  ];
  for (const dir of extraDirs) {
    if (fontFamily) {
      candidates.push(path.join(dir, `${fontFamily}.ttf`));
      candidates.push(path.join(dir, `${fontFamily}-Regular.ttf`));
    }
  }
  const found = candidates.find((p) => fs.existsSync(p));
  return found ? path.dirname(found) : extraDirs[0];
}

function classifyAudioRole(track: TimelineTrack, clip: TimelineClip): AudioRole {
  const explicitRole = (clip as TimelineClip & { audioRole?: AudioRole }).audioRole;
  if (explicitRole) return explicitRole;

  const haystack = `${track.name ?? ''} ${clip.name ?? ''}`.toLowerCase();
  if (
    haystack.includes('bgm') ||
    haystack.includes('music') ||
    haystack.includes('accompaniment') ||
    haystack.includes('instrumental')
  ) {
    return 'music';
  }
  if (
    haystack.includes('sfx') ||
    haystack.includes('effect') ||
    haystack.includes('foley')
  ) {
    return 'sfx';
  }
  if (track.type === 'video' || haystack.includes('voice') || haystack.includes('vocal')) {
    return 'dialogue';
  }
  return 'sfx';
}

function buildSidechainDuckFilter(
  musicLabel: string,
  speechLabel: string,
  outLabel: string,
  duckDb: number,
  attackMs: number,
  releaseMs: number
): string {
  const depthDb = Math.max(0.5, Math.min(36, Math.abs(duckDb)));
  // Map dB depth into a practical sidechaincompress ratio & threshold
  const ratio = Math.max(2, Math.min(20, 2 + depthDb * 0.85));
  const threshold = Math.max(0.015, Math.min(0.25, 0.08 - depthDb * 0.002));
  const attackSec = Math.max(0.005, attackMs / 1000);
  const releaseSec = Math.max(0.05, releaseMs / 1000);

  return (
    `[${musicLabel}][${speechLabel}]sidechaincompress=` +
    `threshold=${threshold.toFixed(4)}:` +
    `ratio=${ratio.toFixed(2)}:` +
    `attack=${attackSec.toFixed(3)}:` +
    `release=${releaseSec.toFixed(3)}:` +
    `detection=rms:level_sc=1[${outLabel}]`
  );
}

function buildAtempoChain(speed: number): string[] {
  const clampedTotal = Math.max(0.1, Math.min(10, speed));
  const filters: string[] = [];
  let remaining = clampedTotal;

  while (remaining > 2.0) {
    filters.push('atempo=2.0');
    remaining /= 2.0;
  }
  while (remaining < 0.5) {
    filters.push('atempo=0.5');
    remaining /= 0.5;
  }
  filters.push(`atempo=${remaining.toFixed(4)}`);
  return filters;
}

function computeEffectiveSpeed(clip: TimelineClip): number {
  const cfg = clip.speedConfig;
  if (!cfg) return 1;
  if (cfg.mode === 'linear') {
    return Math.max(0.1, Math.min(10, cfg.speed || 1));
  }
  if (cfg.points && cfg.points.length > 0) {
    const avgY =
      cfg.points.reduce((sum, pt) => sum + pt.y, 0) / cfg.points.length;
    return Math.max(0.25, Math.min(4, 0.5 + avgY * 2.5));
  }
  return 1;
}

function computeProjectDurationSec(project: ProjectState): number {
  let maxEnd = 0;
  for (const track of project.tracks) {
    if (track.hidden) continue;
    for (const clip of track.clips) {
      const end = clip.startTime + clip.duration;
      if (end > maxEnd) maxEnd = end;
    }
  }
  return Math.max(maxEnd, 0.1);
}

function buildVideoClipChain(
  clip: TimelineClip,
  inputIndex: number,
  width: number,
  height: number,
  fps: number,
  outLabel: string,
  options: ExportOptions
): string {
  const speed = computeEffectiveSpeed(clip);
  const trimStart = Math.max(0, clip.inPoint);
  const trimEnd = Math.max(trimStart + 0.05, clip.outPoint);
  const filters: string[] = [];

  filters.push(
    `trim=start=${trimStart.toFixed(3)}:end=${trimEnd.toFixed(3)},setpts=PTS-STARTPTS`
  );

  if (clip.speedConfig?.reversed) {
    filters.push('reverse');
  }

  if (Math.abs(speed - 1) > 0.01) {
    filters.push(`setpts=(PTS-STARTPTS)/${speed.toFixed(4)}`);
  }

  if (clip.chromaKey?.enabled) {
    const hex = clip.chromaKey.color.replace('#', '0x');
    const similarity = Math.max(0.01, Math.min(1, clip.chromaKey.similarity));
    const blend = Math.max(0, Math.min(1, clip.chromaKey.smoothness));
    filters.push(`colorkey=${hex}:${similarity.toFixed(3)}:${blend.toFixed(3)}`);
  }

  const cg = clip.colorGrading;
  if (cg) {
    const brightness = Math.max(-1, Math.min(1, cg.exposure * 0.15));
    const contrast = Math.max(0, Math.min(3, 1 + cg.contrast * 0.01));
    const saturation = Math.max(0, Math.min(3, 1 + cg.saturation * 0.01));
    filters.push(
      `eq=brightness=${brightness.toFixed(3)}:contrast=${contrast.toFixed(3)}:saturation=${saturation.toFixed(3)}`
    );

    const rs = (cg.temperature * 0.005).toFixed(3);
    const bs = (-cg.temperature * 0.005).toFixed(3);
    const gs = (cg.tint * 0.005).toFixed(3);
    filters.push(`colorbalance=rs=${rs}:gs=${gs}:bs=${bs}`);

    if (cg.sharpen > 0) {
      const amount = Math.min(2.5, cg.sharpen * 0.03).toFixed(2);
      filters.push(`unsharp=5:5:${amount}:5:5:0.0`);
    }

    if (cg.lutId && options.lutDirectory) {
      const lutPath = path.join(options.lutDirectory, `${cg.lutId}.cube`);
      if (fs.existsSync(lutPath)) {
        filters.push(`lut3d='${escapeFilterPath(lutPath)}'`);
      }
    }
  }

  const scaleFactor = Math.max(0.1, clip.transform?.scale ?? 1);
  const targetW = Math.max(2, Math.round(width * scaleFactor));
  const targetH = Math.max(2, Math.round(height * scaleFactor));
  filters.push(
    `scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease,format=rgba,fps=${fps}`
  );

  if (clip.transform?.rotation) {
    const rad = (clip.transform.rotation * Math.PI) / 180;
    filters.push(
      `rotate=${rad.toFixed(4)}:c=none:ow=rotw(${rad.toFixed(4)}):oh=roth(${rad.toFixed(4)})`
    );
  }

  const opacity = Math.max(0, Math.min(1, clip.transform?.opacity ?? 1));
  if (opacity < 0.999) {
    filters.push(`colorchannelmixer=aa=${opacity.toFixed(3)}`);
  }

  return `[${inputIndex}:v]${filters.join(',')}[${outLabel}]`;
}

function buildAudioClipChain(
  clip: TimelineClip,
  inputIndex: number,
  outLabel: string
): string {
  const speed = computeEffectiveSpeed(clip);
  const trimStart = Math.max(0, clip.inPoint);
  const trimEnd = Math.max(trimStart + 0.05, clip.outPoint);
  const filters: string[] = [];

  filters.push(
    `atrim=start=${trimStart.toFixed(3)}:end=${trimEnd.toFixed(3)},asetpts=PTS-STARTPTS`
  );

  if (clip.speedConfig?.reversed) {
    filters.push('areverse');
  }

  if (Math.abs(speed - 1) > 0.01) {
    filters.push(...buildAtempoChain(speed));
  }

  const vol = (clip.audio?.volume ?? 100) / 100;
  filters.push(`volume=${Math.max(0, vol).toFixed(3)}`);

  const fadeIn = clip.audio?.fadeInSec ?? 0;
  if (fadeIn > 0) {
    filters.push(`afade=t=in:st=0:d=${fadeIn.toFixed(2)}`);
  }

  const fadeOut = clip.audio?.fadeOutSec ?? 0;
  if (fadeOut > 0) {
    const startOut = Math.max(0, clip.duration - fadeOut);
    filters.push(`afade=t=out:st=${startOut.toFixed(2)}:d=${fadeOut.toFixed(2)}`);
  }

  return `[${inputIndex}:a]${filters.join(',')}[${outLabel}]`;
}

export function startFfmpegExport(
  project: ProjectState,
  options: ExportOptions,
  ffmpegBinary = 'ffmpeg'
): ExportHandle {
  const { width, height } = project.resolution;
  const fps = project.fps || 30;
  const totalDurationSec = computeProjectDurationSec(project);
  const outputDir = path.dirname(options.outputPath);
  fs.mkdirSync(outputDir, { recursive: true });

  const args: string[] = ['-y'];
  const filterGraph: string[] = [];

  args.push(
    '-f', 'lavfi',
    '-i', `color=c=black:s=${width}x${height}:r=${fps}:d=${totalDurationSec.toFixed(3)}`,
    '-f', 'lavfi',
    '-i', 'anullsrc=r=48000:cl=stereo'
  );

  let nextInputIdx = 2;
  let currentVideoLabel = 'vbase';
  filterGraph.push(`[0:v]format=rgba[${currentVideoLabel}]`);

  const dialogueLabels: string[] = [];
  const musicLabels: string[] = [];
  const sfxLabels: string[] = [];
  const visibleTracks: TimelineTrack[] = project.tracks.filter((t) => !t.hidden);

  for (const track of visibleTracks) {
    for (const clip of track.clips) {
      if (clip.type === 'text' || !clip.src) continue;

      // Always export from original clip.src, never clip.proxySrc
      args.push('-i', clip.src);
      const inputIdx = nextInputIdx++;

      const startSec = Math.max(0, clip.startTime);
      const offsetX = Math.round(width / 2 + (clip.transform?.x ?? 0));
      const offsetY = Math.round(height / 2 + (clip.transform?.y ?? 0));

      if (track.type === 'video' || track.type === 'effect') {
        const clipLabel = `v_${clip.id.replace(/[^a-zA-Z0-9_]/g, '_')}`;
        const nextVideoLabel = `vout_${inputIdx}`;
        filterGraph.push(
          buildVideoClipChain(clip, inputIdx, width, height, fps, clipLabel, options)
        );
        filterGraph.push(
          `[${currentVideoLabel}][${clipLabel}]overlay=x=${offsetX}-w/2:y=${offsetY}-h/2:eof_action=pass:enable='between(t,${startSec.toFixed(3)},${(startSec + clip.duration).toFixed(3)})'[${nextVideoLabel}]`
        );
        currentVideoLabel = nextVideoLabel;
      }

      if (!track.muted && (track.type === 'audio' || track.type === 'video')) {
        const audioLabel = `a_${clip.id.replace(/[^a-zA-Z0-9_]/g, '_')}`;
        const delayedLabel = `adel_${inputIdx}`;
        filterGraph.push(buildAudioClipChain(clip, inputIdx, audioLabel));
        const delayMs = Math.round(startSec * 1000);
        filterGraph.push(
          `[${audioLabel}]adelay=${delayMs}|${delayMs}[${delayedLabel}]`
        );

        const role = classifyAudioRole(track, clip);
        if (role === 'music') {
          musicLabels.push(`[${delayedLabel}]`);
        } else if (role === 'dialogue') {
          dialogueLabels.push(`[${delayedLabel}]`);
        } else {
          sfxLabels.push(`[${delayedLabel}]`);
        }
      }
    }
  }

  // Collect subtitle/text clips from visible text tracks and burn via .ass
  const subtitleClips: TimelineClip[] = visibleTracks
    .filter((t) => t.type === 'text')
    .flatMap((t) => t.clips)
    .filter((clip) => clip.type === 'text' && Boolean(clip.text?.content?.trim()));

  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const filterGraphPath = path.join(outputDir, `.ffmpeg_filter_${stamp}.txt`);
  let assFilePath: string | undefined;

  if (subtitleClips.length > 0) {
    assFilePath = path.join(outputDir, `.ffmpeg_subs_${stamp}.ass`);
    const primaryFont = subtitleClips[0]?.text?.fontFamily ?? 'Kantumruy Pro';
    const assContent = generateAssSubtitles(project, subtitleClips, {
      defaultFontName: 'Kantumruy Pro',
      karaokeMode: options.karaokeHighlight === false ? 'k' : 'kf',
    });
    fs.writeFileSync(assFilePath, `\uFEFF${assContent}`, 'utf8');

    const fontsDir = resolveFontDir(primaryFont, options.fontSearchDirs);
    const assFilterArg = buildAssFilterArg(assFilePath, fontsDir);
    const subOutLabel = 'vsub_final';
    filterGraph.push(`[${currentVideoLabel}]${assFilterArg}[${subOutLabel}]`);
    currentVideoLabel = subOutLabel;
  }

  const finalVideoLabel = 'vfinal';
  filterGraph.push(`[${currentVideoLabel}]format=yuv420p[${finalVideoLabel}]`);

  const allAudioLabels = [...dialogueLabels, ...musicLabels, ...sfxLabels];
  let finalAudioLabel = '1:a';
  const duckDb = Math.abs(options.duckMusicDb ?? 0);
  const canDuck =
    duckDb > 0.05 && dialogueLabels.length > 0 && musicLabels.length > 0;

  if (canDuck) {
    const speechBus = 'abus_speech';
    const musicBus = 'abus_music';
    const duckedMusicBus = 'abus_music_ducked';
    const mixInputs = [...dialogueLabels, duckedMusicBus ? `[${duckedMusicBus}]` : '', ...sfxLabels].filter(Boolean);

    filterGraph.push(
      dialogueLabels.length === 1
        ? `${dialogueLabels[0]}anull[${speechBus}]`
        : `${dialogueLabels.join('')}amix=inputs=${dialogueLabels.length}:duration=longest:dropout_transition=2[${speechBus}]`
    );

    filterGraph.push(
      musicLabels.length === 1
        ? `${musicLabels[0]}anull[${musicBus}]`
        : `${musicLabels.join('')}amix=inputs=${musicLabels.length}:duration=longest:dropout_transition=2[${musicBus}]`
    );

    filterGraph.push(
      buildSidechainDuckFilter(
        musicBus,
        speechBus,
        duckedMusicBus,
        duckDb,
        options.duckAttackMs ?? 25,
        options.duckReleaseMs ?? 350
      )
    );

    const busInputs = [`[${speechBus}]`, `[${duckedMusicBus}]`, ...sfxLabels];
    finalAudioLabel = 'afinal';
    filterGraph.push(
      `${busInputs.join('')}amix=inputs=${busInputs.length}:duration=longest:dropout_transition=2[${finalAudioLabel}]`
    );
  } else if (allAudioLabels.length > 0) {
    finalAudioLabel = 'afinal';
    filterGraph.push(
      `${allAudioLabels.join('')}amix=inputs=${allAudioLabels.length}:duration=longest:dropout_transition=2[${finalAudioLabel}]`
    );
  }

  fs.writeFileSync(filterGraphPath, filterGraph.join(';\n'), 'utf8');

  args.push(
    '-filter_complex_script', filterGraphPath,
    '-map', `[${finalVideoLabel}]`,
    '-map', allAudioLabels.length > 0 ? `[${finalAudioLabel}]` : '1:a',
    '-t', totalDurationSec.toFixed(3),
    '-c:v', 'libx264',
    '-preset', options.preset ?? 'veryfast',
    '-crf', String(options.crf ?? 18),
    '-c:a', 'aac',
    '-b:a', '192k',
    '-movflags', '+faststart',
    '-progress', 'pipe:1',
    '-nostats',
    options.outputPath
  );

  const proc: ChildProcessWithoutNullStreams = spawn(ffmpegBinary, args);
  let stderrTail = '';
  let latestFps = 0;

  const cleanupTemp = () => {
    for (const file of [filterGraphPath, assFilePath]) {
      if (file && fs.existsSync(file)) {
        try {
          fs.unlinkSync(file);
        } catch {
          // Ignore cleanup errors on locked temp files
        }
      }
    }
  };

  proc.stdout.on('data', (chunk: Buffer) => {
    const lines = chunk.toString('utf8').split(/\r?\n/);
    for (const line of lines) {
      const [k, v] = line.split('=');
      if (k === 'fps') latestFps = Number(v) || 0;
      if (k === 'out_time_ms') {
        const outTimeSec = (Number(v) || 0) / 1_000_000;
        const percent = Math.max(
          0,
          Math.min(100, (outTimeSec / totalDurationSec) * 100)
        );
        options.onProgress?.({ percent, outTimeSec, fps: latestFps });
      }
    }
  });

  proc.stderr.on('data', (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString('utf8')).slice(-4000);
  });

  const promise = new Promise<string>((resolve, reject) => {
    proc.on('error', (err) => {
      cleanupTemp();
      reject(err);
    });
    proc.on('close', (code) => {
      cleanupTemp();
      if (code === 0) {
        options.onProgress?.({
          percent: 100,
          outTimeSec: totalDurationSec,
          fps: latestFps,
        });
        resolve(options.outputPath);
      } else {
        reject(new Error(`FFmpeg exited with code ${code}: ${stderrTail}`));
      }
    });
  });

  return {
    promise,
    cancel: () => {
      if (!proc.killed) {
        proc.kill('SIGKILL');
      }
      cleanupTemp();
    },
  };
}