const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ffmpegBinary, background } = require('./tools.cjs');
const { detectDevice } = require('./deviceProfile.cjs');
const processControl = require('./processControl.cjs');
const { hasMask, keyFilters, maskExpression } = require('./compositing.ts');

const SIZES = { '720p': 720, '1080p': 1080, '1920p': 1920, '4K': 2160 };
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
const speedCurveOf = c => c.speedConfig?.mode === 'curve' ? c.speedConfig.points : c.speedMode === 'curve' && c.speedCurve?.points ? c.speedCurve.points.map((p,i)=>({x:i/3,y:p.y*10})) : null;
function curveRates(c, count = 24) {
  const points=(speedCurveOf(c)||[]).slice().sort((a,b)=>a.x-b.x);if(points.length<2)return null;
  const sample=t=>{const i=points.findIndex(p=>p.x>=t);if(i<=0)return points[0].y;if(i<0)return points.at(-1).y;const a=points[i-1],b=points[i];return a.y+(b.y-a.y)*(t-a.x)/Math.max(.0001,b.x-a.x);};
  return Array.from({length:count},(_,i)=>Math.max(.1,Math.min(10,(sample((i+.5)/count)+sample(i/count)+sample((i+1)/count))/3)));
}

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
  if (clips.some(c => c.type === 'text' && c.transform?.keyframes?.length)) found.push('keyframes on text');
  return found;
}

const lutFilter = file => `lut3d=file=${file}:interp=tetrahedral`;

/** The name of the baked LUT for a clip. A clip that has one must never export without it. */
function lutFileOf(clip, lutFiles) {
  if (!clip.lut) return null;
  const file = lutFiles?.[clip.id];
  if (!file) throw new Error(`The LUT "${clip.lut.name}" on "${clip.name}" was not loaded.`);
  return file;
}

function visualChain(c, size, { fps, into, out, effects, lut, id = 0 }) {
  const speed = speedOf(c);
  const curve = curveRates(c);
  const t = c.transform ?? {};
  const a = c.adjustments;
  const chain = c.freeze
    ? [`trim=start=${num(c.inPoint)}`, 'setpts=PTS-STARTPTS', 'trim=end_frame=1', `tpad=stop_mode=clone:stop_duration=${num(c.duration)}`, `fps=${fps}`, `trim=duration=${num(c.duration)}`]
    : curve ? [] : [`trim=start=${num(c.inPoint)}:duration=${num(c.duration * speed)}`, 'setpts=PTS-STARTPTS'];
  if (c.reversed && !c.freeze) chain.push('reverse', 'setpts=PTS-STARTPTS');
  if (!c.freeze && !curve) chain.push(`setpts=PTS/${num(speed)}`);
  if(curve)chain.push(`fps=${fps}`,`trim=duration=${num(c.duration)}`,'setpts=PTS-STARTPTS');
  if (t.keyframes?.length) chain.push(`fps=${fps}`);
  if (c.mirror) chain.push('hflip');
  if (c.blur > 0) chain.push(`gblur=sigma=${num(c.blur / 5)}`);
  if (a?.sharpen > 0) chain.push(`unsharp=5:5:${num(a.sharpen / 50)}`);
  if (a?.vignette > 0) chain.push(`vignette=angle=${num((a.vignette / 100) * 1.2)}`);
  const growing = animation(c, 'scale', 't');
  const scale = growing ? 1 : Math.max(0.05, t.scale ?? 1);
  chain.push(`scale=${even(size.width * scale)}:${even(size.height * scale)}:force_original_aspect_ratio=decrease`, 'setsar=1', 'format=rgba');
  // key, then grade, then mask: the order the preview draws them in
  if (c.chromaKey?.enabled) chain.push(...keyFilters(c.chromaKey));
  if (lut) chain.push('format=rgba', lutFilter(lut));
  if (a) {
    const grade = [`eq=brightness=${num((a.exposure ?? 0) / 200)}:contrast=${num(1 + (a.contrast ?? 0) / 100)}:saturation=${num(1 + (a.saturation ?? 0) / 100)}`];
    if (a.temperature || a.tint) grade.push(`colorbalance=rm=${num((a.temperature ?? 0) / 200)}:gm=${num((a.tint ?? 0) / 200)}:bm=${num(-(a.temperature ?? 0) / 200)}`);
    if (LOOKS[a.filter]) grade.push(LOOKS[a.filter]);
    // `eq` has no alpha, so transparency is set aside and put back
    chain.push(`format=rgba,split[grade${id}c][grade${id}a];[grade${id}a]alphaextract[grade${id}m];[grade${id}c]${grade.join(',')},format=gbrp[grade${id}g];[grade${id}g][grade${id}m]alphamerge`);
  }
  if (hasMask(c.mask)) {
    // the mask is worked out once from the first frame, at whatever size the picture has here
    chain.push(`format=rgba,split=3[mask${id}c][mask${id}a][mask${id}s];[mask${id}s]trim=end_frame=1,format=gray,geq=lum='${maskExpression(c.mask)}'[mask${id}m];[mask${id}a]alphaextract[mask${id}o];[mask${id}o][mask${id}m]blend=all_mode=multiply[mask${id}x];[mask${id}c][mask${id}x]alphamerge`);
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

function appendCurveVideo(filters, c, input, id) {
  const rates=curveRates(c);if(!rates)return null;let offset=0;const labels=[];const sources=rates.map((_,i)=>`vsrc${id}_${i}`);const outputDuration=c.duration/rates.length;
  filters.push(`[${input}:v]split=${rates.length}${sources.map(s=>`[${s}]`).join('')}`);
  rates.forEach((rate,i)=>{const label=`vc${id}_${i}`;labels.push(`[${label}]`);filters.push(`[${sources[i]}]trim=start=${num(c.inPoint+offset)}:duration=${num(outputDuration*rate)},setpts=(PTS-STARTPTS)/${num(rate)}[${label}]`);offset+=outputDuration*rate;});
  const out=`vcurve${id}`;filters.push(`${labels.join('')}concat=n=${rates.length}:v=1:a=0[${out}]`);return out;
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
  const curve=curveRates(c);
  const chain = curve ? [`atrim=duration=${num(c.duration)}`,'asetpts=PTS-STARTPTS'] : [`atrim=start=${num(c.inPoint)}:duration=${num(c.duration * speed)}`, 'asetpts=PTS-STARTPTS'];
  if (c.reversed) chain.push('areverse', 'asetpts=PTS-STARTPTS');
  if (speed !== 1 && !curve) chain.push(atempo(speed));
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

function appendAudioFilters(filters, c, input, index) {
  const rates=curveRates(c);let label=`${input}:a`;
  if(rates){let offset=0;const pieces=[];const outputDuration=c.duration/rates.length;const sources=rates.map((_,i)=>`asrc${index}_${i}`);filters.push(`[${input}:a]asplit=${rates.length}${sources.map(s=>`[${s}]`).join('')}`);rates.forEach((rate,i)=>{const part=`ac${index}_${i}`;pieces.push(`[${part}]`);filters.push(`[${sources[i]}]atrim=start=${num(c.inPoint+offset)}:duration=${num(outputDuration*rate)},asetpts=PTS-STARTPTS,${atempo(rate)}[${part}]`);offset+=outputDuration*rate;});label=`acurve${index}`;filters.push(`${pieces.join('')}concat=n=${rates.length}:v=0:a=1[${label}]`);}
  filters.push(`[${label}]${audioChain(c)}[sound${index}]`);
}

/**
 * 'music' is lowered while a 'voice' plays. The role chosen on the clip wins; without one, the track and clip names
 * decide, the same way as the VO / BGM / SFX badge (src/utils/audioRoleBadge.ts — a test keeps the two in step).
 */
function duckingRole(c, track = {}) {
  if (c.audioRole === 'music') return 'music';
  if (c.audioRole === 'dialogue' || c.audioRole === 'voice') return 'voice';
  if (c.audioRole) return 'other';
  if (c.cueId || c.id?.startsWith('vo-')) return 'voice';
  const names = `${track.name ?? ''} ${c.name ?? ''}`.toLowerCase();
  if (/bgm|music|accompaniment|instrumental/.test(names)) return 'music';
  if (/sfx|effect|foley/.test(names)) return 'other';
  return (track.type ?? c.type) === 'video' || c.type === 'video' || /voice|vocal/.test(names) ? 'voice' : 'other';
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
    const speed = options.preset === 'slow' ? 'p6' : 'p4';
    return ['-c:v', 'h264_nvenc', '-preset', speed, '-cq', String(crf)];
  }
  if (hwEncoder === 'h264_qsv') {
    return ['-c:v', 'h264_qsv', '-global_quality', String(crf)];
  }
  if (hwEncoder === 'h264_amf') {
    return ['-c:v', 'h264_amf', '-quality', 'balanced', '-qp_i', String(crf), '-qp_p', String(crf)];
  }
  return ['-c:v', 'libx264', '-preset', options.preset ?? 'medium', '-crf', String(crf), '-threads', '0'];
}

/** Containers that can carry transparency. */
const ALPHA = {
  prores: { pixels: 'yuva444p10le', video: ['-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le'], audio: ['-c:a', 'pcm_s16le'] },
  webm: { pixels: 'yuva420p', video: ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-auto-alt-ref', '0', '-row-mt', '1'], audio: ['-c:a', 'libopus', '-b:a', '160k'] },
};

/** `loudnorm` that reports the mix, or (given its measurements) brings it to the target. */
function loudnormFilter({ i, tp, lra = 11 }, measured) {
  const target = `loudnorm=I=${num(i)}:TP=${num(tp)}:LRA=${num(Math.min(50, Math.max(lra, measured?.lra ?? 0)))}`;
  if (!measured) return `${target}:print_format=json`;
  return `${target}:measured_I=${num(measured.integrated)}:measured_TP=${num(measured.truePeak)}:measured_LRA=${num(measured.lra)}:measured_thresh=${num(measured.threshold)}:offset=${num(measured.offset)}:linear=true,aresample=48000`;
}

/** Reads the report `loudnorm` prints. Null for a silent mix. */
function parseLoudness(log) {
  const found = /\{[^{}]*"input_i"[^{}]*\}/.exec(log);
  if (!found) throw new Error('FFmpeg did not report a loudness.');
  const data = JSON.parse(found[0]);
  const measured = {
    integrated: Number(data.input_i), truePeak: Number(data.input_tp), lra: Number(data.input_lra),
    threshold: Number(data.input_thresh), offset: Number(data.target_offset),
  };
  return Object.values(measured).every(Number.isFinite) ? measured : null;
}

/** Arguments that play only the timeline's sound into `loudnorm`; null when it has none. */
function needsSeparation(c, track) {
  return !c.audioRole && c.type !== 'audio' && duckingRole(c, track) === 'voice';
}

// Resolve audio independently of picture, for both loudness and final rendering.
function mixSource(c, project, options, hasAudio) {
  const track = trackOf(project, c);
  if (c.freeze || IMAGE.test(c.src) || track.muted) return null;
  const role = duckingRole(c, track);
  const stems = c.dialogueStems;
  if (c.dialogueMuted || (options.instrumentalOnly && stems && stems.source === c.src && !['music', 'sfx'].includes(c.audioRole))) {
    if (!stems?.music || stems.source !== c.src || !hasAudio(stems.music))
      throw new Error(`Missing instrumental stem for ${c.name}. Run dialogue separation again.`);
    return { src: stems.music, role: 'music' };
  }
  if (!hasAudio(c.src)) return null;
  if (options.instrumentalOnly) {
    if (needsSeparation(c, track) && c.volume !== 0) throw new Error('Separate dialogue before rendering mixed video.');
    if (role === 'voice') return null;
  }
  return { src: c.src, role };
}

function buildLoudnessArgs({ project, hasAudio, target, options = {} }) {
  const clips = usedClips(project).flatMap(c => {
    if (c.type === 'text' || c.type === 'effect') return [];
    const source = mixSource(c, project, options, hasAudio);
    return source ? [{ ...c, ...source }] : [];
  });
  if (!clips.length) return null;
  const duration = num(Math.max(0, ...usedClips(project).map(c => c.startTime + c.duration)));
  const inputs = clips.flatMap(c => ['-i', c.src]);
  const sounds = clips.map((c, i) => ({ label: `[sound${i}]`, role: c.role }));
  const filters = [];
  clips.forEach((c,i)=>appendAudioFilters(filters,c,i,i));
  filters.push(...mixSounds(sounds, project.autoDucking, duration),`[aout]${loudnormFilter(target)}[measured]`);
  return ['-hide_banner', '-nostats', ...inputs, '-filter_complex', filters.join(';'), '-map', '[measured]', '-f', 'null', '-'];
}

function buildExportArgs({ project, output, options = {}, hasAudio, subtitles, fontsDir, hwEncoder, lutFiles, loudness }) {
  const alpha = ALPHA[options.alpha];
  // without this `overlay` drops the transparency of the picture under it
  const keepAlpha = alpha ? ':format=auto' : '';
  const clips = usedClips(project);
  const duration = num(Math.max(0, ...clips.map(c => c.startTime + c.duration)));
  if (!duration) throw new Error('The timeline is empty.');

  const size = frameSize(options.resolution, options.aspectRatio);
  const fps = options.fps ?? 30;
  const k = size.height / (RATIOS[options.aspectRatio] < 1 ? 1920 : 1080);
  const inputs = [];
  const filters = [`color=c=black${alpha ? '@0' : ''}:s=${size.width}x${size.height}:r=${fps}:d=${duration}${alpha ? ',format=rgba' : ''}[base]`];
  const sounds = [];
  let canvas = 'base';
  let index = 0;

  for (const c of clips) {
    if (c.type === 'text' || c.type === 'effect') continue;
    const source = mixSource(c, project, options, hasAudio);
    if (c.type === 'audio' && !source) continue;
    const image = IMAGE.test(c.src);
    if (image) inputs.push('-loop', '1', '-t', String(num(c.inPoint + c.duration * speedOf(c))));
    inputs.push('-i', c.type === 'audio' ? source.src : c.src);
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
      const curved=appendCurveVideo(filters,c,index,index);
      filters.push(`${curved?`[${curved}]`:`[${index}:v]`}${visualChain(c, size, { fps, into, out, effects: own, lut: lutFileOf(c, lutFiles), id: index })}[layer${index}]`);
      filters.push(`[${canvas}][layer${index}]overlay=x='(W-w)/2+(${animation(c, 'x', local, k) ?? num((t.x ?? 0) * k)})${shakeX}${slide}':y='(H-h)/2+(${animation(c, 'y', local, k) ?? num((t.y ?? 0) * k)})${shakeY}':eof_action=pass${keepAlpha}:enable='between(t,${num(c.startTime)},${num(c.startTime + shownFor)})'[${next}]`);
      canvas = next;
    }
    if (source) {
      if (c.type !== 'audio' && source.src !== c.src) {
        inputs.push('-i', source.src);
        index++;
      }
      appendAudioFilters(filters,c,index,index);
      sounds.push({ label: `[sound${index}]`, role: source.role });
    }
    index++;
  }

  // effect clips work on the finished picture, below the captions
  clips.filter(c => c.type === 'effect').forEach((c, n) => {
    const local = `(t-${num(c.startTime)})`;
    const fx = buildFfmpegEffectFilters(effectsOf(c), { time: local, k, id: `adjust${n}` });
    const lut = lutFileOf(c, lutFiles);
    const changes = [...(lut ? [lutFilter(lut)] : []), ...fx.filters, ...fx.zoom];
    if (!changes.length && !fx.x.length) return;
    const during = `enable='between(t,${num(c.startTime)},${num(c.startTime + c.duration)})'`;
    const x = fx.x.map(e => `+${e}`).join('');
    const y = fx.y.map(e => `+${e}`).join('');
    filters.push(`[${canvas}]split[keep${n}][copy${n}]`);
    filters.push(`[copy${n}]${['format=rgba', ...changes].join(',')}[changed${n}]`);
    // black under the changed picture, so a shake does not show the unchanged one at the edges
    filters.push(`[keep${n}]drawbox=c=black${alpha ? '@0:replace=1' : ''}:t=fill:${during}[under${n}]`);
    filters.push(`[under${n}][changed${n}]overlay=x='if(between(t,${num(c.startTime)},${num(c.startTime + c.duration)}),(W-w)/2${x},0)':y='if(between(t,${num(c.startTime)},${num(c.startTime + c.duration)}),(H-h)/2${y},0)':eof_action=pass${keepAlpha}:${during}[adjusted${n}]`);
    canvas = `adjusted${n}`;
  });

  const escFonts = fontsDir ? String(fontsDir).replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'") : '';
  const assAlpha = alpha ? ':alpha=1' : '';
  const assFilter = subtitles ? (escFonts ? `ass=${subtitles}:fontsdir='${escFonts}'${assAlpha},` : `ass=${subtitles}${assAlpha},`) : '';
  // a vertical version of a wider timeline: the middle of the picture, with captions drawn on the cut frame
  const crop = options.crop === '9:16' && size.width > size.height * 9 / 16 ? `crop=${even(size.height * 9 / 16)}:${size.height},` : '';
  filters.push(`[${canvas}]${crop}${assFilter}format=${alpha?.pixels ?? 'yuv420p'}[vout]`);
  if (sounds.length) filters.push(...mixSounds(sounds, project.autoDucking, duration));

  let mixed = '[aout]';
  if (sounds.length && loudness?.measured) {
    filters.push(`[aout]${loudnormFilter(loudness, loudness.measured)}[mastered]`);
    mixed = '[mastered]';
  }
  const args = ['-y', ...inputs, '-filter_complex', filters.join(';'), '-map', '[vout]'];
  if (sounds.length) args.push('-map', mixed, ...(alpha?.audio ?? ['-c:a', 'aac', '-b:a', '192k']));
  const vArgs = alpha ? [...alpha.video, ...(options.alpha === 'webm' ? ['-crf', String(options.crf ?? 28)] : [])]
    : hwEncoder ? videoEncodeArgs(options, hwEncoder) : ['-c:v', 'libx264', '-preset', options.preset ?? 'medium', '-crf', String(options.crf ?? 23)];
  args.push(...vArgs, '-r', String(fps), '-t', String(duration), ...(options.alpha === 'webm' ? [] : ['-movflags', '+faststart']), '-progress', 'pipe:1', '-nostats', output);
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

const KHMER_FONTS = ['Khmer OS Siemreap', 'Khmer OS Muol Light', 'Battambang'];
const systemFontDirs = () => [
  process.env.SystemRoot && path.join(process.env.SystemRoot, 'Fonts'),
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Windows', 'Fonts'),
  '/Library/Fonts', path.join(os.homedir(), 'Library', 'Fonts'), '/usr/share/fonts', path.join(os.homedir(), '.fonts'),
].filter(Boolean);

/**
 * A Khmer font that is not there makes libass guess, and a guess can clip subscripts or show boxes. Such a font
 * is swapped for the bundled Kantumruy Pro. A family counts as present when a font file is named after it.
 */
function withAvailableFonts(ass, dirs) {
  const plain = (name) => name.toLowerCase().replace(/[^a-z0-9]/g, '');
  const files = dirs.flatMap((dir) => {
    try { return fs.readdirSync(dir, { recursive: true }).map((f) => plain(path.basename(String(f)))); } catch { return []; }
  });
  return KHMER_FONTS.filter((family) => !files.some((f) => f.startsWith(plain(family))))
    .reduce((text, family) => text.split(`\\fn${family}`).join('\\fnKantumruy Pro').split(`,${family},`).join(',Kantumruy Pro,'), ass);
}

/** Renders to a temporary file first, so a cancel or failure leaves `output` untouched. */
function exportTimeline({ project, output, options = {}, subtitles, luts, loudness }, onProgress = () => {}, ffmpeg = ffmpegBinary()) {
  let child;
  let cancelled = false;
  let separation;
  let paused = false;
  const stopIfCancelled = () => { if (cancelled) throw new Error('Export cancelled'); };
  const running = () => child && child.exitCode === null && child.pid;
  const started = spawned => {
    child = spawned;
    if (paused && spawned.pid) processControl.suspend(spawned.pid).catch(() => {});
    return spawned;
  };

  async function render() {
    const media = usedClips(project).filter(c => c.type !== 'text' && c.type !== 'effect');
    if (media.some(c => [c.src, c.dialogueStems?.music, c.dialogueStems?.vocals].some(file =>
      file && path.relative(path.resolve(file), path.resolve(output)) === '')))
      throw new Error('Choose a different export file to preserve the source and stems.');
    const missing = [...new Set(media.filter(c => !path.isAbsolute(c.src || '') || !fs.existsSync(c.src)).map(c => c.name))];
    if (missing.length) throw new Error(`Media files not found for: ${missing.join(', ')}`);

    const audio = new Set();
    for (const src of new Set(media.flatMap(c => [c.src, ...stemInputs(c, options)]))) {
      if (/Stream #.*Audio:/.test(await capture(ffmpeg, ['-hide_banner', '-i', src]))) audio.add(src);
    }
    if (subtitles && !/\sass\s/.test(await capture(ffmpeg, ['-hide_banner', '-filters']))) {
      throw new Error('This FFmpeg cannot draw text (it has no libass). Install one that can: brew install ffmpeg-full');
    }
    stopIfCancelled();

    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kdmv-export-'));
    const partial = `${output}.part${path.extname(output) || '.mp4'}`;
    try {
      if (options.instrumentalOnly) {
        const replacements = new Map();
        for (const c of media) {
          const track = trackOf(project, c);
          if (track.muted || c.freeze || c.volume === 0 || !audio.has(c.src) ||
              !needsSeparation(c, track) || c.dialogueStems?.source === c.src) continue;
          stopIfCancelled();
          if (!replacements.has(c.src)) {
            const cleanup = require('./audioCleanup.cjs');
            const python = await cleanup.pythonFor('stems');
            stopIfCancelled();
            separation = cleanup.run({ mode: 'stems', source: c.src, outDir: work }, undefined, { python, ffmpeg, spawn });
            const files = await separation.promise;
            const music = files.find(f => f.role === 'music').path;
            replacements.set(c.src, { source: c.src, music, vocals: files.find(f => f.role === 'vocals').path });
            audio.add(music);
          }
        }
        stopIfCancelled();
        project = { ...project, clips: project.clips.map(c =>
          replacements.has(c.src) && needsSeparation(c, trackOf(project, c))
            ? { ...c, dialogueStems: replacements.get(c.src) } : c) };
      }
      const bundledFonts = path.join(__dirname, '..', 'public', 'fonts');
      if (subtitles) fs.writeFileSync(path.join(work, 'captions.ass'), withAvailableFonts(subtitles, [bundledFonts, ...systemFontDirs()]), 'utf8');
      const fontsDir = fs.existsSync(bundledFonts) ? bundledFonts : undefined;
      const lutFiles = {};
      Object.entries(luts ?? {}).forEach(([clipId, text], i) => {
        fs.writeFileSync(path.join(work, `lut${i}.cube`), text, 'utf8');
        lutFiles[clipId] = `lut${i}.cube`;
      });
      let measured = null;
      const measureArgs = loudness && buildLoudnessArgs({ project, options, hasAudio: src => audio.has(src), target: loudness });
      if (measureArgs) measured = await measure(measureArgs);
      stopIfCancelled();
      const hwEncoder = options.hardwareAcceleration === false ? 'libx264' : (await detectDevice()).hwEncoder;
      stopIfCancelled();
      const encode = (encoder) => new Promise((resolve, reject) => {
        const { args, duration } = buildExportArgs({ project, output: partial, options, hasAudio: src => audio.has(src), subtitles: subtitles && 'captions.ass', fontsDir, hwEncoder: encoder, lutFiles, loudness: measured && { ...loudness, measured } });
        background(started(spawn(ffmpeg, args, { cwd: work })));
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
      try {
        await encode(hwEncoder);
      } catch (error) {
        // the graphics encoder can refuse a job (too many sessions, an old driver): do it on the processor
        if (cancelled || hwEncoder === 'libx264' || options.alpha) throw error;
        onProgress(0);
        await encode('libx264');
      }
      fs.renameSync(partial, output);
      onProgress(100);
    } finally {
      fs.rmSync(partial, { force: true });
      fs.rmSync(work, { recursive: true, force: true });
    }
  }

  /** The first of the two passes: how loud the mix is now. */
  function measure(args) {
    return new Promise((resolve, reject) => {
      const pass = started(spawn(ffmpeg, args));
      let log = '';
      pass.stderr.on('data', data => { log = (log + data).slice(-4000); });
      pass.on('error', reject);
      pass.on('close', code => {
        if (cancelled) return reject(new Error('Export cancelled'));
        if (code !== 0) return reject(new Error(`Loudness measurement failed: ${log.trim().split('\n').slice(-3).join(' ')}`));
        try { resolve(parseLoudness(log)); } catch (error) { reject(error); }
      });
    });
  }

  return {
    promise: render(),
    cancel: () => { cancelled = true; separation?.cancel(); child?.kill('SIGKILL'); },
    pause: async () => {
      paused = true;
      if (!running()) return;
      const target = child;
      await processControl.suspend(target.pid).catch(async error => {
        // it may simply have finished while we were reaching for it
        await new Promise(r => setTimeout(r, 200));
        if (target.exitCode === null) throw error;
      });
    },
    resume: async () => {
      paused = false;
      if (running()) await processControl.resume(child.pid);
    },
  };
}

/** How loud the timeline is now; null when it is silent. */
function stemInputs(c, options = {}) {
  const music = c.dialogueStems?.music;
  return (c.dialogueMuted || options.instrumentalOnly) && music && path.isAbsolute(music) ? [music] : [];
}

async function measureLoudness({ project, target }, ffmpeg = ffmpegBinary()) {
  const audio = new Set();
  for (const src of new Set(usedClips(project).filter(c => c.src).flatMap(c => [c.src, ...stemInputs(c)]))) {
    if (/Stream #.*Audio:/.test(await capture(ffmpeg, ['-hide_banner', '-i', src]))) audio.add(src);
  }
  const args = buildLoudnessArgs({ project, hasAudio: src => audio.has(src), target });
  return args ? parseLoudness(await capture(ffmpeg, args)) : null;
}

module.exports = { exportTimeline, buildExportArgs, buildLoudnessArgs, parseLoudness, measureLoudness, buildFfmpegEffectFilters, frameSize, unsupported, duckingRole, withAvailableFonts };
