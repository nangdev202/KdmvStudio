import { describe, expect, it, vi } from 'vitest';
import { AiRouteError, providerChain, routeItems, runRoute } from './aiRouter';

describe('providerChain', () => {
  it('uses Gemini first when there is a key, and Google Translate after it', () => {
    expect(providerChain('translate', { hasGeminiKey: true })).toEqual(['gemini', 'google']);
    expect(providerChain('translate')).toEqual(['google']);
    expect(providerChain('translate', { aiKeys: ['openai', 'anthropic'] })).toEqual(['openai', 'anthropic', 'google']);
    expect(providerChain('translate', { preferred: 'anthropic', hasGeminiKey: true, aiKeys: ['anthropic'] })).toEqual(['anthropic', 'gemini', 'google']);
  });

  it('keeps work meant for this computer off the internet unless allowed', () => {
    expect(providerChain('translate', { preferred: 'nllb', hasGeminiKey: true })).toEqual(['nllb']);
    expect(providerChain('voiceover', { preferred: 'voxcpm2_local' })).toEqual(['voxcpm2_local']);
    expect(providerChain('voiceover', { preferred: 'voxcpm2_local', allowCloudFallback: true })).toEqual(['voxcpm2_local', 'voxcpm2_remote', 'edge_tts']);
  });

  it('honours the configured voice fallback order after the preferred provider',()=>{
    expect(providerChain('voiceover',{preferred:'voxcpm2_local',allowCloudFallback:true,fallbackOrder:['edge_tts','voxcpm2_remote','voxcpm2_local']})).toEqual(['voxcpm2_local','edge_tts','voxcpm2_remote']);
  });

  it('offers the built-in engine only for the languages it has', () => {
    expect(providerChain('asr', { language: 'km' })).toEqual(['faster_whisper', 'builtin_whisper']);
    expect(providerChain('asr', { language: 'th' })).toEqual(['faster_whisper']);
    expect(providerChain('asr', { language: 'th', desktop: false })).toEqual([]);
  });
});

describe('fallback', () => {
  it('moves to the next provider when one fails', async () => {
    const run = vi.fn(async (provider: string) => {
      if (provider === 'gemini') throw new Error('HTTP 429');
      return 'ok';
    });
    await expect(runRoute(['gemini', 'google'], run)).resolves.toEqual({
      value: 'ok',
      provider: 'google',
      attempts: [{ provider: 'gemini', error: 'HTTP 429' }],
    });
  });

  it('reports every failure when none succeeds', async () => {
    const run = async () => {
      throw new Error('down');
    };
    await expect(runRoute(['gemini', 'google'], run)).rejects.toThrow(AiRouteError);
    await expect(runRoute(['gemini', 'google'], run)).rejects.toThrow('Gemini: down · Google Translate: down');
  });

  it('does not fall back after a cancel', async () => {
    const run = vi.fn(async () => {
      throw new Error('cancelled');
    });
    await expect(runRoute(['gemini', 'google'], run, () => true)).rejects.toThrow('cancelled');
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('sends only the items that failed to the next provider', async () => {
    const seen: string[][] = [];
    const result = await routeItems(['gemini', 'google'], [{ id: 'a' }, { id: 'b' }], async (provider, items) => {
      seen.push(items.map((i) => i.id));
      return { done: new Map(provider === 'gemini' ? [['a', 'A']] : [['b', 'B']]) };
    });
    expect(seen).toEqual([['a', 'b'], ['b']]);
    expect([...result.done]).toEqual([['a', 'A'], ['b', 'B']]);
    expect(result.errors.size).toBe(0);
    expect(result.used).toEqual(['gemini', 'google']);
  });
});
