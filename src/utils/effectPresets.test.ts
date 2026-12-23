import { describe, expect, it } from 'vitest';
import { readPresets, toPreset } from './effectPresets';
import { newEffect, presetById } from './effects';
import { useTimelineStore } from '../store/useTimelineStore';

const effects = ['tint', 'shake'].map(id => newEffect(presetById(id)!, id));

describe('custom effect presets', () => {
  it('skips damaged entries and files without any', () => {
    const good = toPreset(' ស្អាត ', effects, 'p');
    expect(good.name).toBe('ស្អាត');
    expect(readPresets([good, null, { id: 'x', name: 'bad', effects: [{}] }, { id: 'y', name: 'empty', effects: [] }])).toEqual([good]);
    expect(readPresets(undefined)).toEqual([]);
  });
  it('saves a stack, applies it with new ids, and can rename and delete it', () => {
    const video: any = { id: 'a', trackId: 'video-1', type: 'video', src: '/a.mp4', name: 'a', startTime: 0, duration: 2, inPoint: 0, outPoint: 2, color: '', effects };
    useTimelineStore.setState({ clips: [video, { ...video, id: 'b', effects: [] }], customEffectPresets: [], past: [] });
    const store = () => useTimelineStore.getState();
    store().saveEffectPreset('a', 'My look');
    const preset = store().customEffectPresets[0];
    store().addClipEffect('b', preset);
    const applied = store().clips[1].effects!;
    expect(applied.map(e => e.presetId)).toEqual(['tint', 'shake']);
    expect(applied.map(e => e.id)).not.toContain('tint');
    store().renameEffectPreset(preset.id, 'ថ្មី');
    expect(store().customEffectPresets[0].name).toBe('ថ្មី');
    store().deleteEffectPreset(preset.id);
    expect(store().customEffectPresets).toEqual([]);
    expect(store().clips[1].effects).toHaveLength(2);
  });
});
