import { describe, expect, it } from 'vitest';
import {
  buildAssFilterArg,
  buildAssSubtitles,
  formatAssTime,
  generateAssSubtitles,
  hexToAssColor,
  parseAssSpeakerEvents,
} from './assSubtitles';

const clip: any = {
  id: 'caption-1',
  trackId: 'text-1',
  type: 'text',
  src: '',
  startTime: 2.5,
  duration: 2,
  inPoint: 0,
  outPoint: 2,
  transform: { x: 10, y: 20, scale: 1, rotation: 0, opacity: 1 },
  name: 'សួស្តី world',
  textStyle: { fontFamily: 'Kantumruy Pro', karaokeHighlight: true },
  captionWords: [
    { word: 'សួស្តី', start: 2.5, end: 3.1 },
    { word: 'world', start: 3.1, end: 4.5 },
  ],
};

describe('ASS subtitles', () => {
  it('converts UI colors to ASS BGR', () => {
    expect(hexToAssColor('#00C4CC')).toBe('&H00CCC400&');
    expect(hexToAssColor('#F4F4F6')).toBe('&H00F6F4F4&');
  });

  it('formats ASS time', () => {
    expect(formatAssTime(2.5)).toBe('0:00:02.50');
    expect(formatAssTime(65.125)).toBe('0:01:05.13');
  });

  it('includes font, colors, position, and karaoke durations', () => {
    const ass = generateAssSubtitles({ tracks: [], clips: [clip] }, { defaultFontName: 'Kantumruy Pro', karaokeHighlight: true });
    expect(ass).toContain('Kantumruy Pro');
    expect(ass).toContain('&H00CCC400&');
    expect(ass).toContain('&H00F6F4F4&');
    expect(ass).toContain('Dialogue: 0,0:00:02.50,0:00:04.50');
    expect(ass).toContain('\\kf60');
    expect(ass).toContain('\\kf140');
  });

  it('falls back to static dialogue', () => {
    const noWords = generateAssSubtitles(
      { tracks: [], clips: [{ ...clip, captionWords: [] }] },
      { defaultFontName: 'Kantumruy Pro', karaokeHighlight: true }
    );
    const off = generateAssSubtitles(
      { tracks: [], clips: [{ ...clip, textStyle: { ...clip.textStyle, karaokeHighlight: false } }] },
      { defaultFontName: 'Kantumruy Pro', karaokeHighlight: false }
    );
    expect(noWords).not.toContain('\\kf');
    expect(off).not.toContain('\\kf');
    expect(noWords).toContain('សួស្តី world');
    expect(off).toContain('សួស្តី world');
  });

  it('retains speakerId, gender, and confidence in ASS Actor/Effect fields while keeping Kantumruy Pro formatting', () => {
    const speakerClips: any[] = [
      {
        ...clip,
        id: 'sp-1',
        name: 'ស្ត្រីខ្មែរនិយាយ',
        textStyle: { fontFamily: 'Inter', karaokeHighlight: false }, // Khmer text must still enforce Kantumruy Pro!
        speakerId: 'SPEAKER_01',
        detectedGender: 'female',
        genderConfidence: 0.91,
      },
      {
        ...clip,
        id: 'sp-2',
        startTime: 5,
        name: 'កុមារឆ្លើយតប',
        textStyle: { fontFamily: 'Kantumruy Pro', karaokeHighlight: false },
        speakerId: 'SPEAKER_02',
        detectedGender: 'child',
        genderConfidence: 0.84,
      },
    ];
    const ass = buildAssSubtitles({ tracks: [], clips: speakerClips });
    expect(ass).toContain('; KdmvSpeaker: SPEAKER_01 gender=female confidence=0.91');
    expect(ass).toContain('; KdmvSpeaker: SPEAKER_02 gender=child confidence=0.84');
    // Khmer text must use Kantumruy Pro even when clip.textStyle.fontFamily was Inter, and visible text has no bracket noise
    expect(ass).toContain('\\fnKantumruy Pro');
    expect(ass).not.toContain('[SPEAKER_01]');

    const events = parseAssSpeakerEvents(ass);
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ speakerId: 'SPEAKER_01', gender: 'female', confidence: 0.91 });
    expect(events[0].rawText).toContain('ស្ត្រីខ្មែរនិយាយ');
    expect(events[1]).toMatchObject({ speakerId: 'SPEAKER_02', gender: 'child', confidence: 0.84 });
  });

  it('escapes Windows paths and fontsdir', () => {
    expect(buildAssFilterArg('C:\\Media Files\\captions.ass', 'D:\\Fonts')).toBe(
      "ass='C\\:\\\\Media Files\\\\captions.ass':fontsdir='D\\:\\\\Fonts'"
    );
  });
});
