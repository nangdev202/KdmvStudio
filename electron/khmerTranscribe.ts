import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import type {
  TranscribeKeepMixRequest,
  TranscribeKeepMixResponse,
} from '../src/types/captionsPipeline';
import { findSound, trimToSound } from '../src/utils/silence.ts';

/** The samples of a 16-bit mono WAV. */
function wavSamples(file: string): Float32Array {
  const bytes = fs.readFileSync(file);
  let at = 12;
  while (at + 8 <= bytes.length) {
    const size = bytes.readUInt32LE(at + 4);
    if (bytes.toString('ascii', at, at + 4) === 'data') {
      const count = Math.floor(Math.min(size, bytes.length - at - 8) / 2);
      return Float32Array.from({ length: count }, (_, i) => bytes.readInt16LE(at + 8 + i * 2) / 32768);
    }
    at += 8 + size + (size % 2);
  }
  return new Float32Array(0);
}

export interface TranscribeWorkerConfig {
  ffmpegBinary?: string;
  pythonBinary?: string;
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
  const jobDir = path.join(cfg.tempRootDir, `asr_${req.clipId}_${Date.now()}`);
  fs.mkdirSync(jobDir, { recursive: true });

  const rawWavPath = path.join(jobDir, 'source_16k.wav');
  const outJsonPath = path.join(jobDir, 'captions.json');

  // 1) Extract 16kHz mono audio without touching original clip.src
  cfg.onProgress?.('extract', 15);
  const run = (command: string, args: string[]) =>
    new Promise<{ code: number | null; log: string }>((resolve) => {
      const proc = spawn(command, args);
      let log = '';
      const cancel=()=>{proc.kill('SIGTERM');};
      if(cfg.signal?.aborted){cancel();resolve({code:null,log:'Cancelled.'});return;}
      cfg.signal?.addEventListener('abort',cancel,{once:true});
      proc.stderr.on('data', (d) => {
        const text = d.toString();
        if (text.includes('STAGE separate')) cfg.onProgress?.('separate', 30);
        if (text.includes('STAGE transcribe')) cfg.onProgress?.('transcribe', 50);
        const percent = [...text.matchAll(/PROGRESS (\d+)/g)].at(-1)?.[1];
        if (percent !== undefined) cfg.onProgress?.('transcribe', Number(percent));
        log = (log + text.replace(/PROGRESS \d+\s*|STAGE \w+\s*/g, '')).slice(-600);
      });
      proc.on('error', () => {cfg.signal?.removeEventListener('abort',cancel);resolve({ code: null, log: `${command} was not found.` });});
      proc.on('close', (code) => {cfg.signal?.removeEventListener('abort',cancel);resolve({ code, log });});
    });
  const extracted = await run(ffmpeg, ['-y', '-i', req.sourcePath, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', rawWavPath]);
  if(cfg.signal?.aborted)return {ok:false,cancelled:true,segments:[],error:'Transcription cancelled.'};
  // without FFmpeg the worker reads the file itself
  if (extracted.code !== null && extracted.code !== 0) return { ok: false, segments: [], error: `No audio could be read from the file. ${extracted.log.trim().split('\n').pop()}` };
  const input = extracted.code === 0 ? rawWavPath : req.sourcePath;

  // 2) Run Python worker (optional vocal/BGM separation + Khmer/Multilingual ASR)
  cfg.onProgress?.(req.createAccompanimentTrack ? 'separate' : 'transcribe', 35);
  const workerArgs = [
    cfg.workerScriptPath,
    '--input', input,
    '--out-dir', jobDir,
    '--output-json', outJsonPath,
    '--lang', req.language,
    ...(req.model ? ['--model', req.model] : []),
    ...(req.createAccompanimentTrack ? ['--separate-stems'] : []),
    ...(req.speakerLabels ? ['--speakers'] : []),
  ];
  const worked = await run(python, workerArgs);
  if(cfg.signal?.aborted)return {ok:false,cancelled:true,segments:[],error:'Transcription cancelled.'};
  if (worked.code !== 0) {
    const error = worked.code === null ? `Python was not found. ${cfg.setupHint ?? ''}`
      : worked.code === 3 ? `The speech package is not installed. ${cfg.setupHint ?? ''}`
      : `Transcription failed. ${worked.log.trim().split('\n').pop()}`;
    return { ok: false, segments: [], error };
  }

  if (!fs.existsSync(outJsonPath)) {
    return { ok: false, segments: [], error: 'Transcription output JSON not found.' };
  }

  const parsed = JSON.parse(fs.readFileSync(outJsonPath, 'utf8')) as {
    detectedLanguage?: string;
    segments?: TranscribeKeepMixResponse['segments'];
    vocalsPath?: string;
    accompanimentPath?: string;
    warnings?: string[];
  };

  let segments = (parsed.segments ?? []).map((segment:any)=>({
    ...segment,
    words:(segment.words??[]).map((word:any)=>({word:String(word.word??word.text??''),start:Number(word.start??word.startSec??segment.startSec),end:Number(word.end??word.endSec??segment.endSec)})).filter((word:any)=>word.word),
  }));
  const warnings = parsed.warnings ?? [];
  if (req.trimSilence) {
    if (extracted.code === 0) segments = trimToSound(segments, findSound(wavSamples(rawWavPath), 16000, { minSilence: 0.3 }));
    else warnings.push('Silence was not trimmed: that needs FFmpeg.');
  }

  cfg.onProgress?.('transcribe', 100);
  return {
    ok: true,
    detectedLanguage: parsed.detectedLanguage,
    segments,
    warnings: warnings.length ? warnings : undefined,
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
