import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import type {
  TranscribeKeepMixRequest,
  TranscribeKeepMixResponse,
} from '../src/types/captionsPipeline';

export interface TranscribeWorkerConfig {
  ffmpegBinary?: string;
  pythonBinary?: string;
  workerScriptPath: string;
  tempRootDir: string;
  onProgress?: (stage: 'extract' | 'separate' | 'transcribe', percent: number) => void;
}

export async function transcribeKhmerKeepMix(
  req: TranscribeKeepMixRequest,
  cfg: TranscribeWorkerConfig
): Promise<TranscribeKeepMixResponse> {
  const ffmpeg = cfg.ffmpegBinary ?? 'ffmpeg';
  const python = cfg.pythonBinary ?? 'python3';
  const jobDir = path.join(cfg.tempRootDir, `asr_${req.clipId}_${Date.now()}`);
  fs.mkdirSync(jobDir, { recursive: true });

  const rawWavPath = path.join(jobDir, 'source_16k.wav');
  const outJsonPath = path.join(jobDir, 'captions.json');

  // 1) Extract 16kHz mono audio without touching original clip.src
  cfg.onProgress?.('extract', 15);
  await new Promise<void>((resolve, reject) => {
    const proc = spawn(ffmpeg, [
      '-y',
      '-i', req.sourcePath,
      '-vn',
      '-ac', '1',
      '-ar', '16000',
      '-c:a', 'pcm_s16le',
      rawWavPath,
    ]);
    let err = '';
    proc.stderr.on('data', (d) => (err = (err + d.toString()).slice(-2000)));
    proc.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`FFmpeg extract failed (${code}): ${err}`))
    );
  });

  // 2) Run Python worker (separate vocals vs BGM/SFX + Khmer ASR)
  cfg.onProgress?.('separate', 45);
  await new Promise<void>((resolve, reject) => {
    const proc = spawn(python, [
      cfg.workerScriptPath,
      '--input', rawWavPath,
      '--out-dir', jobDir,
      '--output-json', outJsonPath,
      '--lang', req.language,
    ]);
    let err = '';
    proc.stderr.on('data', (d) => (err = (err + d.toString()).slice(-2000)));
    proc.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`ASR worker failed (${code}): ${err}`))
    );
  });

  cfg.onProgress?.('transcribe', 90);
  if (!fs.existsSync(outJsonPath)) {
    return { ok: false, segments: [], error: 'Transcription output JSON not found.' };
  }

  const parsed = JSON.parse(fs.readFileSync(outJsonPath, 'utf8')) as {
    segments?: TranscribeKeepMixResponse['segments'];
    vocalsPath?: string;
    accompanimentPath?: string;
  };

  cfg.onProgress?.('transcribe', 100);
  return {
    ok: true,
    segments: parsed.segments ?? [],
    stems:
      parsed.vocalsPath && parsed.accompanimentPath
        ? {
            clipId: req.clipId,
            vocalsPath: parsed.vocalsPath,
            accompanimentPath: parsed.accompanimentPath,
            sampleRate: 44100,
          }
        : undefined,
  };
}