import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { buildProfile, parseGpu } = require('./deviceProfile.cjs');

const host = { cpuModel: 'Test CPU', cpuCores: 8, ramGb: 8, arch: 'x64', platform: 'win32' };

describe('device profile', () => {
  it('reads the graphics card from nvidia-smi', () => {
    expect(parseGpu('NVIDIA GeForce GTX 1050, 2048, 551.23\n')).toEqual({ name: 'NVIDIA GeForce GTX 1050', vramGb: 2, driver: '551.23' });
    expect(parseGpu(null)).toBeNull();
  });

  it('accepts the minimum computer: i7 7th gen, 8 GB, GTX 1050', () => {
    const found = buildProfile({ ...host, gpu: { name: 'GTX 1050', vramGb: 2 }, hwEncoder: 'h264_nvenc' });
    expect(found.meetsMinimum).toBe(true);
    expect(found.tier).toBe('balanced');
    expect(found.localVoiceFits).toBe(false);
    expect(found.recommended).toMatchObject({ whisperModel: 'small', voxcpmDevice: 'cpu', hardwareAcceleration: true });
  });

  it('says what is missing on a weaker computer', () => {
    const found = buildProfile({ ...host, cpuCores: 4, ramGb: 4 });
    expect(found.requirements.filter((item) => !item.ok).map((item) => item.id)).toEqual(['cpu', 'ram', 'gpu']);
    expect(found.recommended).toMatchObject({ tier: 'lite', whisperModel: 'tiny', proxyConcurrency: 1 });
  });

  it('uses the local voice on the graphics card when it fits', () => {
    const found = buildProfile({ ...host, cpuCores: 24, ramGb: 16, gpu: { name: 'RTX 3050', vramGb: 6 }, hwEncoder: 'h264_nvenc' });
    expect(found.recommended).toMatchObject({ tier: 'ultra', voxcpmDevice: 'cuda', whisperModel: 'large-v3-turbo' });
  });
});
