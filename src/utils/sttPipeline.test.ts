import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { readWavMono, transcribeKhmerKeepMix } from '../../electron/khmerTranscribe';
import { speechSources, uncoveredSpeechSources } from '../hooks/useAutoPipeline';
import type { PipelineCue } from '../types/autoPipeline';
import type { KhmerCaptionSegment } from '../types/captionsPipeline';
import type { TimelineClipState } from '../types/editor';
import { segmentsToCaptions } from './khmerCaptions';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kdmv-stt-test-'));
afterAll(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

function writeStereo16Wav(filePath: string, sampleRate: number, left: number[], right: number[]) {
  const frames = Math.min(left.length, right.length);
  const dataBytes = frames * 2 * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(2, 22); // 2 channels
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < frames; i++) {
    const l = Math.max(-32768, Math.min(32767, Math.round(left[i] * 32767)));
    const r = Math.max(-32768, Math.min(32767, Math.round(right[i] * 32767)));
    buf.writeInt16LE(l, 44 + i * 4);
    buf.writeInt16LE(r, 44 + i * 4 + 2);
  }
  fs.writeFileSync(filePath, buf);
}

const makeClip = (overrides: Partial<TimelineClipState> = {}): TimelineClipState => ({
  id: 'clip-1',
  trackId: 'video-1',
  type: 'video',
  src: 'C:/videos/interview.mp4',
  name: 'Interview',
  startTime: 0,
  duration: 10,
  inPoint: 0,
  outPoint: 10,
  transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
  color: '#000',
  ...overrides,
});

describe('STT caption mapping & word timestamp preservation', () => {
  it('preserves real Whisper CaptionWord timings for English and multi-word Khmer', () => {
    const clip = makeClip({ startTime: 5, inPoint: 2, duration: 8, outPoint: 10 });
    const segments: KhmerCaptionSegment[] = [
      {
        id: 's1',
        startSec: 3.0,
        endSec: 5.0,
        text: 'Hello world today',
        words: [
          { word: 'Hello', start: 3.0, end: 3.5 },
          { word: 'world', start: 3.6, end: 4.1 },
          { word: 'today', start: 4.2, end: 5.0 },
        ],
        confidence: 0.91,
      },
      {
        id: 's2',
        startSec: 6.0,
        endSec: 8.0,
        text: 'សួស្តី បងប្អូន',
        words: [
          { word: 'សួស្តី', start: 6.0, end: 6.8 },
          { word: 'បងប្អូន', start: 6.9, end: 8.0 },
        ],
        confidence: 0.84,
      },
    ];

    const captions = segmentsToCaptions(clip, segments, () => 'cap-id', 'auto');
    expect(captions).toHaveLength(2);
    // Timeline offset: startTime(5) + (sourceSec - inPoint(2)) = sourceSec + 3
    expect(captions[0].captionWords).toEqual([
      { word: 'Hello', start: 6.0, end: 6.5 },
      { word: 'world', start: 6.6, end: 7.1 },
      { word: 'today', start: 7.2, end: 8.0 },
    ]);
    expect(captions[1].captionWords).toEqual([
      { word: 'សួស្តី', start: 9.0, end: 9.8 },
      { word: 'បងប្អូន', start: 9.9, end: 11.0 },
    ]);
  });

  it('slices straddling segments at clip inPoint/outPoint to keep only spoken in-range words', () => {
    const clip = makeClip({ startTime: 0, inPoint: 4.0, duration: 4.0, outPoint: 8.0 });
    const segments: KhmerCaptionSegment[] = [
      {
        id: 's-straddle',
        startSec: 2.0,
        endSec: 6.0,
        text: 'before trim kept inside',
        words: [
          { word: 'before', start: 2.0, end: 2.9 },
          { word: 'trim', start: 3.0, end: 3.8 },
          { word: 'kept', start: 4.2, end: 4.9 },
          { word: 'inside', start: 5.0, end: 5.9 },
        ],
      },
    ];
    const [cap] = segmentsToCaptions(clip, segments, () => 'c1', 'en');
    expect(cap.name).toBe('kept inside');
    expect(cap.startTime).toBeCloseTo(0.2, 3);
    expect(cap.captionWords?.map((w) => w.word)).toEqual(['kept', 'inside']);
  });
});

describe('AutoPipeline source selection & uncovered clip detection', () => {
  it('deduplicates muted video twins left behind by extractAudioFromClip', () => {
    const mutedVideo = makeClip({ id: 'vid-1', type: 'video', volume: 0 });
    const extractedAudio = makeClip({ id: 'aud-1', trackId: 'audio-1', type: 'audio', volume: 1 });
    const secondClip = makeClip({ id: 'vid-2', src: 'C:/videos/part2.mp4', startTime: 10 });

    const sources = speechSources([mutedVideo, extractedAudio, secondClip]);
    expect(sources.map((c) => c.id)).toEqual(['aud-1', 'vid-2']);
  });

  it('identifies newly added uncovered clips when earlier clips already have captions', () => {
    const clip1 = makeClip({ id: 'c1', startTime: 0, duration: 10 });
    const clip2 = makeClip({ id: 'c2', src: 'C:/videos/part2.mp4', startTime: 10, duration: 12 });
    const existingCues: PipelineCue[] = [
      {
        cueId: 'cue-1',
        groupId: 'g-1',
        startSec: 1,
        endSec: 4,
        sourceText: 'Hi',
        khmerText: 'សួស្តី',
        status: 'inserted',
      },
    ];
    const uncovered = uncoveredSpeechSources([clip1, clip2], existingCues);
    expect(uncovered.map((c) => c.id)).toEqual(['c2']);
  });
});

describe('readWavMono & transcribeKhmerKeepMix High-Recall integration', () => {
  it('reads actual sample rate and downmixes stereo WAV accurately', () => {
    const wavFile = path.join(tmpRoot, 'stereo_44k.wav');
    const samplesL = Array.from({ length: 4410 }, () => 0.4);
    const samplesR = Array.from({ length: 4410 }, () => 0.2);
    writeStereo16Wav(wavFile, 44100, samplesL, samplesR);

    const parsed = readWavMono(wavFile);
    expect(parsed.sampleRate).toBe(44100);
    expect(parsed.samples.length).toBe(4410);
    expect(parsed.samples[100]).toBeCloseTo(0.3, 2);
  });

  it('runs High-Recall worker flags, preserves word timings through trimSilence, and surfaces QC warnings', async () => {
    const sourceWav = path.join(tmpRoot, 'input_speech.wav');
    const samples = Array.from({ length: 16000 * 3 }, (_, i) => (i >= 4000 && i < 40000 ? 0.15 : 0));
    writeStereo16Wav(sourceWav, 16000, samples, samples);

    const fakeFfmpeg = path.join(tmpRoot, 'fake_ffmpeg.py');
    fs.writeFileSync(
      fakeFfmpeg,
      'import shutil, sys\nshutil.copyfile(sys.argv[sys.argv.index("-i") + 1], sys.argv[-1])\n'
    );

    const argsDump = path.join(tmpRoot, 'worker_args.json');
    const fakeWorker = path.join(tmpRoot, 'fake_worker.py');
    fs.writeFileSync(
      fakeWorker,
      [
        'import json, sys',
        `open(${JSON.stringify(argsDump)}, "w", encoding="utf-8").write(json.dumps(sys.argv[1:]))`,
        'out_json = sys.argv[sys.argv.index("--output-json") + 1]',
        'payload = {',
        '  "detectedLanguage": "km",',
        '  "segments": [{',
        '    "id": "seg_0", "startSec": 0.1, "endSec": 2.8, "text": "សួស្តី បងប្អូន",',
        '    "words": [{"text": "សួស្តី", "startSec": 0.2, "endSec": 1.1}, {"text": "បងប្អូន", "startSec": 1.2, "endSec": 2.6}],',
        '    "confidence": 0.38, "lowConfidence": True',
        '  }],',
        '  "qcReport": {',
        '    "mode": "high-recall", "audioDurationSec": 3.0, "speechCoverageSec": 2.7,',
        '    "bgmDetected": True, "vocalIsolationApplied": True, "vocalIsolationMethod": "demucs",',
        '    "chunksProcessed": 2, "overlapMerges": 1, "lowConfidenceCount": 1,',
        '    "flaggedIntervals": [',
        '      {"startSec": 0.1, "endSec": 2.8, "reason": "low-confidence", "detail": "low conf", "confidence": 0.38},',
        '      {"startSec": 2.8, "endSec": 3.0, "reason": "whisper-empty-region", "detail": "empty"}',
        '    ]',
        '  }',
        '}',
        'open(out_json, "w", encoding="utf-8").write(json.dumps(payload))',
      ].join('\n')
    );

    const py = process.env.KDMV_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
    // Copy sourceWav as source_16k fallback by running python as worker and letting missing ffmpeg fall back cleanly
    const res = await transcribeKhmerKeepMix(
      {
        clipId: 'c1',
        sourcePath: sourceWav,
        language: 'km',
        model: 'large-v3-turbo',
        preserveOriginalAudio: true,
        trimSilence: true,
        highRecall: true,
        vadConfig: { vadThreshold: 0.22, speechPadMs: 360 },
        chunkConfig: { chunkLengthSec: 18, chunkOverlapSec: 2.5 },
      },
      {
        ffmpegBinary: '__nonexistent_ffmpeg_binary__',
        pythonBinary: py,
        workerScriptPath: fakeWorker,
        tempRootDir: path.join(tmpRoot, 'jobs'),
      }
    );

    expect(res.ok).toBe(true);
    const passedArgs: string[] = JSON.parse(fs.readFileSync(argsDump, 'utf8'));
    expect(passedArgs).toContain('--high-recall');
    expect(passedArgs).toContain('--vocal-isolation');
    expect(passedArgs[passedArgs.indexOf('--vocal-isolation') + 1]).toBe('auto');
    expect(passedArgs[passedArgs.indexOf('--vad-threshold') + 1]).toBe('0.22');
    expect(passedArgs[passedArgs.indexOf('--chunk-overlap-s') + 1]).toBe('2.5');
    expect(res.qcReport?.mode).toBe('high-recall');
    expect(res.qcReport?.overlapMerges).toBe(1);
    expect(res.segments[0].words).toEqual([
      { word: 'សួស្តី', start: 0.2, end: 1.1 },
      { word: 'បងប្អូន', start: 1.2, end: 2.6 },
    ]);
    expect(res.warnings?.some((w) => w.includes('QC flagged 1 audible interval'))).toBe(true);
    expect(res.warnings?.some((w) => w.includes('QC preserved 1 low-confidence'))).toBe(true);
  });
});
