import { describe, expect, it } from 'vitest';
import { joinPieces, lockTerms, restoreTerms, splitByTerms } from '../../electron/glossary';
import { translateSubtitlesBatch } from '../../electron/translateSubtitles';
import { generateAssSubtitles } from './assSubtitles';
import { inspectCaptionQc, khmerSafeLineBreaks } from './khmerCaptions';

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
