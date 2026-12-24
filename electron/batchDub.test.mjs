import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const { createBatchDub, outputFor } = createRequire(import.meta.url)('./batchDub.cjs');

const setup = (overrides = {}) => {
  const calls = [];
  const batch = createBatchDub({
    run: async (action, payload, listen) => {
      calls.push([action, payload]);
      if (action === 'probe') return { filePath: payload.filePath };
      if (action === 'transcribe') {
        if (payload.videoPath.includes('silent')) return { segments: [] };
        return { segments: [{ index: 1, startSec: 0, endSec: 1, originalText: 'Hi', khmerText: '' }] };
      }
      if (action === 'dub_all') listen({ type: 'segment_dubbed', index: 1, audioPath: 'a.wav', status: 'OK' });
      if (action === 'export') return { outputPath: payload.outputPath };
      return {};
    },
    cancelRun: () => {},
    translate: async (items) => ({ ok: true, items: items.map((i) => ({ id: i.id, translated: 'សួស្តី' })) }),
    hasGeminiKey: () => false,
    stems: () => { throw new Error('not wanted'); },
    loadConfig: () => ({ ttsProvider: 'edge_tts' }),
    voiceSettings: () => ({}),
    exists: () => false,
    onState: () => {},
    ...overrides,
  });
  return { batch, calls };
};

describe('batch dubbing', () => {
  it('runs every step and carries a failure on to the next video', async () => {
    const { batch, calls } = setup();
    await batch.start({ files: ['silent.mp4', 'talk.mp4'], folder: 'out' }).done;
    expect(batch.state().items.map((i) => i.status)).toEqual(['failed', 'done']);
    const exported = calls.find(([action]) => action === 'export')[1];
    expect(exported.segments[0]).toMatchObject({ khmerText: 'សួស្តី', audioPath: 'a.wav' });
    expect(batch.state().running).toBe(false);
  });

  it('stops after Cancel', async () => {
    let batch;
    ({ batch } = setup({ translate: async () => { batch.cancel(); return { ok: false }; } }));
    await batch.start({ files: ['one.mp4', 'two.mp4'], folder: 'out' }).done;
    expect(batch.state().items.map((i) => i.status)).toEqual(['cancelled', 'cancelled']);
  });

  it('does not write over an earlier export', () => {
    expect(outputFor('out', 'a/clip.mp4', (file) => !file.endsWith('_2.mp4'))).toMatch(/clip_khmer_dub_2\.mp4$/);
  });

  it('separates stems BEFORE transcribing when keepBackground is enabled and passes clean vocals to STT', async () => {
    const order = [];
    let stemRuns = 0;
    const { batch, calls } = setup({
      loadConfig: () => ({ ttsProvider: 'edge_tts', keepBackground: true, highRecall: true }),
      stems: () => {
        stemRuns++;
        order.push('stems');
        return {
          promise: Promise.resolve([
            { role: 'vocals', path: '/tmp/clean-vocals.wav' },
            { role: 'music', path: '/tmp/clean-music.wav' },
          ]),
          cancel: () => {},
        };
      },
      run: async (action, payload, listen) => {
        order.push(action);
        calls.push([action, payload]);
        if (action === 'probe') return { filePath: payload.filePath };
        if (action === 'transcribe') {
          return { segments: [{ index: 1, startSec: 0, endSec: 1, originalText: 'Hi', khmerText: '' }] };
        }
        if (action === 'dub_all') listen({ type: 'segment_dubbed', index: 1, audioPath: 'a.wav', status: 'OK' });
        if (action === 'export') return { outputPath: payload.outputPath };
        return {};
      },
    });
    await batch.start({ files: ['bgm_talk.mp4'], folder: 'out' }).done;
    expect(batch.state().items[0].status).toBe('done');
    expect(stemRuns).toBe(1);
    expect(order.indexOf('stems')).toBeLessThan(order.indexOf('transcribe'));
    const transcribeCall = calls.find(([a]) => a === 'transcribe')[1];
    expect(transcribeCall.audioPath).toBe('/tmp/clean-vocals.wav');
    expect(transcribeCall.highRecall).toBe(true);
    const exportCall = calls.find(([a]) => a === 'export')[1];
    expect(exportCall.backgroundAudioPath).toBe('/tmp/clean-music.wav');
  });

  it('voices each line with the character who speaks at that time in that video', async () => {
    const { batch, calls } = setup({ loadConfig: () => ({ ttsProvider: 'voxcpm2' }) });
    await batch.start({
      files: ['talk.mp4'],
      folder: 'out',
      characters: [{ speakerId: 'CHAR_03', refWav: 'monk.wav', sourceVideo: 'talk.mp4', spans: [[0, 1]] }],
    }).done;
    const dub = calls.find(([a]) => a === 'dub_all')[1];
    expect(dub.segments[0].speakerId).toBe('CHAR_03');
    expect(dub.voices.CHAR_03.refWav).toBe('monk.wav');
  });

  it('applies characterOverrides and passes per-slot voices to dub_all in batch dubbing', async () => {
    const { batch, calls } = setup({
      loadConfig: () => ({
        ttsProvider: 'edge_tts',
        characterOverrides: { SPEAKER_01: { gender: 'female', slot: 'female' } },
      }),
      run: async (action, payload, listen) => {
        calls.push([action, payload]);
        if (action === 'probe') return { filePath: payload.filePath };
        if (action === 'transcribe') {
          return {
            segments: [
              {
                index: 1,
                startSec: 0,
                endSec: 1.5,
                originalText: 'Hello',
                khmerText: '',
                speakerId: 'SPEAKER_01',
                speaker: 'male',
                gender: 'male',
              },
            ],
          };
        }
        if (action === 'dub_all') listen({ type: 'segment_dubbed', index: 1, audioPath: 'a.wav', status: 'OK' });
        if (action === 'export') return { outputPath: payload.outputPath };
        return {};
      },
    });
    await batch.start({ files: ['override.mp4'], folder: 'out' }).done;
    const dubCall = calls.find(([a]) => a === 'dub_all')[1];
    expect(dubCall.segments[0]).toMatchObject({ speakerId: 'SPEAKER_01', gender: 'female', speaker: 'female' });
    expect(dubCall.voices.female.voice).toBe('km-KH-SreymomNeural');
    expect(dubCall.voices.child).toMatchObject({ voice: 'km-KH-SreymomNeural', pitch: '+24Hz' });
  });
});
