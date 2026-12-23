import { describe, expect, it } from 'vitest';
import { buildFfmpegEffectFilters } from '../../electron/ffmpegExport.cjs';
import { EFFECT_PRESETS, buildPreviewEffectStyle, newEffect } from './effects';

describe('effect filter builders', () => {
  it('builds preview and FFmpeg output for every built-in preset', () => {
    for (const preset of EFFECT_PRESETS) {
      const effect = newEffect(preset, `${preset.id}-test`);
      const preview = buildPreviewEffectStyle([effect], 0.1);
      const ffmpeg = buildFfmpegEffectFilters([effect], { time: 't', id: preset.id });

      expect(preview).toMatchObject({ scale: expect.any(Number), filter: expect.any(String) });
      expect(() => ffmpeg).not.toThrow();
      expect([...ffmpeg.filters, ...ffmpeg.zoom, ...ffmpeg.x, ...ffmpeg.y].length).toBeGreaterThan(0);
    }
  });

  it('gives the same output for the same input, at fixed values', () => {
    const at = (id: string, intensity = 50) => ({ ...newEffect(EFFECT_PRESETS.find((p) => p.id === id)!, id), intensity });
    expect(buildPreviewEffectStyle([at('soft-blur', 30)], 0).filter).toBe(`blur(${(20 * 0.3) / 10.8}cqmin)`);
    expect(buildPreviewEffectStyle([at('invert', 100)], 0).filter).toBe('invert(1)');
    expect(buildPreviewEffectStyle([at('shake', 100)], 0.5)).toMatchObject({ x: 24 * Math.sin(18.5), y: 18 * Math.cos(14.5) });
    expect(buildPreviewEffectStyle([at('zoom-pulse', 100)], 0.5).scale).toBeCloseTo(1.2, 10);
    for (const preset of EFFECT_PRESETS) {
      expect(buildFfmpegEffectFilters([at(preset.id)], { time: 't', id: 'x' })).toEqual(buildFfmpegEffectFilters([at(preset.id)], { time: 't', id: 'x' }));
      expect(buildPreviewEffectStyle([at(preset.id)], 1.25)).toEqual(buildPreviewEffectStyle([at(preset.id)], 1.25));
    }
  });

  it('ignores disabled effects', () => {
    const effect = { ...newEffect(EFFECT_PRESETS.find(p => p.id === 'rgb-split')!), enabled: false };
    expect(buildPreviewEffectStyle([effect], 0.1)).toEqual({ x: 0, y: 0, scale: 1, filter: '', overlays: [] });
    expect(buildFfmpegEffectFilters([effect])).toEqual({ filters: [], zoom: [], x: [], y: [] });
  });

  it('clamps intensity to 0..100 in preview and FFmpeg output', () => {
    const preset = EFFECT_PRESETS.find(p => p.id === 'rgb-split')!;
    const low = buildPreviewEffectStyle([{ ...newEffect(preset), intensity: -500 }], 0.1);
    const zero = buildPreviewEffectStyle([{ ...newEffect(preset), intensity: 0 }], 0.1);
    const high = buildPreviewEffectStyle([{ ...newEffect(preset), intensity: 500 }], 0.1);
    const full = buildPreviewEffectStyle([{ ...newEffect(preset), intensity: 100 }], 0.1);
    expect(low).toEqual(zero);
    expect(high).toEqual(full);
    expect(JSON.stringify(buildFfmpegEffectFilters([{ ...newEffect(preset), intensity: -1 }]))).not.toContain('NaN');
    expect(JSON.stringify(buildFfmpegEffectFilters([{ ...newEffect(preset), intensity: 101 }]))).not.toContain('NaN');
  });

  it('produces shake motion during playback', () => {
    const effect = newEffect(EFFECT_PRESETS.find(p => p.id === 'shake')!);
    const style = buildPreviewEffectStyle([effect], 0.1);
    expect(Math.abs(style.x) + Math.abs(style.y)).toBeGreaterThan(0);
    const ffmpeg = buildFfmpegEffectFilters([effect]);
    expect(ffmpeg.x.join(',')).toMatch(/sin/);
    expect(ffmpeg.y.join(',')).toMatch(/cos/);
  });

  it('produces RGB shift preview and a valid FFmpeg chain', () => {
    const effect = newEffect(EFFECT_PRESETS.find(p => p.id === 'rgb-split')!);
    const style = buildPreviewEffectStyle([effect], 0.1);
    expect(style.filter).toMatch(/drop-shadow/);
    const ffmpeg = buildFfmpegEffectFilters([effect]);
    expect(ffmpeg.filters.join(',')).toMatch(/rgbashift/);
  });

  it('uses the expected FFmpeg primitives for the relevant presets', () => {
    const ids = ['soft-blur', 'grain', 'soft-glow', 'invert'];
    const filters = ids.flatMap(id => buildFfmpegEffectFilters([newEffect(EFFECT_PRESETS.find(p => p.id === id)!)]).filters).join(',');
    expect(filters).toMatch(/gblur/);
    expect(filters).toMatch(/noise/);
    expect(filters).toMatch(/brightness|lutrgb/);
    expect(filters).toMatch(/lutrgb/);
  });
});
