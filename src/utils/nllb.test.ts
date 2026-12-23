import { describe, expect, it } from 'vitest';
import { nllbCodes } from './nllb';

describe('nllbCodes', () => {
  it('finds the source language from the writing', () => {
    expect(nllbCodes(['大家好'], 'auto', 'km')).toEqual({ from: 'zho_Hans', to: 'khm_Khmr' });
    expect(nllbCodes(['歡迎來到我們的課堂'], 'auto', 'km').from).toBe('zho_Hant');
    expect(nllbCodes(['こんにちは世界'], 'auto', 'en').from).toBe('jpn_Jpan');
    expect(nllbCodes(['Xin chào các bạn, rất vui được gặp'], 'auto', 'km').from).toBe('vie_Latn');
  });
  it('keeps the language that was chosen', () => {
    expect(nllbCodes(['Bonjour'], 'fr', 'km').from).toBe('fra_Latn');
  });
});
