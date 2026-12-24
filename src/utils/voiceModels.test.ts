import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { clipBadges, lineVoiceProfile, profileFromModel, voiceModelRecord } from './voiceModels';
import { voicesForWorker } from './characterVoices';
import { onlineRequest } from './onlineVoice';
import { useTranslatorStore } from '../store/useTranslatorStore';
import { useProjectStore } from '../store/useProjectStore';
import { useVoiceLibraryStore } from '../store/useVoiceLibraryStore';
import type { TranslatorSegment, TranslatorSettings } from '../types/translator';

const require = createRequire(import.meta.url);
const projectIo = require('../../electron/projectIo.cjs');
const library = require('../../electron/voiceLibrary.cjs');

const info = {
  characterId: 'CHAR_01', name: 'Monk', gender: 'male' as const, videoPath: 'C:/film.mp4', referenceAudioPath: 'C:/r/CHAR_01.wav',
  clips: [{ path: 'C:/r/01.wav', durationSec: 4, snrDb: 25 }], now: new Date('2026-12-24T10:00:00Z'),
};
const monk = voiceModelRecord(info);
const line = (patch: Partial<TranslatorSegment> = {}): TranslatorSegment => ({
  index: 1, startSec: 0, endSec: 3, speakerId: 'CHAR_02', speaker: 'male', originalText: 'a', khmerText: 'ក', status: 'OK', audioPath: 'old.wav', ...patch,
});
const settings = { khmerVoice: 'voxcpm2-male', speechSpeed: 1 } as TranslatorSettings;
const folders: string[] = [];
const temp = () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'kdmv-models-'));
  folders.push(folder);
  return folder;
};
afterEach(() => folders.splice(0).forEach((f) => fs.rmSync(f, { recursive: true, force: true })));

describe('voice model records', () => {
  it('say honestly whether a model was made', () => {
    expect(monk).toMatchObject({ status: 'fallback-ref-only', provider: 'local-python', modelOrRefId: info.referenceAudioPath, sampleRate: 44100, createdAt: '2026-12-24T10:00:00.000Z' });
    expect(voiceModelRecord({ ...info, registration: { ok: true, method: 'registered', voiceId: 'v7' } })).toMatchObject({ status: 'ready', provider: 'voxcpm-remote', modelOrRefId: 'v7' });
    expect(voiceModelRecord({ ...info, registration: { ok: true, method: 'registered', voiceId: 'C:/m/CHAR_01.pth' } })).toMatchObject({ status: 'ready', provider: 'local-python' });
    expect(voiceModelRecord({ ...info, registration: { ok: false, error: 'offline' } })).toMatchObject({ status: 'fallback-ref-only', note: 'offline' });
    expect(voiceModelRecord({ ...info, referenceAudioPath: '', clips: [] }).status).toBe('failed');
  });

  it('badge clips by length and noise', () => {
    expect(clipBadges({ path: 'a', durationSec: 2, snrDb: 8 })).toEqual({ tone: 'poor', snr: 'SNR 8 dB', short: true });
    expect(clipBadges({ path: 'a', durationSec: 5, snrDb: 14 }).tone).toBe('fair');
    expect(clipBadges({ path: 'a', durationSec: 5, snrDb: 30 }).tone).toBe('good');
  });

  it('let a model picked for one line win over its character', () => {
    const models = { [monk.id]: monk };
    const picked = line({ voiceModelId: monk.id, voiceOverride: true });
    expect(lineVoiceProfile(picked, {}, models, 'C:/other.mp4')?.referenceAudioPath).toBe(info.referenceAudioPath);
    expect(lineVoiceProfile(line(), { CHAR_02: profileFromModel(monk) }, models, 'C:/film.mp4')).toBeDefined();
    expect(lineVoiceProfile(line({ voiceOverride: true }), { CHAR_02: profileFromModel(monk) }, models, 'C:/film.mp4')).toBeUndefined();
    expect(voicesForWorker('voxcpm2', settings, 'C:/film.mp4', [picked], {}, models)[`model:${monk.id}`].refWav).toBe(info.referenceAudioPath);
    expect(onlineRequest(picked, settings, undefined, {}, models).voiceProfile?.referenceAudioPath).toBe(info.referenceAudioPath);
  });

  it('drop the picked model when the line gets another voice or character', () => {
    useTranslatorStore.setState({ segments: [line()], characters: [] });
    const store = () => useTranslatorStore.getState();
    store().setLineVoice(1, `model:${monk.id}`);
    expect(store().segments[0]).toMatchObject({ voiceModelId: monk.id, voiceOverride: true, audioPath: null });
    store().setLineVoice(1, 'female');
    expect(store().segments[0]).toMatchObject({ voiceModelId: undefined, speaker: 'female' });
    store().setLineVoice(1, `model:${monk.id}`);
    store().reassignLines([1], 'CHAR_03');
    expect(store().segments[0].voiceModelId).toBeUndefined();
  });
});

describe('keeping voice models', () => {
  const real = () => {
    const root = temp();
    const [video, joined, clip] = ['film.mp4', 'joined.wav', 'clip.wav'].map((n) => path.join(root, n));
    for (const file of [video, joined, clip]) fs.writeFileSync(file, path.basename(file));
    const model = voiceModelRecord({ ...info, videoPath: video, referenceAudioPath: joined, clips: [{ path: clip, durationSec: 4, snrDb: 25 }] });
    return { root, video, model };
  };

  it('replaces only that character’s earlier record for the video', () => {
    useProjectStore.setState({ voiceModels: {} });
    const set = useProjectStore.getState().setVoiceModel;
    set(monk.id, monk);
    set('other', { ...monk, id: 'other', characterId: 'CHAR_02' });
    set('newer', { ...monk, id: 'newer' }, 'CHAR_01');
    expect(Object.keys(useProjectStore.getState().voiceModels).sort()).toEqual(['newer', 'other']);
  });

  it('travel with a packaged project and come back on opening', () => {
    const { root, video, model } = real();
    const packed = projectIo.buildPackage(path.join(root, 'out'), { title: 'Film', clips: [], media: [{ id: 'm', path: video }], voiceModels: { [model.id]: model } });
    const opened = projectIo.read(path.join(packed.folder, 'Project.capproj')).file.project;
    const back = opened.voiceModels[model.id];
    expect(fs.readFileSync(back.referenceAudioPath, 'utf8')).toBe('joined.wav');
    expect(fs.readFileSync(back.referenceClips[0].path, 'utf8')).toBe('clip.wav');
    expect(back.modelOrRefId).toBe(back.referenceAudioPath);
    expect(back.sourceVideo).toBe(opened.media[0].path);
    expect(back.referenceAudioPath.startsWith(packed.folder)).toBe(true);
  });

  it('copy library voices somewhere lasting, and refuse other files or folders', async () => {
    const { root, model } = real();
    const copied = library.keepVoice(root, { id: model.id, files: [model.referenceAudioPath] });
    fs.rmSync(model.referenceAudioPath);
    expect(fs.readFileSync(copied[0], 'utf8')).toBe('joined.wav');
    library.removeVoice(root, model.id);
    expect(fs.existsSync(copied[0])).toBe(false);
    expect(() => library.removeVoice(root, '../..')).toThrow('Invalid voice id');
    expect(() => library.keepVoice(root, { id: 'x', files: ['C:/secrets.json'] })).toThrow('Only voice recordings');

    await useVoiceLibraryStore.getState().keep(monk);
    expect(useVoiceLibraryStore.getState().models[monk.id].name).toBe('Monk');
    await useVoiceLibraryStore.getState().remove(monk.id);
    expect(useVoiceLibraryStore.getState().models).toEqual({});
  });
});
