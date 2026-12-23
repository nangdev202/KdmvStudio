import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import type {
  AudioGenRequest,
  AudioGenResult,
  SubtitleTtsBatchRequest,
  SubtitleTtsBatchResult,
  SubtitleTtsProgress,
} from '../src/types/audioGen';

export interface AudioGenWorkerConfig {
  outputDir: string;
  pythonBinary: string;
  ttsScriptPath: string;
  /** Shown when the Python packages are missing */
  setupHint?: string;
  /** Optional REST endpoint returning audio/mpeg or audio/wav */
  musicApiUrl?: string;
  musicApiKey?: string;
  onSubtitleProgress?: (progress: SubtitleTtsProgress) => void;
}

/** A quiet faded tone as a mono 16-bit wav. It marks where music or an effect will go; it is not generated audio. */
export function placeholderWav(seconds: number, frequency: number, rate = 48000): Buffer {
  const count = Math.round(seconds * rate);
  const out = Buffer.alloc(44 + count * 2);
  out.write('RIFF', 0); out.writeUInt32LE(36 + count * 2, 4); out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24); out.writeUInt32LE(rate * 2, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34);
  out.write('data', 36); out.writeUInt32LE(count * 2, 40);
  for (let i = 0; i < count; i++) {
    const t = i / rate;
    const fade = Math.min(1, t / 0.4, (seconds - t) / 0.5);
    out.writeInt16LE(Math.round(Math.sin(2 * Math.PI * frequency * t) * 1600 * Math.max(0, fade)), 44 + i * 2);
  }
  return out;
}

export async function generateAudioAsset(req: AudioGenRequest, cfg: AudioGenWorkerConfig): Promise<AudioGenResult> {
  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const role = req.mode === 'tts' ? 'dialogue' : req.mode;
  const suggestedName = req.mode === 'tts' ? `VO_${req.language.toUpperCase()}_${stamp}` : `${req.mode === 'music' ? 'BGM' : 'SFX'}_${stamp}`;
  const fail = (error: string): AudioGenResult => ({ ok: false, role, suggestedName, error });
  fs.mkdirSync(cfg.outputDir, { recursive: true });

  if (req.mode === 'tts') {
    if (!req.text.trim()) return fail('Type the words to speak.');
    const outPath = path.join(cfg.outputDir, `tts_${stamp}.mp3`);
    const timingsPath = path.join(cfg.outputDir, `tts_${stamp}.timings.json`);
    const error = await new Promise<string>((resolve) => {
      // `=` keeps text that starts with a dash from being read as an option
      const proc = spawn(cfg.pythonBinary, [
        cfg.ttsScriptPath,
        `--text=${req.text}`,
        `--voice=${req.voiceId}`,
        `--lang=${req.language}`,
        `--speed=${Number(req.speed)}`,
        `--pitch=${Number(req.pitchSemitones)}`,
        `--out=${outPath}`,
        `--timings-out=${timingsPath}`,
      ]);
      let log = '';
      proc.stderr.on('data', (d) => (log = (log + d.toString()).slice(-600)));
      proc.on('error', () => resolve(`Python was not found. ${cfg.setupHint ?? ''}`));
      proc.on('close', (code) => resolve(code === 0 ? '' : code === 3 ? `The voice package is not installed. ${cfg.setupHint ?? ''}` : log.trim() || `Voice generation failed (${code}).`));
    });
    if (error) {
      fs.rmSync(timingsPath, { force: true });
      return fail(error);
    }
    let durationSec: number | undefined;
    let words: AudioGenResult['words'];
    if (fs.existsSync(timingsPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(timingsPath, 'utf8')) as { durationSec?: number; words?: AudioGenResult['words'] };
        durationSec = typeof parsed.durationSec === 'number' ? parsed.durationSec : undefined;
        words = Array.isArray(parsed.words) && parsed.words.length ? parsed.words : undefined;
      } catch {
        // Ignore corrupt timing metadata
      } finally {
        fs.rmSync(timingsPath, { force: true });
      }
    }
    return { ok: true, filePath: outPath, durationSec, words, role, suggestedName };
  }

  const outPath = path.join(cfg.outputDir, `${req.mode}_${stamp}.wav`);
  if (cfg.musicApiUrl) {
    const res = await fetch(cfg.musicApiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(cfg.musicApiKey ? { Authorization: `Bearer ${cfg.musicApiKey}` } : {}) },
      body: JSON.stringify({ mode: req.mode, prompt: req.prompt, durationSec: req.durationSec, mood: req.mood }),
    }).catch(() => undefined);
    if (!res?.ok) return fail(res ? `The audio service returned HTTP ${res.status}.` : 'The audio service could not be reached.');
    fs.writeFileSync(outPath, Buffer.from(await res.arrayBuffer()));
  } else {
    fs.writeFileSync(outPath, placeholderWav(Math.max(1, Math.min(60, req.durationSec)), req.mode === 'sfx' ? 520 : 110));
  }
  return { ok: true, filePath: outPath, role, suggestedName };
}

/** Batch-generates neural TTS audio files for a list of timeline subtitle clips in one worker invocation. */
export async function generateSubtitlesAudioBatch(
  req: SubtitleTtsBatchRequest,
  cfg: AudioGenWorkerConfig
): Promise<SubtitleTtsBatchResult> {
  if (!req.items.length) return { ok: false, items: [], error: 'No subtitles selected.' };
  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const batchDir = path.join(cfg.outputDir, `sub_tts_${stamp}`);
  fs.mkdirSync(batchDir, { recursive: true });

  const manifestPath = path.join(batchDir, 'manifest.json');
  const resultPath = path.join(batchDir, 'result.json');
  const manifest = {
    items: req.items.map((item, idx) => ({
      id: item.clipId,
      text: item.text,
      voice: item.voiceId,
      lang: item.language,
      speed: Number(item.speed) || 1,
      pitch: Number(item.pitchSemitones) || 0,
      out: path.join(batchDir, `sub_${String(idx + 1).padStart(4, '0')}.mp3`),
    })),
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

  const runResult = await new Promise<{ code: number | null; log: string }>((resolve) => {
    const proc = spawn(cfg.pythonBinary, [
      cfg.ttsScriptPath,
      `--batch=${manifestPath}`,
      `--result-out=${resultPath}`,
    ]);
    let log = '';
    proc.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      for (const match of text.matchAll(/PROGRESS (\d+) (\d+) (\S+)/g)) {
        cfg.onSubtitleProgress?.({
          completed: Number(match[1]),
          total: Number(match[2]),
          clipId: match[3],
        });
      }
      log = (log + text.replace(/PROGRESS \d+ \d+ \S+\s*/g, '')).slice(-800);
    });
    proc.on('error', () => resolve({ code: null, log: `Python was not found. ${cfg.setupHint ?? ''}` }));
    proc.on('close', (code) => resolve({ code, log }));
  });

  fs.rmSync(manifestPath, { force: true });

  if (runResult.code === null) {
    return { ok: false, items: [], error: runResult.log };
  }
  if (runResult.code === 3) {
    return { ok: false, items: [], error: `The voice package is not installed. ${cfg.setupHint ?? ''}` };
  }
  if (!fs.existsSync(resultPath)) {
    return { ok: false, items: [], error: runResult.log.trim() || `Batch voice generation failed (${runResult.code}).` };
  }

  try {
    const parsed = JSON.parse(fs.readFileSync(resultPath, 'utf8')) as {
      results?: Array<{
        id: string;
        ok: boolean;
        out?: string;
        durationSec?: number;
        words?: AudioGenResult['words'];
        error?: string;
      }>;
    };
    const items = (parsed.results ?? []).map((r) => ({
      clipId: r.id,
      ok: Boolean(r.ok && r.out),
      filePath: r.out,
      durationSec: typeof r.durationSec === 'number' ? r.durationSec : undefined,
      words: Array.isArray(r.words) && r.words.length ? r.words : undefined,
      error: r.error,
    }));
    const anyOk = items.some((i) => i.ok);
    return {
      ok: anyOk,
      items,
      error: anyOk ? undefined : items[0]?.error || 'No subtitle audio could be generated.',
    };
  } finally {
    fs.rmSync(resultPath, { force: true });
  }
}
