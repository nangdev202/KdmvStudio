const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ffmpegBinary } = require('./tools.cjs');
const { getDeviceProfile } = require('./deviceProfile.cjs');

const SIZES = { '720p': 720, '1080p': 1080, '4K': 2160 };
const RATIOS = { '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:3': 4 / 3 };
const LOOKS = {
  Cinematic: 'eq=contrast=1.12:saturation=1.1',
  'Khmer Cinema': 'colorbalance=rs=0.08:gs=0.03:bs=-0.06,eq=contrast=1.18:saturation=1.22:brightness=0.02',
  'Warm Film': 'colorbalance=rs=0.12:gs=0.03:bs=-0.12,eq=saturation=1.2',
  'Teal & Orange': 'hue=h=18:s=1.35',
  'Cyber Neon': 'hue=h=-25:s=1.6,eq=contrast=1.22',
  'B&W': 'hue=s=0',
  Vintage: 'colorbalance=rs=0.18:gs=0.06:bs=-0.18,eq=contrast=0.92:saturation=0.8',
  Noir: 'hue=s=0,eq=contrast=1.35',
  Cool: 'colorbalance=rm=-0.08:bm=0.12,eq=brightness=0.02',
  Sunset: 'colorbalance=rm=0.18:gm=0.02:bm=-0.15,eq=saturation=1.3',
};

const even = n => Math.max(2, Math.round(n / 2) * 2);
const num = n => Number(n.toFixed(4));

function frameSize(resolution = '1080p', aspectRatio = '16:9') {
  const short = SIZES[resolution] ?? 1080;
  const ratio = RATIOS[aspectRatio] ?? RATIOS['16:9'];
  return ratio >= 1 ? { width: even(short * ratio), height: short } : { width: short, height: even(short / ratio) };
}

const speedOf = c => Math.max(0.1, Math.min(10, c.speed ?? c.speedConfig?.speed ?? 1));

function atempo(speed) {
  const steps = [];
  let rest = speed;
  while (rest > 2) { steps.push('atempo=2'); rest /= 2; }
  while (rest < 0.5) { steps.push('atempo=0.5'); rest /= 0.5; }
  steps.push(`atempo=${num(rest)}`);
  return steps.join(',');
}

function trackOf(project, clip) {
  return (project.tracks ?? []).find(t => t.id === clip.trackId) ?? {};
}

/** A linear animation between keyframes as an ffmpeg expression of `time`; null when the property is not animated. */
function animation(clip, property, time, factor = 1) {
  const points = (clip.transform?.keyframes ?? []).filter(k => k.property === property).sort((a, b) => a.time - b.time);
  if (!points.length) return null;
  const value = p => num(p.value * factor);
  let expression = `${value(points[points.length - 1])}`;
  for (let i = points.length - 2; i >= 0; i--) {
    const a = points[i];
    const b = points[i + 1];
    const span = Math.max(0.001, b.time - a.time);
    expression = `if(lt(${time},${num(b.time)}),${value(a)}+(${num(value(b) - value(a))})*(${time}-${num(a.time)})/${num(span)},${expression})`;
  }
  return `if(lt(${time},${num(points[0].time)}),${value(points[0])},${expression})`;
}

/** A clip's effects that are switched on. Older projects held a single `effect` name. */
function effectsOf(clip) {
  const list = clip.effects ?? (clip.effect && clip.effect !== 'none' ? [{ presetId: clip.effect, enabled: true, intensity: clip.effect === 'invert' ? 100 : 50, speed: 1 }] : []);
  return list.filter(e => e.enabled);
}

/**
 * FFmpeg filters for a list of effects, in the order given. `time` is the expression for seconds since the effect began
 * and `k` scales 1080p pixels to the output. `x` and `y` are offsets for the overlay that places the picture.
 * `id` keeps the graph labels apart. The preview's matching half is buildPreviewEffectStyle.
 */
function buildFfmpegEffectFilters(effects, { time = 't', k = 1, id = 'fx' } = {}) {
  const filters = [];
  const zoom = [];
  const x = [];
  const y = [];
  effects.forEach((e, n) => {
    if (e.enabled === false) return;
    const i = Math.max(0, Math.min(1, e.intensity / 100));
    const t = `(${time})*${num(e.speed || 1)}`;
    const label = `${id}_${n}`;
    const px = value => Math.round(value * k);
    const shift = (red, enable = '') => `rgbashift=rh=${-px(red)}:bh=${px(red)}${enable}`;
    const noise = strength => `noise=c0s=${Math.round(strength)}:c0f=t:c1s=${Math.round(strength)}:c1f=t:c2s=${Math.round(strength)}:c2f=t`;
    const brightness = expression => ['format=yuva444p', `hue=b='${expression}'`, 'format=gbrap'];
    // vignette has no alpha, so the alpha plane is set aside and put back
    const vignette = angle => `split[${label}a][${label}b];[${label}a]alphaextract[${label}m];[${label}b]vignette=angle=${num(angle)},format=gbrp[${label}v];[${label}v][${label}m]alphamerge`;
    if (i === 0) return;
    switch (e.presetId) {
      case 'shake':
        x.push(`${num(24 * i * k)}*sin(${t}*37)`);
        y.push(`${num(18 * i * k)}*cos(${t}*29)`);
        break;
      case 'zoom-pulse': {
        const grow = `(1+${num(0.2 * i)}*(0.5-0.5*cos(${t}*2*PI)))`;
        zoom.push(`scale=w='iw*${grow}':h='ih*${grow}':eval=frame`);
        break;
      }
      case 'soft-blur': filters.push(`gblur=sigma=${num(20 * i * k)}`); break;
      case 'grain': filters.push(noise(40 * i)); break;
      case 'old-film': {
        const mix = (identity, sepia) => num(identity * (1 - i) + sepia * i);
        filters.push(`colorchannelmixer=rr=${mix(1, 0.393)}:rg=${mix(0, 0.769)}:rb=${mix(0, 0.189)}:gr=${mix(0, 0.349)}:gg=${mix(1, 0.686)}:gb=${mix(0, 0.168)}:br=${mix(0, 0.272)}:bg=${mix(0, 0.534)}:bb=${mix(1, 0.131)}`,
          ...brightness(`${num(0.4 * i)}*sin(${t}*25)`), noise(20 * i), vignette(i * 1.2));
        break;
      }
      case 'vhs':
        filters.push('format=yuva444p', `hue=s=${num(1 - 0.3 * i)}`, 'format=gbrap', shift(8 * i), noise(24 * i),
          `drawgrid=x=-2:width=iw+4:height=${Math.max(3, px(4))}:thickness=${Math.max(1, px(1))}:color=black@${num(0.5 * i)}`);
        break;
      case 'soft-glow':
        filters.push(`split[${label}a][${label}b];[${label}b]gblur=sigma=${num(18 * k)}[${label}g];[${label}a][${label}g]blend=c0_mode=screen:c1_mode=screen:c2_mode=screen:c0_opacity=${num(0.6 * i)}:c1_opacity=${num(0.6 * i)}:c2_opacity=${num(0.6 * i)}`);
        break;
      case 'flash': filters.push(...brightness(`min(10,${num(7 * i)}*pow(max(0,sin(${t}*2*PI)),8))`)); break;
      case 'tint': {
        const a = num(0.6 * i);
        const hex = /^#[0-9a-f]{6}$/i.test(e.color) ? e.color : '#00C4CC';
        const [r, g, b] = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16));
        filters.push(`lutrgb=r='val*${num(1 - a)}+${num(r * a)}':g='val*${num(1 - a)}+${num(g * a)}':b='val*${num(1 - a)}+${num(b * a)}'`);
        break;
      }
      case 'glitch': filters.push(shift(24 * i, `:enable='lt(mod(${t},0.6),0.15)'`)); break;
      case 'rgb-split': filters.push(shift(20 * i)); break;
      case 'invert': filters.push(`lutrgb=r='val+(255-2*val)*${num(i)}':g='val+(255-2*val)*${num(i)}':b='val+(255-2*val)*${num(i)}'`); break;
    }
  });
  // `zoom` changes the frame size, so it goes after every conversion: a later one would scale the picture back
  return { filters: filters.length ? ['format=gbrap', ...filters, 'format=rgba'] : [], zoom, x, y };
}

/** Clips that reach the output, bottom layer first. */
function usedClips(project) {
  const layer = c => (c.type === 'overlay' ? 1 : 0);
  return project.clips
    .filter(c => c.duration > 0)
    .filter(c => (c.type === 'audio' ? !trackOf(project, c).muted : !trackOf(project, c).hidden))
    .sort((a, b) => layer(a) - layer(b) || a.startTime - b.startTime);
}

const touching = (a, b) => Math.abs(a.startTime + a.duration - b.startTime) < 0.1;

/** The transition leading into `clip`, if the export can draw it. */
function transitionInto(clips, clip) {
  for (const t of clip.transitions ?? []) {
    if (t.clipBId !== clip.id || !['Fade', 'Dissolve', 'Slide', 'Zoom', 'Wipe Left', 'Wipe Right', 'Flash'].includes(t.type)) continue;
    const from = clips.find(c => c.id === t.clipAId);
    if (from && touching(from, clip)) return { type: t.type, from: from.id, seconds: num(Math.min(t.durationSec, from.duration, clip.duration)) };
  }
  return null;
}

/** Effects the preview shows that the exporter does not render yet. */
function unsupported(project) {
  const clips = usedClips(project);
  const found = [];
  if (clips.some(c => c.speedMode === 'curve' || c.speedConfig?.mode === 'curve')) found.push('speed curves');
  if (clips.some(c => c.type === 'text' && c.transform?.keyframes?.length)) found.push('keyframes on text');
  if (clips.some(c => c.mask && c.mask.shape !== 'none')) found.push('masks');
  return found;
}

function visualChain(c, size, { fps, into, out, effects }) {
  const speed = speedOf(c);
  const t = c.transform ?? {};
  const a = c.adjustments;
  const chain = c.freeze
    ? [`trim=start=${num(c.inPoint)}`, 'setpts=PTS-STARTPTS', 'trim=end_frame=1', `tpad=stop_mode=clone:stop_duration=${num(c.duration)}`, `fps=${fps}`, `trim=duration=${num(c.duration)}`]
    : [`trim=start=${num(c.inPoint)}:duration=${num(c.duration * speed)}`, 'setpts=PTS-STARTPTS'];
  if (c.reversed && !c.freeze) chain.push('reverse', 'setpts=PTS-STARTPTS');
  if (!c.freeze) chain.push(`setpts=PTS/${num(speed)}`);
  if (t.keyframes?.length) chain.push(`fps=${fps}`);
  if (c.mirror) chain.push('hflip');
  if (c.blur > 0) chain.push(`gblur=sigma=${num(c.blur / 5)}`);
  if (a?.sharpen > 0) chain.push(`unsharp=5:5:${num(a.sharpen / 50)}`);
  if (a?.vignette > 0) chain.push(`vignette=angle=${num((a.vignette / 100) * 1.2)}`);
  const growing = animation(c, 'scale', 't');
  const scale = growing ? 1 : Math.max(0.05, t.scale ?? 1);
  chain.push(`scale=${even(size.width * scale)}:${even(size.height * scale)}:force_original_aspect_ratio=decrease`, 'setsar=1', 'format=rgba');
  if (c.chromaKey?.enabled) {
    const k = c.chromaKey;
    chain.push(`chromakey=color=0x${k.color.replace('#', '')}:similarity=${num(Math.max(0.01, Math.min(1, k.similarity)))}:blend=${num(k.smoothness)}`);
  }
  if (a) {
    chain.push(`eq=brightness=${num((a.exposure ?? 0) / 200)}:contrast=${num(1 + (a.contrast ?? 0) / 100)}:saturation=${num(1 + (a.saturation ?? 0) / 100)}`);
    if (a.temperature || a.tint) chain.push(`colorbalance=rm=${num((a.temperature ?? 0) / 200)}:gm=${num((a.tint ?? 0) / 200)}:bm=${num(-(a.temperature ?? 0) / 200)}`);
    if (LOOKS[a.filter]) chain.push(LOOKS[a.filter]);
  }
  chain.push('format=rgba', ...effects.filters);
  const turning = animation(c, 'rotation', 't');
  if (turning) chain.push(`rotate=a='(${turning})*PI/180':ow='hypot(iw,ih)':oh=ow:c=none`);
  else if (t.rotation) chain.push(`rotate=${num(t.rotation)}*PI/180:ow=rotw(${num(t.rotation)}*PI/180):oh=roth(${num(t.rotation)}*PI/180):c=none`);
  const fading = animation(c, 'opacity', 'T');
  if (fading) chain.push(`geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*clip(${fading},0,1)'`);
  else if ((t.opacity ?? 1) < 1) chain.push(`colorchannelmixer=aa=${num(Math.max(0, t.opacity))}`);
  if (growing) chain.push(`scale=w='max(2,iw*(${growing}))':h='max(2,ih*(${growing}))':eval=frame`);
  chain.push(...effects.zoom);
  // hold the last frame while the next clip dissolves or slides over it
  if (out && out.type !== 'Fade') chain.push(`fps=${fps}`, `tpad=stop_mode=clone:stop_duration=${out.seconds}`);
  chain.push(`setpts=PTS+${num(c.startTime)}/TB`);
  if (into?.type === 'Dissolve' || into?.type === 'Zoom' || into?.type === 'Flash') chain.push(`fade=t=in:st=${num(c.startTime)}:d=${into.seconds}:alpha=1`);
  if (into?.type === 'Fade') chain.push(`fade=t=in:st=${num(c.startTime)}:d=${num(into.seconds / 2)}:alpha=1`);
  if (into?.type === 'Flash') chain.push(`eq=brightness='if(between(t,${num(c.startTime)},${num(c.startTime + into.seconds)}),0.5*(1-(t-${num(c.startTime)})/${into.seconds}),0)':eval=frame`);
  if (out?.type === 'Fade') chain.push(`fade=t=out:st=${num(c.startTime + c.duration - out.seconds / 2)}:d=${num(out.seconds / 2)}:alpha=1`);
  return chain.join(',');
}

function voiceEffectFilters(effect) {
  switch (effect) {
    case 'deep': return ['aresample=48000', `asetrate=${Math.round(48000 * 2 ** (-4 / 12))}`, 'aresample=48000', atempo(1 / 2 ** (-4 / 12))];
    case 'chipmunk': return ['aresample=48000', `asetrate=${Math.round(48000 * 2 ** (6 / 12))}`, 'aresample=48000', atempo(1 / 2 ** (6 / 12))];
    case 'robot': return ['aecho=0.8:0.88:12:0.5'];
    case 'echo': return ['aecho=0.8:0.85:180|360:0.4|0.25'];
    case 'megaphone': return ['highpass=f=450', 'lowpass=f=3200', 'acompressor=threshold=0.05:ratio=6'];
    case 'studio': return ['highpass=f=80', 'equalizer=f=200:t=q:w=1:g=3', 'equalizer=f=4500:t=q:w=1.2:g=2.5', 'acompressor=threshold=0.1:ratio=3'];
    default: return [];
  }
}

function audioChain(c) {
  const speed = speedOf(c);
  const chain = [`atrim=start=${num(c.inPoint)}:duration=${num(c.duration * speed)}`, 'asetpts=PTS-STARTPTS'];
  if (c.reversed) chain.push('areverse', 'asetpts=PTS-STARTPTS');
  if (speed !== 1) chain.push(atempo(speed));
  if (c.denoise) chain.push('afftdn=nf=-25');
  if (c.voiceEffect && c.voiceEffect !== 'none') chain.push(...voiceEffectFilters(c.voiceEffect));
  if (c.pitch) {
    const ratio = 2 ** (c.pitch / 12);
    chain.push('aresample=48000', `asetrate=${Math.round(48000 * ratio)}`, 'aresample=48000', atempo(1 / ratio));
  }
  if (c.normalizeAudio) chain.push('loudnorm=I=-16:TP=-1.5:LRA=11');
  chain.push(`volume=${num(Math.max(0, c.volume ?? 1))}`);
  if (c.fadeIn > 0) chain.push(`afade=t=in:st=0:d=${num(c.fadeIn)}`);
  if (c.fadeOut > 0) chain.push(`afade=t=out:st=${num(Math.max(0, c.duration - c.fadeOut))}:d=${num(c.fadeOut)}`);
  chain.push('aformat=sample_rates=48000:channel_layouts=stereo', `adelay=${Math.round(c.startTime * 1000)}:all=1`);
  return chain.join(',');
}

/** 'music' is lowered while a 'voice' plays. A video's own sound counts as speech unless it was given another role. */
function duckingRole(c) {
  if (c.audioRole === 'music') return 'music';
  if (c.audioRole === 'dialogue' || c.audioRole === 'voice' || (!c.audioRole && c.type !== 'audio')) return 'voice';
  return 'other';
}

/** Mixes the clip sounds into [aout]; with auto ducking on, the speech drives a compressor on the music. */
function mixSounds(sounds, ducking, duration) {
  const mix = (list, out) => `${list.map(s => s.label).join('')}amix=inputs=${list.length}:duration=longest:normalize=0,apad,atrim=duration=${duration}${out}`;
  const music = sounds.filter(s => s.role === 'music');
  const voice = sounds.filter(s => s.role === 'voice');
  if (!ducking?.enabled || !music.length || !voice.length) return [mix(sounds, '[aout]')];
  const depth = Math.max(1, Math.min(15, Math.abs(ducking.duckDb ?? 12)));
  const ratio = num(Math.min(20, 16 / (16 - depth)));
  const attack = Math.max(1, Math.min(2000, ducking.attackMs ?? 25));
  const release = Math.max(1, Math.min(9000, ducking.releaseMs ?? 350));
  return [
    mix(music, '[musicbus]'),
    mix(voice, ',asplit[voicekey][voicebus]'),
    `[musicbus][voicekey]sidechaincompress=threshold=0.02:ratio=${ratio}:attack=${attack}:release=${release}[ducked]`,
    mix([{ label: '[ducked]' }, { label: '[voicebus]' }, ...sounds.filter(s => s.role === 'other')], '[aout]'),
  ];
}

const IMAGE = /\.(png|jpe?g|webp|bmp)$/i;

/**
 * `hasAudio(src)` says whether a file carries sound. `subtitles` is the name of
 * an .ass file in ffmpeg's working directory.
 */
function videoEncodeArgs(options = {}, hwEncoder = 'libx264') {
  const crf = Number(options.crf ?? 23);
  if (hwEncoder === 'h264_videotoolbox') {
    // Map CRF (16..32, lower=better) to VideoToolbox q:v (85..45, higher=better)
    const qv = Math.max(40, Math.min(90, Math.round(112 - crf * 2.1)));
    return ['-c:v', 'h264_videotoolbox', '-q:v', String(qv), '-allow_sw', '1', '-realtime', '0'];
  }
  if (hwEncoder === 'h264_nvenc') {
    return ['-c:v', 'h264_nvenc', '-preset', 'p4', '-cq', String(crf)];
  }
  if (hwEncoder === 'h264_qsv') {
    return ['-c:v', 'h264_qsv', '-global_quality', String(crf)];
  }
  if (hwEncoder === 'h264_amf') {
    return ['-c:v', 'h264_amf', '-quality', 'balanced', '-qp_i', String(crf), '-qp_p', String(crf)];
  }
  return ['-c:v', 'libx264', '-preset', options.preset ?? 'medium', '-crf', String(crf), '-threads', '0'];
}

function buildExportArgs({ project, output, options = {}, hasAudio, subtitles, fontsDir, hwEncoder }) {
  const clips = usedClips(project);
  const duration = num(Math.max(0, ...clips.map(c => c.startTime + c.duration)));
  if (!duration) throw new Error('The timeline is empty.');

  const size = frameSize(options.resolution, options.aspectRatio);
  const fps = options.fps ?? 30;
  const k = size.height / (RATIOS[options.aspectRatio] < 1 ? 1920 : 1080);
  const inputs = [];
  const filters = [`color=c=black:s=${size.width}x${size.height}:r=${fps}:d=${duration}[base]`];
  const sounds = [];
  let canvas = 'base';
  let index = 0;

  for (const c of clips) {
    if (c.type === 'text' || c.type === 'effect') continue;
    const image = IMAGE.test(c.src);
    if (image) inputs.push('-loop', '1', '-t', String(num(c.inPoint + c.duration * speedOf(c))));
    inputs.push('-i', c.src);
    if (c.type !== 'audio') {
      const t = c.transform ?? {};
      const next = `canvas${index}`;
      const local = `(t-${num(c.startTime)})`;
      const fx = buildFfmpegEffectFilters(effectsOf(c), { time: local, k, id: `clip${index}` });
      // inside the clip's own chain time starts at zero; the overlay runs on timeline time
      const own = buildFfmpegEffectFilters(effectsOf(c), { time: 't', k, id: `clip${index}` });
      const shakeX = fx.x.map(e => `+${e}`).join('');
      const shakeY = fx.y.map(e => `+${e}`).join('');
      const into = transitionInto(clips, c);
      const out = clips.map(other => transitionInto(clips, other)).find(found => found?.from === c.id);
      const shownFor = c.duration + (out && out.type !== 'Fade' ? out.seconds : 0);
      const slide = into?.type === 'Slide' || into?.type === 'Wipe Left'
        ? `+W*(1-min(max((t-${num(c.startTime)})/${into.seconds},0),1))`
        : into?.type === 'Wipe Right'
        ? `-W*(1-min(max((t-${num(c.startTime)})/${into.seconds},0),1))`
        : '';
      filters.push(`[${index}:v]${visualChain(c, size, { fps, into, out, effects: own })}[layer${index}]`);
      filters.push(`[${canvas}][layer${index}]overlay=x='(W-w)/2+(${animation(c, 'x', local, k) ?? num((t.x ?? 0) * k)})${shakeX}${slide}':y='(H-h)/2+(${animation(c, 'y', local, k) ?? num((t.y ?? 0) * k)})${shakeY}':eof_action=pass:enable='between(t,${num(c.startTime)},${num(c.startTime + shownFor)})'[${next}]`);
      canvas = next;
    }
    if (!image && !c.freeze && !trackOf(project, c).muted && hasAudio(c.src)) {
      filters.push(`[${index}:a]${audioChain(c)}[sound${index}]`);
      sounds.push({ label: `[sound${index}]`, role: duckingRole(c) });
    }
    index++;
  }

  // effect clips work on the finished picture, below the captions
  clips.filter(c => c.type === 'effect').forEach((c, n) => {
    const local = `(t-${num(c.startTime)})`;
    const fx = buildFfmpegEffectFilters(effectsOf(c), { time: local, k, id: `adjust${n}` });
    const changes = [...fx.filters, ...fx.zoom];
    if (!changes.length && !fx.x.length) return;
    const during = `enable='between(t,${num(c.startTime)},${num(c.startTime + c.duration)})'`;
    const x = fx.x.map(e => `+${e}`).join('');
    const y = fx.y.map(e => `+${e}`).join('');
    filters.push(`[${canvas}]split[keep${n}][copy${n}]`);
    filters.push(`[copy${n}]${['format=rgba', ...changes].join(',')}[changed${n}]`);
    // black under the changed picture, so a shake does not show the unchanged one at the edges
    filters.push(`[keep${n}]drawbox=c=black:t=fill:${during}[under${n}]`);
    filters.push(`[under${n}][changed${n}]overlay=x='if(between(t,${num(c.startTime)},${num(c.startTime + c.duration)}),(W-w)/2${x},0)':y='if(between(t,${num(c.startTime)},${num(c.startTime + c.duration)}),(H-h)/2${y},0)':eof_action=pass:${during}[adjusted${n}]`);
    canvas = `adjusted${n}`;
  });

  const escFonts = fontsDir ? String(fontsDir).replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'") : '';
  const assFilter = subtitles ? (escFonts ? `ass=${subtitles}:fontsdir='${escFonts}',` : `ass=${subtitles},`) : '';
  filters.push(`[${canvas}]${assFilter}format=yuv420p[vout]`);
  if (sounds.length) filters.push(...mixSounds(sounds, project.autoDucking, duration));

  const args = ['-y', ...inputs, '-filter_complex', filters.join(';'), '-map', '[vout]'];
  if (sounds.length) args.push('-map', '[aout]', '-c:a', 'aac', '-b:a', '192k');
  const vArgs = hwEncoder ? videoEncodeArgs(options, hwEncoder) : ['-c:v', 'libx264', '-preset', options.preset ?? 'medium', '-crf', String(options.crf ?? 23)];
  args.push(...vArgs, '-r', String(fps), '-t', String(duration), '-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', output);
  return { args, duration };
}

function capture(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args);
    let text = '';
    child.stdout.on('data', d => { text += d; });
    child.stderr.on('data', d => { text += d; });
    child.on('error', error => reject(error.code === 'ENOENT'
      ? new Error('FFmpeg is not installed. Install it with: brew install ffmpeg')
      : error));
    child.on('close', () => resolve(text));
  });
}

/** Renders to a temporary file first, so a cancel or failure leaves `output` untouched. */
function exportTimeline({ project, output, options = {}, subtitles }, onProgress = () => {}, ffmpeg = ffmpegBinary()) {
  let child;
  let cancelled = false;
  const stopIfCancelled = () => { if (cancelled) throw new Error('Export cancelled'); };

  async function render() {
    const media = usedClips(project).filter(c => c.type !== 'text' && c.type !== 'effect');
    const missing = [...new Set(media.filter(c => !path.isAbsolute(c.src || '') || !fs.existsSync(c.src)).map(c => c.name))];
    if (missing.length) throw new Error(`Media files not found for: ${missing.join(', ')}`);

    const audio = new Set();
    for (const src of new Set(media.map(c => c.src))) {
      if (/Stream #.*Audio:/.test(await capture(ffmpeg, ['-hide_banner', '-i', src]))) audio.add(src);
    }
    if (subtitles && !/\sass\s/.test(await capture(ffmpeg, ['-hide_banner', '-filters']))) {
      throw new Error('This FFmpeg cannot draw text (it has no libass). Install one that can: brew install ffmpeg-full');
    }
    stopIfCancelled();

    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kdmv-export-'));
    const partial = `${output}.part.mp4`;
    try {
      if (subtitles) fs.writeFileSync(path.join(work, 'captions.ass'), subtitles, 'utf8');
      const bundledFonts = path.join(__dirname, '..', 'public', 'fonts');
      const fontsDir = fs.existsSync(bundledFonts) ? bundledFonts : undefined;
      const profile = getDeviceProfile();
      const hwEncoder = options.hardwareAcceleration === false ? 'libx264' : profile.hwEncoder;
      const { args, duration } = buildExportArgs({ project, output: partial, options, hasAudio: src => audio.has(src), subtitles: subtitles && 'captions.ass', fontsDir, hwEncoder });
      await new Promise((resolve, reject) => {
        child = spawn(ffmpeg, args, { cwd: work });
        let buffer = '';
        let log = '';
        child.stdout.on('data', data => {
          const lines = (buffer + data).split(/\r?\n/);
          buffer = lines.pop();
          for (const line of lines) {
            const [key, value] = line.split('=');
            if (key === 'out_time_us' && Number(value) >= 0) onProgress(Math.min(99, Number(value) / (duration * 10000)));
          }
        });
        child.stderr.on('data', data => { log = (log + data).slice(-2000); });
        child.on('error', reject);
        child.on('close', code => (code === 0 && !cancelled
          ? resolve()
          : reject(new Error(cancelled ? 'Export cancelled' : `FFmpeg failed: ${log.trim().split('\n').slice(-3).join(' ')}`))));
      });
      fs.renameSync(partial, output);
      onProgress(100);
    } finally {
      fs.rmSync(partial, { force: true });
      fs.rmSync(work, { recursive: true, force: true });
    }
  }

  return {
    promise: render(),
    cancel: () => { cancelled = true; child?.kill('SIGKILL'); },
  };
}

module.exports = { exportTimeline, buildExportArgs, buildFfmpegEffectFilters, frameSize, unsupported };
