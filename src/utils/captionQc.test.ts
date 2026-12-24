import { describe, expect, it } from 'vitest';
import { joinPieces, lockTerms, restoreTerms, splitByTerms } from '../../electron/glossary';
import { translateSubtitlesBatch } from '../../electron/translateSubtitles';
import { generateAssSubtitles } from './assSubtitles';
import { enrichPipelineCues, fixCaptionQc, inspectCaptionQc, khmerSafeLineBreaks } from './captionQc';

const caption = (id: string, startTime: number, duration: number, name: string): any => ({
  id, type: 'text', trackId: 'text-1', src: '', name, startTime, duration, transform: { x: 0, y: 0 },
});

describe('caption QC', () => {
  it('reports speed, length and overlap', () => {
    const codes = inspectCaptionQc([caption('a', 0, 0.5, 'a fairly long line of words'), caption('b', 0.3, 9, 'ok')]).map((i) => `${i.clipId}:${i.code}`);
    expect(codes).toEqual(['a:duration-short', 'a:cps-high', 'a:overlap', 'b:duration-long']);
  });

  it('flags a break inside a Khmer syllable', () => {
    const broken = inspectCaptionQc([caption('a', 0, 3, 'ខ្\nមែរ'), caption('b', 4, 3, 'ក\nា')]);
    expect(broken.map((i) => i.severity)).toEqual(['error', 'error']);
  });

  it('never breaks inside a syllable, even in a word longer than the line', () => {
    const text = 'ស្ត្រីខ្មែរកំពុងសិក្សាភាសាខ្មែរនៅសាលារៀន។';
    for (let width = 4; width < 20; width++) {
      const lines = khmerSafeLineBreaks(text, width).split('\n');
      expect(lines.join('')).toBe(text);
      for (const line of lines) {
        expect(line).not.toMatch(/^[\u17B4-\u17D8\u17DD]/);
        expect(line.endsWith('\u17D2')).toBe(false);
      }
    }
  });
});

describe('term locks', () => {
  const glossary = [{ source: 'AI', translation: 'អេអាយ' }, { source: 'Kdmv Studio', translation: 'KdmvStudio' }];

  it('matches whole Latin words only', () => {
    expect(splitByTerms('He said AI in kdmv studio', glossary).filter((p) => p.locked).map((p) => p.text)).toEqual(['អេអាយ', 'KdmvStudio']);
  });

  it('notices a token the translator lost', () => {
    const { locked } = lockTerms(splitByTerms('Use AI now', glossary));
    expect(restoreTerms('ប្រើ ZXQLOCK 0 QXZ ឥឡូវ', locked)).toBe('ប្រើ អេអាយ ឥឡូវ');
    expect(restoreTerms('ប្រើ ឥឡូវ', locked)).toBeNull();
    expect(joinPieces(['Use', 'AI', '.'], 'en')).toBe('Use AI.');
  });

  it('keeps the term when the service drops the token', async () => {
    const fetchImpl = (async (url: string) => {
      const q = new URL(url).searchParams.get('q')!;
      const out = q.includes('ZXQLOCK') ? 'បាត់' : `km:${q}`;
      return { ok: true, json: async () => [[[out]]] };
    }) as unknown as typeof fetch;
    const res = await translateSubtitlesBatch({ items: [{ id: '1', text: 'Use AI now' }], sourceLang: 'en', targetLang: 'km', provider: 'google', glossary }, fetchImpl);
    expect(res.items[0].translated).toBe('km:Useអេអាយkm:now');
    expect(res.failedIds).toEqual([]);
  });
});

describe('ASS highlight styles', () => {
  const words = ['one', 'two', 'three.', 'four'].map((word, i) => ({ word, start: i, end: i + 0.8 }));
  const clip = { ...caption('a', 0, 4, 'one two three. four'), captionWords: words, textStyle: { karaokeHighlight: true } };

  it('highlights phrases in the chosen colour', () => {
    const ass = generateAssSubtitles({ clips: [clip] }, { highlightMode: 'phrase', highlightColor: '#FF0000' });
    expect(ass).toContain('{\\kf280}one two three.');
    expect(ass).toContain('\\c&H000000FF&');
  });

  it('keeps pauses and does not add spaces inside Khmer text', () => {
    const khmer = { ...caption('b', 0, 3, 'ភាសាខ្មែរ'), textStyle: { karaokeHighlight: true }, captionWords: [{ word: 'ភាសា', start: 0, end: 1 }, { word: 'ខ្មែរ', start: 1.5, end: 2 }] };
    expect(generateAssSubtitles({ clips: [khmer] })).toContain('{\\kf100}ភាសា{\\k50}{\\kf50}ខ្មែរ');
  });
});

describe('post-transcription enrichment & low-confidence / clipped-word QC', () => {
  it('flags low-confidence and clipped-word segments and safely lengthens clipped trailing words', () => {
    const c1 = {
      ...caption('low', 0, 2, 'សួស្តីបងប្អូន'),
      inPoint: 0,
      outPoint: 2,
      asrConfidence: 0.31,
      captionWords: [
        { word: 'សួស្តី', start: 0.1, end: 0.9 },
        { word: 'បងប្អូន', start: 1.0, end: 2.35 }, // extends past end (2.0s)
      ],
    };
    const issues = inspectCaptionQc([c1]);
    expect(issues.map((i) => i.code)).toEqual(['low-confidence', 'clipped-words']);

    const { captions } = fixCaptionQc([c1]);
    expect(captions[0].duration).toBeCloseTo(2.35, 2);
  });

  it('estimates speaking rate, pauses, QC flags, and pre-maps Khmer neural voices per detected character', () => {
    const { cues, speakerVoices, speakerProfiles, summary } = enrichPipelineCues(
      [
        {
          cueId: 'cue-1',
          groupId: 'g-1',
          startSec: 0.5,
          endSec: 2.5,
          sourceText: 'Hello everyone',
          khmerText: 'សួស្តីអ្នកទាំងអស់គ្នា',
          speakerId: 'SPEAKER_01',
          gender: 'male',
          genderConfidence: 0.9,
          asrConfidence: 0.88,
          status: 'translated',
        },
        {
          cueId: 'cue-2',
          groupId: 'g-2',
          startSec: 3.1,
          endSec: 5.1,
          sourceText: 'Welcome back',
          khmerText: 'សូមស្វាគមន៍ការត្រឡប់មកវិញ',
          speakerId: 'SPEAKER_02',
          gender: 'female',
          genderConfidence: 0.93,
          asrConfidence: 0.34,
          words: [
            { word: 'សូមស្វាគមន៍', start: 3.1, end: 3.12 }, // squashed 20ms clipped onset word
            { word: 'ការត្រឡប់មកវិញ', start: 3.2, end: 5.0 },
          ],
          status: 'translated',
        },
      ],
      { targetLanguage: 'km', provider: 'voxcpm2_local' }
    );

    expect(speakerVoices).toEqual({
      SPEAKER_01: 'km-KH-PisethNeural',
      SPEAKER_02: 'km-KH-SreymomNeural',
    });
    expect(speakerProfiles.SPEAKER_02.mode).toBe('design');
    expect(cues[0].assignedVoiceId).toBe('km-KH-PisethNeural');
    expect(cues[1].assignedVoiceId).toBe('km-KH-SreymomNeural');
    expect(cues[0].pauseAfterSec).toBeCloseTo(0.6, 2);
    expect(cues[1].pauseBeforeSec).toBeCloseTo(0.6, 2);
    // Khmer grapheme boundaries vary across ICU versions. Check the actual two-second rate.
    const segments = new Intl.Segmenter('km', { granularity: 'grapheme' }).segment(cues[0].khmerText!);
    expect(cues[0].speakingRateCps).toBe(Array.from(segments).length / 2);
    expect(cues[1].lowConfidence).toBe(true);
    expect(cues[1].clippedWords).toBe(true);
    expect(summary.lowConfidenceCount).toBe(1);
    expect(summary.clippedWordCount).toBe(1);
    expect(summary.qcIssues.map((i) => i.code)).toEqual(expect.arrayContaining(['low-confidence', 'clipped-words']));
  });
});
