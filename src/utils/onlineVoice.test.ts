import { expect, it } from 'vitest';
import { onlinePatch, onlineRequest } from './onlineVoice';
import type { TranslatorSettings } from '../types/translator';

const line = { index: 1, startSec: 1, endSec: 3, originalText: 'a', khmerText: ' ក ', status: 'Translated' };
const settings = { khmerVoice: 'voxcpm2-male', speechSpeed: 1 } as TranslatorSettings;

it('asks only the online engine, with the profile of the line', () => {
  const request = onlineRequest({ ...line, speaker: 'female' }, settings);
  expect(request.route?.fallbackOrder).toEqual([]);
  expect(request.targetDurationMs).toBe(2000);
  expect(request.voiceProfile?.designPrompt).toContain('woman');
});

it('clones the chosen recording and marks long or failed lines', () => {
  const request = onlineRequest(line, { ...settings, voiceRefs: { male: 'me.wav' } });
  expect(request.voiceProfile).toMatchObject({ mode: 'clone', referenceAudioPath: 'me.wav' });
  expect(onlinePatch(line, { ok: true, filePath: 'a.wav', durationSec: 4 }).status).toBe('overflow');
  expect(onlinePatch(line, { ok: false }).status).toBe('error');
});
