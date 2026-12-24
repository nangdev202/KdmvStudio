import { describe, expect, it } from 'vitest';
import { generateSrtSubtitles, parseSrt } from './srtSubtitles';

describe('parseSrt and generateSrtSubtitles with bilingual text and speaker metadata', () => {
  it('pairs Khmer with a source language that has no Latin letters', () => {
    const [cue] = parseSrt('1\n00:00:01,000 --> 00:00:02,000\nខ្ញុំមិនអីទេ។\n我没事\n');
    expect(cue.text).toBe('ខ្ញុំមិនអីទេ។');
    expect(cue.secondaryText).toBe('我没事');
  });

  it('retains character/speakerId and gender in .srt export and round-trips without breaking Khmer bilingual lines', () => {
    const exported = generateSrtSubtitles([
      {
        startTime: 1,
        duration: 2,
        name: 'សួស្តីបងប្អូន',
        secondaryText: '大家好',
        speakerId: 'SPEAKER_01',
        detectedGender: 'female',
      },
      {
        startTime: 4,
        duration: 1.5,
        name: 'បាទ អរគុណច្រើន។',
        speakerId: 'SPEAKER_02',
        detectedGender: 'male',
      },
    ]);

    // ASCII space separates [SPEAKER_01:female] from Khmer script so Kantumruy Pro shaping is untouched
    expect(exported).toContain('[SPEAKER_01:female] សួស្តីបងប្អូន\n大家好');
    expect(exported).toContain('[SPEAKER_02:male] បាទ អរគុណច្រើន។');

    const roundTripped = parseSrt(exported);
    expect(roundTripped).toEqual([
      {
        start: 1,
        end: 3,
        text: 'សួស្តីបងប្អូន',
        secondaryText: '大家好',
        speakerId: 'SPEAKER_01',
        gender: 'female',
      },
      {
        start: 4,
        end: 5.5,
        text: 'បាទ អរគុណច្រើន។',
        speakerId: 'SPEAKER_02',
        gender: 'male',
      },
    ]);
  });

  it('does not misclassify non-speaker tags such as [Music]', () => {
    const [cue] = parseSrt('1\n00:00:00,000 --> 00:00:02,000\n[Music]\n');
    expect(cue.speakerId).toBeUndefined();
    expect(cue.text).toBe('[Music]');
  });
});
