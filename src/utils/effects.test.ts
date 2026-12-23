import { describe, expect, it } from 'vitest';
import { buildExportArgs, buildFfmpegEffectFilters } from '../../electron/ffmpegExport.cjs';
import { buildPreviewEffectStyle, EFFECT_PRESETS, effectsOf, newEffect, presetById, sampleEffectTracks } from './effects';
import { useTimelineStore } from '../store/useTimelineStore';

const clip = (id: string, type: string, extra: any = {}): any => ({
  id, type, trackId: `${type}-1`, src: type === 'effect' ? '' : `/m/${id}.mp4`, name: id, startTime: 0, duration: 4, inPoint: 0, outPoint: 4,
  transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, color: '#000', ...extra,
});
const graph = (clips: any[]) => {
  const { args } = buildExportArgs({ project: { clips, tracks: [] }, output: 'out.mp4', hasAudio: () => false });
  return { args, text: args[args.indexOf('-filter_complex') + 1] as string };
};

describe('effects', () => {
  it('draws every preset in both the preview and the export', () => {
    for (const preset of EFFECT_PRESETS) {
      const effect = newEffect(preset, 'e');
      const preview = buildPreviewEffectStyle([effect], 0.1);
      expect(preview.x || preview.y || preview.scale !== 1 || preview.filter || preview.overlays.length, preset.id).toBeTruthy();
      const made = buildFfmpegEffectFilters([effect]);
      expect(made.filters.length + made.zoom.length + made.x.length, preset.id).toBeGreaterThan(0);
    }
  });
  it('reads the single effect of older projects', () => {
    expect(effectsOf(clip('a', 'video', { effect: 'shake' }))).toMatchObject([{ presetId: 'shake', intensity: 50 }]);
    expect(effectsOf(clip('a', 'video', { effect: 'none' }))).toEqual([]);
  });
  it('exports from the original file, never the proxy', () => {
    const { args, text } = graph([clip('a', 'video', { proxySrc: '/cache/proxy.mp4', effects: [newEffect(presetById('invert')!, 'e')] })]);
    expect(args).toContain('/m/a.mp4');
    expect(args).not.toContain('/cache/proxy.mp4');
    expect(text).toContain('lutrgb');
  });
  it('applies an effect clip to the picture only while it runs, and adds no input for it', () => {
    const { args, text } = graph([clip('a', 'video'), clip('fx', 'effect', { startTime: 1, duration: 2, effects: [newEffect(presetById('shake')!, 'e')] })]);
    expect(args.filter(a => a === '-i')).toHaveLength(1);
    expect(text).toContain("enable='between(t,1,3)'");
    expect(text).toContain('sin(((t-1))*1*37)');
  });
  it('leaves out effects that are switched off', () => {
    expect(graph([clip('a', 'video', { effects: [{ ...newEffect(presetById('glitch')!, 'e'), enabled: false }] })]).text).not.toContain('rgbashift');
  });
});

describe('effect history', () => {
  it('records add, toggle and remove, and one step for a slider drag', () => {
    useTimelineStore.setState({ clips: [clip('a', 'video', { effect: 'glitch' })], past: [], future: [] });
    const store = () => useTimelineStore.getState();
    const list = () => store().clips[0].effects!;
    store().addClipEffect('a', presetById('grain')!);
    expect(list().map(e => e.presetId)).toEqual(['glitch', 'grain']);
    const id = list()[1].id;
    store().toggleClipEffect('a', id);
    expect(store().past).toHaveLength(2);
    const before = { tracks: store().tracks, clips: store().clips };
    store().previewClipEffect('a', id, { intensity: 60 });
    store().previewClipEffect('a', id, { intensity: 90 });
    expect(store().past).toHaveLength(2);
    store().commitPreview(before);
    store().updateClipEffect('a', id, { intensity: 90 });
    expect(store().past).toHaveLength(3);
    store().removeClipEffect('a', id);
    expect(list()).toHaveLength(1);
    store().undo();
    expect(list()[1].intensity).toBe(90);
  });
  it('puts effect clips on the effect track and deletes one that has no effects left', () => {
    useTimelineStore.setState({ tracks: [{ id: 'video-1', type: 'video', name: 'Video' }], clips: [], past: [], future: [] });
    useTimelineStore.getState().addEffectClip(presetById('tint')!, 2);
    const made = useTimelineStore.getState().clips[0];
    expect(made).toMatchObject({ type: 'effect', trackId: 'effect-1', startTime: 2, color: '#6B3FA0' });
    expect(useTimelineStore.getState().tracks).toHaveLength(2);
    useTimelineStore.getState().removeClipEffect(made.id, made.effects![0].id);
    expect(useTimelineStore.getState().clips).toHaveLength(0);
  });
});

describe('effect track', () => {
  const effectClip = (extra: any = {}) => clip('fx', 'effect', { startTime: 1, duration: 2, effects: [newEffect(presetById('invert')!, 'e')], ...extra });
  const exported = (track: object, subtitles?: string) => {
    const { args } = buildExportArgs({ project: { clips: [clip('a', 'video'), effectClip()], tracks: [{ id: 'effect-1', ...track }] }, output: 'out.mp4', hasAudio: () => false, subtitles });
    return args[args.indexOf('-filter_complex') + 1];
  };
  it('draws captions before the effects, so they are changed too', () => {
    const text = exported({}, 'captions.ass');
    expect(text.indexOf('ass=captions.ass')).toBeLessThan(text.indexOf('lutrgb'));
    expect(text).toContain("enable='between(t,1,3)'");
  });
  it('is off when its track is muted or hidden, and still renders when locked', () => {
    expect(exported({ muted: true })).not.toContain('lutrgb');
    expect(exported({ hidden: true })).not.toContain('lutrgb');
    expect(exported({ locked: true })).toContain('lutrgb');
  });
  it('samples the preview the same way', () => {
    const shake = effectClip({ id: 'two', effects: [newEffect(presetById('zoom-pulse')!, 'z')] });
    const both = sampleEffectTracks([effectClip(), shake], [], 1.5)!;
    expect(both.filter).toBe('invert(1)');
    expect(both.scale).toBeGreaterThan(1);
    expect(sampleEffectTracks([effectClip()], [], 3)).toBeUndefined();
    expect(sampleEffectTracks([effectClip()], [{ id: 'effect-1', muted: true }], 1.5)).toBeUndefined();
  });
  it('refuses edits while locked', () => {
    useTimelineStore.setState({ tracks: [{ id: 'effect-1', type: 'effect', name: 'Effect', locked: true }], clips: [effectClip()], past: [], selectedClipId: 'fx' });
    const store = useTimelineStore.getState();
    store.toggleClipEffect('fx', 'e'); store.removeClipEffect('fx', 'e'); store.addClipEffect('fx', presetById('grain')!);
    store.previewClipEffect('fx', 'e', { intensity: 1 }); store.updateClipEffect('fx', 'e', { intensity: 1 });
    store.addEffectClip(presetById('grain')!, 0); store.moveClip('fx', 9); store.duplicateSelected(); store.deleteSelected();
    expect(useTimelineStore.getState().clips).toEqual([effectClip()]);
    expect(useTimelineStore.getState().past).toHaveLength(0);
  });
});
