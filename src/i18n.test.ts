import { describe, expect, it } from 'vitest';
import { KHMER, translate, translateMessage } from './i18n';

describe('interface language', () => {
  it('translates to Khmer and leaves anything unknown in English', () => {
    expect(translate('km', 'Export')).toBe('នាំចេញ');
    expect(translate('en', 'Export')).toBe('Export');
    expect(translate('km', 'Not in the list')).toBe('Not in the list');
  });

  it('translates a status message at display time, keeping its numbers', () => {
    expect(translateMessage('km', 'Split all 3 captions to 2 lines of 40 characters.')).toBe('បានបំបែកអក្សររត់ទាំង 3 ជា 2 បន្ទាត់ ក្នុងមួយបន្ទាត់ 40 តួអក្សរ។');
    expect(translateMessage('en', 'No matches found.')).toBe('No matches found.');
    expect(translateMessage('km', 'spawn ffmpeg ENOENT')).toBe('spawn ffmpeg ENOENT');
  });

  it('has Khmer text in every entry', () => {
    expect(Object.entries(KHMER).filter(([, km]) => !/[ក-៿]/.test(km))).toEqual([]);
  });
});
