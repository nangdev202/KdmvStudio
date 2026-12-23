import { describe, expect, it } from 'vitest';
import { mapTtsErrorCode, placeholderWav, resolveTtsWorkerPath } from '../../electron/audioGenerate';
import { segmentsToCaptions } from './khmerCaptions';

describe('placeholder audio', () => {
  it('is a wav of the asked length', () => {
    const wav = placeholderWav(3, 110);
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.length).toBe(44 + 3 * 48000 * 2);
  });
});

describe('TTS worker selection', () => {
  it('uses the configured worker path when provided and the bundled path otherwise', () => {
    expect(resolveTtsWorkerPath('C:/custom/tts_worker.py', 'scripts/tts_worker.py')).toBe('C:/custom/tts_worker.py');
    expect(resolveTtsWorkerPath('   ', 'scripts/tts_worker.py')).toBe('scripts/tts_worker.py');
  });
  it('maps structured VoxCPM2 worker errors to stable client codes',()=>{
    expect(mapTtsErrorCode('MODEL_MISSING')).toBe('MODEL_MISSING');
    expect(mapTtsErrorCode('VRAM_INSUFFICIENT')).toBe('VRAM_INSUFFICIENT');
    expect(mapTtsErrorCode(undefined,'VoxCPM2 worker exited')).toBe('WORKER_CRASHED');
    expect(mapTtsErrorCode(undefined,'operation timed out')).toBe('TIMEOUT');
  });
});

describe('Khmer captions from speech', () => {
  const clip: any = { id: 'v', startTime: 10, duration: 4, inPoint: 2, outPoint: 6 };
  const segment = (startSec: number, endSec: number, text: string): any => ({ id: text, startSec, endSec, text, words: [{ text, startSec, endSec }] });
  it('keeps what the trimmed clip shows, at its place on the timeline', () => {
    const made = segmentsToCaptions(clip, [segment(0, 1.5, 'មុន'), segment(3, 4, 'សួស្តី'), segment(5.5, 9, 'ចុង'), segment(7, 8, 'ក្រោយ')], () => 'id');
    expect(made.map(c => [c.name, c.startTime, c.duration])).toEqual([['សួស្តី', 11, 1], ['ចុង', 13.5, 0.5]]);
    expect(made[0].captionWords).toEqual([{ word: 'សួស្តី', start: 11, end: 12 }]);
  });
});
