import { describe, expect, it } from 'vitest';
import { detectAudioBeats, detectBeatsFromPeaks } from './beatDetection';

describe('beatDetection', () => {
  it('detects rhythmic drum impulses in PCM audio', () => {
    const sr = 16000;
    const seconds = 4;
    const samples = new Float32Array(sr * seconds);
    // Inject strong transient hits at 0.5s, 1.5s, 2.5s, 3.5s
    for (const hitSec of [0.5, 1.5, 2.5, 3.5]) {
      const idx = Math.floor(hitSec * sr);
      for (let i = 0; i < 400; i++) {
        samples[idx + i] = Math.sin(i * 0.25) * 0.9;
      }
    }
    const beats = detectAudioBeats(samples, sr, 10.0);
    expect(beats.length).toBeGreaterThanOrEqual(3);
    expect(beats[0]).toBeGreaterThan(10.4);
    expect(beats[0]).toBeLessThan(10.65);
  });

  it('detects beat peaks from waveform arrays', () => {
    const peaks = Array.from({ length: 40 }, (_, i) => (i % 10 === 5 ? 0.95 : 0.15));
    const beats = detectBeatsFromPeaks(peaks, 0, 8);
    expect(beats.length).toBe(4);
  });
});

