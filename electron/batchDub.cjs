// Dubs several videos one after another: transcribe, translate, voice, export.
// It runs the same worker actions as the Translator panel, without touching the open project.
const path = require('path');

const STYLE = { 'voxcpm2-male': 'A clear, natural male narrator voice', 'voxcpm2-female': 'A clear, warm female narrator voice' };

const DEFAULT_SLOTS = {
  male: { edge: 'km-KH-PisethNeural', pitch: '+0Hz', style: 'A young adult man, clear natural voice' },
  female: { edge: 'km-KH-SreymomNeural', pitch: '+0Hz', style: 'A young adult woman, clear warm voice' },
  child: { edge: 'km-KH-SreymomNeural', pitch: '+24Hz', style: 'A young child, bright cheerful high-pitched voice' },
  male2: { edge: 'km-KH-PisethNeural', pitch: '-14Hz', style: 'An elderly man, deep slow weathered voice' },
  female2: { edge: 'km-KH-SreymomNeural', pitch: '-14Hz', style: 'A middle-aged woman, low mature voice' },
};

function buildBatchVoices(provider, config = {}) {
  const refs = config.voiceRefs || {};
  const changes = config.voiceProfiles || {};
  const out = {};
  for (const [id, base] of Object.entries(DEFAULT_SLOTS)) {
    const own = changes[id] || {};
    out[id] = {
      voice: provider === 'edge_tts' ? (own.edge || base.edge) : `voxcpm2-${id}`,
      pitch: own.pitch || base.pitch,
      stylePrompt: (own.style && own.style.trim()) || base.style,
      refWav: refs[id] || '',
    };
  }
  return out;
}

function applyBatchCharacterOverrides(segments, overrides = {}) {
  if (!overrides || !Object.keys(overrides).length) return segments;
  return segments.map((s) => {
    const ov = s.speakerId && overrides[s.speakerId];
    if (!ov) return s;
    const slot = ov.slot || (ov.gender === 'female' ? 'female' : ov.gender === 'child' ? 'child' : ov.gender === 'male' ? 'male' : s.speaker);
    return { ...s, ...(ov.gender ? { gender: ov.gender } : {}), ...(slot ? { speaker: slot } : {}) };
  });
}

const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

/**
 * Character numbers are only the order voices were first heard, and may have been corrected by hand, so lines are
 * matched to the reviewed characters by when they are spoken.
 */
function bindCharacters(segments, characters = [], file) {
  const own = characters.filter((c) => c.sourceVideo && samePath(c.sourceVideo, file));
  if (!own.length) return { segments, voices: [] };
  const overlap = (s, spans) => spans.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(b, s.endSec) - Math.max(a, s.startSec)), 0);
  const bound = segments.map((s) => {
    let best = null;
    let most = 0;
    for (const c of own) {
      const shared = overlap(s, c.spans);
      if (shared > most) { most = shared; best = c; }
    }
    return { ...s, speakerId: best?.speakerId };
  });
  return { segments: bound, voices: own };
}

/** `<folder>/<name>_khmer_dub.mp4`, numbered when that file is already there. */
function outputFor(folder, source, exists) {
  const stem = path.basename(source, path.extname(source));
  for (let n = 1; ; n++) {
    const file = path.join(folder, `${stem}_khmer_dub${n > 1 ? `_${n}` : ''}.mp4`);
    if (!exists(file)) return file;
  }
}

function createBatchDub({ run, cancelRun, translate, hasGeminiKey, stems, loadConfig, voiceSettings, exists, onState }) {
  let state = { running: false, folder: '', items: [] };
  let cancelled = false;
  let stopCurrent = () => {};
  let characterVoices = [];

  const publish = () => onState(state);
  const patch = (index, change) => {
    state = { ...state, items: state.items.map((item, i) => (i === index ? { ...item, ...change } : item)) };
    publish();
  };
  const check = (result) => {
    if (cancelled || result?.canceled) throw new Error('Cancelled');
    return result;
  };

  async function dubOne(index) {
    const file = state.items[index].path;
    const config = loadConfig();
    const step = (name) => {
      if (cancelled) throw new Error('Cancelled');
      patch(index, { status: 'working', step: name, percent: 0 });
    };
    // results that only arrive as events are collected here
    let segments = [];
    const listen = (evt) => {
      if (evt.type === 'progress') patch(index, { percent: evt.percent });
      else if (evt.type === 'batch') {
        const text = new Map(evt.updates.map((u) => [u.index, u.khmerText]));
        segments = segments.map((s) => (text.has(s.index) ? { ...s, khmerText: text.get(s.index) } : s));
      } else if (evt.type === 'speakers_detected' && Array.isArray(evt.speakers)) {
        const spMap = new Map(evt.speakers.map((u) => [u.index, u]));
        segments = segments.map((s) => (spMap.has(s.index) ? { ...s, ...spMap.get(s.index) } : s));
      } else if (evt.type === 'segment_dubbed') {
        segments = segments.map((s) => (s.index === evt.index ? { ...s, audioPath: evt.audioPath || null, status: evt.status } : s));
      }
    };
    const action = async (name, payload) => check(await run(name, payload, listen));

    step('Reading the video');
    const video = await action('probe', { filePath: file });

    let backgroundAudioPath = null;
    let vocalsAudioPath = null;
    if (config.keepBackground || config.vocalIsolation === 'always') {
      step('Removing the original voices');
      const job = stems(file, (percent) => patch(index, { percent }));
      stopCurrent = job.cancel;
      const files = await job.promise;
      vocalsAudioPath = files.find((f) => f.role === 'vocals')?.path ?? null;
      backgroundAudioPath = files.find((f) => f.role === 'music')?.path ?? null;
      if (config.keepBackground && !backgroundAudioPath) throw new Error('The original voices could not be removed.');
    }

    step('Transcribing');
    const transcribePayload = {
      videoPath: file,
      modelSize: config.asrModel || 'large-v3',
      sourceLanguage: config.sourceLanguage || 'auto',
      ...(vocalsAudioPath ? { audioPath: vocalsAudioPath } : {}),
      ...(config.readScreenText !== undefined ? { readScreenText: config.readScreenText } : {}),
      ...(config.highRecall !== undefined ? { highRecall: Boolean(config.highRecall) } : {}),
      ...(config.vocalIsolation ? { vocalIsolation: config.vocalIsolation } : {}),
    };
    const heard = await action('transcribe', transcribePayload);
    segments = applyBatchCharacterOverrides(heard.segments ?? [], config.characterOverrides);
    if (!segments.length) throw new Error('No speech was found.');

    step('Translating');
    if (hasGeminiKey()) {
      await action('translate', { segments, model: config.geminiModel, batchSize: config.batchSize });
    } else {
      const controller = new AbortController();
      stopCurrent = () => controller.abort();
      const result = check(await translate(segments.map((s) => ({ id: String(s.index), text: s.originalText })), controller.signal));
      if (!result.ok) throw new Error(result.error || 'Translation failed.');
      const failed = new Set(result.failedIds ?? []);
      const text = new Map(result.items.filter((i) => !failed.has(i.id)).map((i) => [Number(i.id), i.translated]));
      segments = segments.map((s) => ({ ...s, khmerText: text.get(s.index) ?? '' }));
    }

    step('Generating the voice');
    const provider = config.ttsProvider || 'voxcpm2';
    if (provider === 'voxcpm2_remote') throw new Error('Batch dubbing cannot use online VoxCPM2. Choose another voice in Settings.');
    const voice = config.khmerVoice || (provider === 'voxcpm2' ? 'voxcpm2-male' : 'km-KH-PisethNeural');
    const quality = voiceSettings();
    const voices = buildBatchVoices(provider, config);
    if (provider === 'voxcpm2') {
      const bound = bindCharacters(segments, characterVoices, file);
      // corrections are saved under the reviewed characters' numbers, so they apply after matching
      segments = bound.voices.length ? applyBatchCharacterOverrides(bound.segments, config.characterOverrides) : bound.segments;
      for (const c of bound.voices) {
        const slot = segments.find((s) => s.speakerId === c.speakerId)?.speaker || 'male';
        voices[c.speakerId] = { ...(voices[slot] || voices.male), refWav: c.refWav };
      }
    }
    await action('dub_all', {
      segments: segments.map((s, i) => ({ ...s, nextStartSec: segments[i + 1]?.startSec })),
      provider,
      voice,
      voices,
      baseSpeed: config.speechSpeed || 1,
      ...(provider === 'voxcpm2' ? {
        voxcpmModelPath: config.voxcpmModelPath, voxcpmDevice: config.voxcpmDevice, voxcpmSteps: config.voxcpmSteps,
        voxcpmPythonPath: config.voxcpmPythonPath, voxcpmRefWav: config.voxcpmRefWav,
        voxcpmStylePrompt: config.voxcpmStylePrompt || STYLE[voice] || '',
        voxcpmCfg: quality.cfgValue, voxcpmNormalize: quality.normalize, voxcpmDenoise: quality.denoise, voxcpmRetry: quality.retryBadcase,
      } : {}),
    });
    const missing = segments.filter((s) => !s.audioPath).length;
    if (missing === segments.length) throw new Error('No line could be voiced.');

    step('Exporting');
    const exported = await action('export', {
      video, segments, backgroundAudioPath,
      outputPath: outputFor(state.folder, file, exists),
      musicVolume: config.musicVolume ?? 1,
      bgAudioVolume: config.bgAudioVolume ?? 0.2,
      muteOriginalAudio: Boolean(config.muteOriginalAudio),
      burnSubtitles: Boolean(config.burnSubtitles),
    });
    patch(index, {
      status: 'done', step: '', percent: 100, output: exported.outputPath,
      message: missing ? `${missing} line(s) have no voice.` : '',
    });
  }

  async function runAll() {
    for (let index = 0; index < state.items.length; index++) {
      if (cancelled) break;
      try {
        await dubOne(index);
      } catch (error) {
        // one bad video does not stop the rest
        patch(index, { status: cancelled ? 'cancelled' : 'failed', step: '', message: cancelled ? '' : error.message });
      }
    }
    state = { ...state, running: false, items: state.items.map((i) => (i.status === 'waiting' ? { ...i, status: 'cancelled' } : i)) };
    publish();
  }

  return {
    state: () => state,
    start({ files, folder, characters }) {
      if (state.running) return { ok: false, error: 'A batch is already running.' };
      if (!files?.length || !folder) return { ok: false, error: 'Choose videos and an output folder.' };
      cancelled = false;
      characterVoices = characters || [];
      state = { running: true, folder, items: files.map((file) => ({ path: file, name: path.basename(file), status: 'waiting', step: '', percent: 0, message: '' })) };
      publish();
      const done = runAll();
      return { ok: true, done };
    },
    cancel() {
      if (!state.running) return;
      cancelled = true;
      stopCurrent();
      cancelRun();
    },
  };
}

module.exports = { createBatchDub, outputFor, bindCharacters };
