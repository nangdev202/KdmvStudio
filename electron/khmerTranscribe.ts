import { spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { DetectedSpeakerInfo } from '../src/types/audioGen';
import type {
  TranscribeKeepMixRequest,
  TranscribeKeepMixResponse,
  TranscribeQcReport,
} from '../src/types/captionsPipeline';
import { findSound, trimToSound } from '../src/utils/silence.ts';

/** Reads a PCM or IEEE-float WAV file into mono Float32 samples and its actual header sample rate. */
export function readWavMono(file: string): { samples: Float32Array; sampleRate: number } {
  const bytes = fs.readFileSync(file);
  if (bytes.length < 44 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE') {
    return { samples: new Float32Array(0), sampleRate: 16000 };
  }
  let audioFormat = 1;
  let channels = 1;
  let sampleRate = 16000;
  let bitsPerSample = 16;
  let at = 12;

  while (at + 8 <= bytes.length) {
    const id = bytes.toString('ascii', at, at + 4);
    const size = bytes.readUInt32LE(at + 4);
    const body = at + 8;
    if (id === 'fmt ' && body + 16 <= bytes.length) {
      audioFormat = bytes.readUInt16LE(body);
      channels = Math.max(1, bytes.readUInt16LE(body + 2));
      sampleRate = Math.max(1, bytes.readUInt32LE(body + 4));
      bitsPerSample = Math.max(8, bytes.readUInt16LE(body + 14));
    } else if (id === 'data') {
      const bytesPerSample = Math.max(1, Math.floor(bitsPerSample / 8));
      const frameBytes = bytesPerSample * channels;
      const avail = Math.min(size, bytes.length - body);
      const frames = Math.floor(avail / frameBytes);
      const out = new Float32Array(frames);
      for (let f = 0; f < frames; f++) {
        let sum = 0;
        for (let ch = 0; ch < channels; ch++) {
          const off = body + f * frameBytes + ch * bytesPerSample;
          let val = 0;
          if (audioFormat === 3 && bitsPerSample === 32) {
            val = bytes.readFloatLE(off);
          } else if (bitsPerSample === 16) {
            val = bytes.readInt16LE(off) / 32768;
          } else if (bitsPerSample === 24) {
            const b0 = bytes[off];
            const b1 = bytes[off + 1];
            const b2 = bytes[off + 2];
            const signed = (b0 | (b1 << 8) | (b2 << 16)) << 8 >> 8;
            val = signed / 8388608;
          } else if (bitsPerSample === 32) {
            val = bytes.readInt32LE(off) / 2147483648;
          } else if (bitsPerSample === 8) {
            val = (bytes.readUInt8(off) - 128) / 128;
          }
          sum += val;
        }
        out[f] = sum / channels;
      }
      return { samples: out, sampleRate };
    }
    at = body + size + (size % 2);
  }
  return { samples: new Float32Array(0), sampleRate };
}

export interface TranscribeWorkerConfig {
  ffmpegBinary?: string;
  pythonBinary?: string;
  stemPythonBinary?: string;
  workerScriptPath: string;
  setupHint?: string;
  tempRootDir: string;
  signal?: AbortSignal;
  onProgress?: (stage: 'extract' | 'separate' | 'transcribe', percent: number) => void;
}

export async function transcribeKhmerKeepMix(
  req: TranscribeKeepMixRequest,
  cfg: TranscribeWorkerConfig
): Promise<TranscribeKeepMixResponse> {
  const ffmpeg = cfg.ffmpegBinary ?? 'ffmpeg';
  const python = cfg.pythonBinary ?? 'python3';
  fs.mkdirSync(cfg.tempRootDir, { recursive: true });
  const jobDir = req.characterReferences
    ? fs.mkdtempSync(path.join(cfg.tempRootDir, 'characters-'))
    : path.join(cfg.tempRootDir, `asr_${req.clipId}_${Date.now()}`);
  fs.mkdirSync(jobDir, { recursive: true });

  const rawWavPath = path.join(jobDir, 'source_16k.wav');
  const outJsonPath = path.join(jobDir, 'captions.json');

  // 1) Extract 16kHz mono audio without touching original clip.src
  cfg.onProgress?.('extract', 15);
  const run = (command: string, args: string[]) =>
    new Promise<{ code: number | null; log: string }>((resolve) => {
      const proc = spawn(command, args);
      // below normal priority, so the editor stays responsive while this works
      try {
        if (proc.pid) os.setPriority(proc.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
      } catch {}
      let log = '';
      const cancel = () => {
        proc.kill('SIGTERM');
      };
      if (cfg.signal?.aborted) {
        cancel();
        resolve({ code: null, log: 'Cancelled.' });
        return;
      }
      cfg.signal?.addEventListener('abort', cancel, { once: true });
      proc.stderr.on('data', (d) => {
        const text = d.toString();
        if (text.includes('STAGE separate')) cfg.onProgress?.('separate', 30);
        if (text.includes('STAGE transcribe')) cfg.onProgress?.('transcribe', 50);
        const percent = [...text.matchAll(/PROGRESS (\d+)/g)].at(-1)?.[1];
        if (percent !== undefined) cfg.onProgress?.('transcribe', Number(percent));
        log = (log + text.replace(/PROGRESS \d+\s*|STAGE \w+\s*/g, '')).slice(-600);
      });
      proc.on('error', () => {
        cfg.signal?.removeEventListener('abort', cancel);
        resolve({ code: null, log: `${command} was not found.` });
      });
      proc.on('close', (code) => {
        cfg.signal?.removeEventListener('abort', cancel);
        resolve({ code, log });
      });
    });
  const extracted = await run(ffmpeg, [
    '-y',
    '-i',
    req.sourcePath,
    '-vn',
    '-ac',
    '1',
    '-ar',
    '16000',
    '-c:a',
    'pcm_s16le',
    rawWavPath,
  ]);
  if (cfg.signal?.aborted) return { ok: false, cancelled: true, segments: [], error: 'Transcription cancelled.' };
  // without FFmpeg the worker reads the file itself
  if (extracted.code !== null && extracted.code !== 0) {
    return {
      ok: false,
      segments: [],
      error: `No audio could be read from the file. ${extracted.log.trim().split('\n').pop()}`,
    };
  }
  const input = extracted.code === 0 ? rawWavPath : req.sourcePath;

  // 2) Run Python worker (optional vocal/BGM separation + Zero-Skip/High-Recall Khmer/Multilingual ASR)
  // music behind a voice hides whole lines from the speech detector, so it is separated whenever it is heard
  const effectiveIsolation = req.characterReferences ? 'always' : req.vocalIsolation ?? 'auto';
  const wantsSeparation = Boolean(req.createAccompanimentTrack) || effectiveIsolation !== 'off';
  cfg.onProgress?.(wantsSeparation ? 'separate' : 'transcribe', 35);

  const vad = req.vadConfig ?? {};
  const chunk = req.chunkConfig ?? {};
  const workerArgs = [
    cfg.workerScriptPath,
    '--input',
    input,
    '--source-media',
    req.sourcePath,
    '--ffmpeg',
    ffmpeg,
    '--out-dir',
    jobDir,
    '--output-json',
    outJsonPath,
    '--lang',
    req.language,
    ...(cfg.stemPythonBinary ? ['--stem-python', cfg.stemPythonBinary] : []),
    ...(req.model ? ['--model', req.model] : []),
    ...(req.readScreenText && !req.highRecall ? ['--video', req.sourcePath] : []),
    ...(req.characterReferences ? ['--character-references'] : []),
    ...(req.characterReferences && req.existingStems?.source === req.sourcePath
      ? ['--existing-stems', req.existingStems.vocals, req.existingStems.music] : []),
    ...(req.createAccompanimentTrack || req.characterReferences ? ['--separate-stems'] : []),
    ...(req.highRecall ? ['--high-recall'] : []),
    ...(effectiveIsolation !== 'off' ? ['--vocal-isolation', effectiveIsolation] : []),
    ...(vad.vadThreshold !== undefined ? ['--vad-threshold', String(vad.vadThreshold)] : []),
    ...(vad.minSilenceDurationMs !== undefined ? ['--min-silence-ms', String(vad.minSilenceDurationMs)] : []),
    ...(vad.minSpeechDurationMs !== undefined ? ['--min-speech-ms', String(vad.minSpeechDurationMs)] : []),
    ...(vad.speechPadMs !== undefined ? ['--speech-pad-ms', String(vad.speechPadMs)] : []),
    ...(chunk.chunkLengthSec !== undefined ? ['--chunk-length-s', String(chunk.chunkLengthSec)] : []),
    ...(chunk.chunkOverlapSec !== undefined ? ['--chunk-overlap-s', String(chunk.chunkOverlapSec)] : []),
    ...(req.lowConfidenceThreshold !== undefined
      ? ['--low-confidence-threshold', String(req.lowConfidenceThreshold)]
      : []),
    ...(req.speakerLabels ? ['--speakers'] : []),
  ];
  const worked = await run(python, workerArgs);
  if (cfg.signal?.aborted) return { ok: false, cancelled: true, segments: [], error: 'Transcription cancelled.' };
  if (worked.code !== 0) {
    const error =
      worked.code === null
        ? `Python was not found. ${cfg.setupHint ?? ''}`
        : worked.code === 3
        ? `The speech package is not installed. ${cfg.setupHint ?? ''}`
        : `Transcription failed. ${worked.log.trim().split('\n').pop()}`;
    return { ok: false, segments: [], error };
  }

  if (!fs.existsSync(outJsonPath)) {
    return { ok: false, segments: [], error: 'Transcription output JSON not found.' };
  }

  const parsed = JSON.parse(fs.readFileSync(outJsonPath, 'utf8')) as {
    detectedLanguage?: string;
    segments?: TranscribeKeepMixResponse['segments'];
    characters?: DetectedSpeakerInfo[];
    vocalsPath?: string;
    accompanimentPath?: string;
    sttAudioPath?: string;
    qcReport?: TranscribeQcReport;
    warnings?: string[];
    fromScreen?: boolean;
  };

  let segments = (parsed.segments ?? []).map((segment: any) => ({
    ...segment,
    words: (segment.words ?? [])
      .map((word: any) => ({
        word: String(word.word ?? word.text ?? ''),
        start: Number(word.start ?? word.startSec ?? segment.startSec),
        end: Number(word.end ?? word.endSec ?? segment.endSec),
      }))
      .filter((word: any) => word.word),
  }));
  const warnings = [...(parsed.warnings ?? [])];

  // Times read off the picture are already exact; otherwise trim using isolated vocals WAV when available
  if (req.trimSilence && !req.characterReferences && !parsed.fromScreen) {
    const soundWavPath =
      parsed.sttAudioPath && fs.existsSync(parsed.sttAudioPath)
        ? parsed.sttAudioPath
        : extracted.code === 0 && fs.existsSync(rawWavPath)
        ? rawWavPath
        : null;
    if (soundWavPath) {
      const { samples, sampleRate } = readWavMono(soundWavPath);
      if (samples.length > 0) {
        const threshold = vad.silenceRmsThreshold ?? (req.highRecall ? 0.004 : 0.008);
        const pad = vad.silencePadSec ?? (req.highRecall ? 0.24 : 0.16);
        segments = trimToSound(
          segments,
          findSound(samples, sampleRate, { threshold, minSilence: 0.3, pad }),
          { preserveWords: Boolean(req.highRecall) }
        );
      }
    } else {
      warnings.push('Silence was not trimmed: that needs FFmpeg.');
    }
  }

  if (parsed.qcReport) {
    const emptyRegions = parsed.qcReport.flaggedIntervals.filter(
      (i) => i.reason === 'whisper-empty-region' || i.reason === 'vad-unvoiced-gap-with-energy'
    );
    if (emptyRegions.length > 0) {
      warnings.push(
        `QC flagged ${emptyRegions.length} audible interval(s) without recognized words (first at ${emptyRegions[0].startSec.toFixed(1)}s–${emptyRegions[0].endSec.toFixed(1)}s).`
      );
    }
    if (parsed.qcReport.lowConfidenceCount > 0) {
      warnings.push(
        `QC preserved ${parsed.qcReport.lowConfidenceCount} low-confidence caption(s) for review instead of dropping them.`
      );
    }
  }

  let stemSampleRate = 44100;
  if (parsed.vocalsPath && fs.existsSync(parsed.vocalsPath)) {
    const headerRate = readWavMono(parsed.vocalsPath).sampleRate;
    if (headerRate > 0) stemSampleRate = headerRate;
  }

  cfg.onProgress?.('transcribe', 100);
  return {
    ok: true,
    detectedLanguage: parsed.detectedLanguage,
    segments,
    referenceJob: req.characterReferences ? path.basename(jobDir) : undefined,
    characters: parsed.characters,
    qcReport: parsed.qcReport,
    warnings: warnings.length ? warnings : undefined,
    stems:
      parsed.vocalsPath && parsed.accompanimentPath
        ? {
            clipId: req.clipId,
            vocalsPath: parsed.vocalsPath,
            accompanimentPath: parsed.accompanimentPath,
            sampleRate: stemSampleRate,
          }
        : undefined,
  };
}
