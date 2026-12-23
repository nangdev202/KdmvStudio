import { describe, expect, it } from 'vitest';
import { splitTtsCaptions } from './audioGenCaptions';
import { useTimelineStore } from '../store/useTimelineStore';

describe('splitTtsCaptions', () => {
  it('breaks long Khmer text between words and covers the whole audio', () => {
    const text = 'សួស្តី សូមស្វាគមន៍មកកាន់ប្រទេសកម្ពុជា។ ថ្ងៃនេះអាកាសធាតុល្អណាស់ ខ្ញុំចូលចិត្តញ៉ាំបាយជាមួយគ្រួសាររបស់ខ្ញុំ។';
    const made = splitTtsCaptions(text, 10);
    expect(made.length).toBeGreaterThan(1);
    expect(made.map(c => c.text).join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''));
    for (const c of made) expect(c.text).not.toMatch(/^[\u17b4-\u17d3]/);
    expect(made.at(-1)!.start + made.at(-1)!.duration).toBeCloseTo(10);
  });
});

describe('insertTtsWithCaptions', () => {
  it('adds the voiceover and its caption together', () => {
    useTimelineStore.getState().insertTtsWithCaptions(
      { trackId: 'audio-1', type: 'audio', src: 'voice.mp3', name: 'Voice', color: '#2F6F4E', startTime: 2, duration: 3, inPoint: 0, outPoint: 3, transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 } },
      'Hello there', true);
    const clips = useTimelineStore.getState().clips;
    expect(clips.map(c => c.type)).toEqual(['audio', 'text']);
    expect(clips[1]).toMatchObject({ name: 'Hello there', startTime: 2, duration: 3 });
  });
});
