import { describe, expect, it } from 'vitest';
import { applyCaptionPresetToClip } from './captionPresetResolver';
import { CAPTION_STYLE_PRESETS } from '../types/captionPresets';
import { useTimelineStore } from '../store/useTimelineStore';

const caption: any = { id: 'a', trackId: 'text-1', type: 'text', src: '', name: 'សួស្តី', startTime: 0, duration: 2, transform: { x: 0, y: 0 }, textStyle: { stroke: 7, secondaryColor: '#B85D19' } };

describe('caption preset outline', () => {
  it('sets the outline that the preview and export read', () => {
    const preset = CAPTION_STYLE_PRESETS.find(p => p.style.strokeWidth !== undefined)!;
    const out = applyCaptionPresetToClip(caption, preset.id);
    expect(out.textStyle!.stroke).toBe(preset.style.strokeWidth);
    expect(out.textStyle!.secondaryColor).toBe('#B85D19');
  });
  it('survives saving a custom preset and applying it to another caption', () => {
    useTimelineStore.setState({ clips: [caption, { ...caption, id: 'b', textStyle: { stroke: 0 } }], customCaptionPresets: [], past: [] });
    useTimelineStore.getState().saveCustomCaptionPreset('Mine', 'a');
    useTimelineStore.getState().applyCustomCaptionPreset(useTimelineStore.getState().customCaptionPresets[0].id, 'all-subtitles');
    expect(useTimelineStore.getState().clips[1].textStyle!.stroke).toBe(7);
  });
});
