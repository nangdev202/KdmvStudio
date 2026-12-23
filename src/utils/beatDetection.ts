/** Real energy-flux onset & beat detector for timeline audio clips. */
export function detectAudioBeats(
  samples: Float32Array,
  sampleRate: number,
  clipStartSec = 0,
  options: { sensitivity?: number; minIntervalSec?: number; speed?: number } = {}
): number[] {
  if (!samples.length || sampleRate <= 0) return [];
  const sensitivity = options.sensitivity ?? 1.45;
  const minIntervalSec = options.minIntervalSec ?? 0.3;
  const speed = Math.max(0.1, options.speed ?? 1);

  const frameSize = Math.max(128, Math.round(sampleRate * 0.02)); // 20ms
  const hopSize = Math.max(64, Math.round(sampleRate * 0.01)); // 10ms
  const frameCount = Math.floor((samples.length - frameSize) / hopSize);
  if (frameCount < 4) return [];

  const energies = new Float32Array(frameCount);
  for (let f = 0; f < frameCount; f++) {
    let sum = 0;
    const base = f * hopSize;
    for (let i = 0; i < frameSize; i++) {
      const s = samples[base + i];
      sum += s * s;
    }
    energies[f] = Math.sqrt(sum / frameSize);
  }

  // Half-wave rectified energy flux (onsets)
  const flux = new Float32Array(frameCount);
  let maxFlux = 0;
  for (let f = 1; f < frameCount; f++) {
    const diff = Math.max(0, energies[f] - energies[f - 1]);
    flux[f] = diff;
    if (diff > maxFlux) maxFlux = diff;
  }
  if (maxFlux < 1e-4) return [];

  const windowRadius = 20; // +/- 200ms local average
  const beats: number[] = [];
  let lastBeat = -Infinity;

  for (let f = 1; f < frameCount - 1; f++) {
    // Local peak check
    if (flux[f] < flux[f - 1] || flux[f] < flux[f + 1]) continue;
    const start = Math.max(0, f - windowRadius);
    const end = Math.min(frameCount - 1, f + windowRadius);
    let avg = 0;
    for (let j = start; j <= end; j++) avg += flux[j];
    avg /= end - start + 1;

    if (flux[f] > Math.max(avg * sensitivity, maxFlux * 0.14)) {
      const timelineSec = clipStartSec + (f * hopSize) / sampleRate / speed;
      if (timelineSec - lastBeat >= minIntervalSec) {
        beats.push(Number(timelineSec.toFixed(3)));
        lastBeat = timelineSec;
      }
    }
  }
  return beats;
}

/** Lightweight fallback beat detection using precomputed waveform peaks. */
export function detectBeatsFromPeaks(
  peaks: number[],
  clipStartSec: number,
  clipDurationSec: number,
  minIntervalSec = 0.35
): number[] {
  if (peaks.length < 4 || clipDurationSec <= 0) return [];
  const avg = peaks.reduce((s, v) => s + v, 0) / peaks.length;
  const max = Math.max(...peaks);
  if (max < 0.02) return [];
  const threshold = Math.max(avg * 1.45, max * 0.55);
  const beats: number[] = [];
  let last = -Infinity;
  for (let i = 1; i < peaks.length - 1; i++) {
    if (peaks[i] >= threshold && peaks[i] >= peaks[i - 1] && peaks[i] >= peaks[i + 1]) {
      const t = clipStartSec + (i / peaks.length) * clipDurationSec;
      if (t - last >= minIntervalSec) {
        beats.push(Number(t.toFixed(3)));
        last = t;
      }
    }
  }
  return beats;
}

