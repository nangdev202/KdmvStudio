import { describe, expect, it } from 'vitest';
import { parseSrt } from './srtSubtitles';

describe('parseSrt with two languages', () => {
  it('pairs Khmer with a source language that has no Latin letters', () => {
    const [cue] = parseSrt('1\n00:00:01,000 --> 00:00:02,000\nខ្ញុំមិនអីទេ។\n我没事\n');
    expect(cue.text).toBe('ខ្ញុំមិនអីទេ។');
    expect(cue.secondaryText).toBe('我没事');
  });
});
