import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { characterProfile, characterRefs, cloneSupport, nextCharacterId, voiceIsStale, voicesForWorker, type MadeVoice } from './characterVoices';
import { onlineRequest } from './onlineVoice';
import { useTranslatorStore } from '../store/useTranslatorStore';
import type { TranslatorSegment, TranslatorSettings } from '../types/translator';

const require = createRequire(import.meta.url);
const { bindCharacters } = require('../../electron/batchDub.cjs');
const projectIo = require('../../electron/projectIo.cjs');

const settings = { khmerVoice: 'voxcpm2-male', speechSpeed: 1 } as TranslatorSettings;
const made: MadeVoice = { speakerId: 'CHAR_01', refWav: 'C:/refs/CHAR_01.wav', seconds: 8, lines: 2, references: ['C:/refs/CHAR_01_01.wav'], spans: [[0, 3], [7, 9]], clips: [], spare: [] };
const profile = characterProfile(made, { videoPath: 'C:/film.mp4', label: 'Monk', gender: 'male', provider: 'voxcpm2', settings });
const profiles = { CHAR_01: profile };
const line = (index: number, speakerId: string, startSec: number, endSec: number): TranslatorSegment => ({
  index, speakerId, startSec, endSec, speaker: 'male', originalText: 'a', khmerText: 'ក', status: 'OK', audioPath: 'old.wav',
});

describe('character voice models', () => {
  it('registers a reusable clone profile without pretending anything was trained', () => {
    expect(profile).toMatchObject({ mode: 'clone', provider: 'voxcpm2_local', referenceAudioPath: made.refWav, label: 'Monk' });
    expect(profile.character).toMatchObject({ sourceVideo: 'C:/film.mp4', method: 'sample', fineTuned: false });
    expect(cloneSupport('voxcpm2_remote', 'openai')).toBe('description');
    expect(cloneSupport('voxcpm2_remote', 'hf_space')).toBe('sample');
  });

  it('binds lines to their character only for the video it was copied from', () => {
    const lines = [line(1, 'CHAR_01', 0, 3)];
    expect(voicesForWorker('voxcpm2', settings, 'C:/film.mp4', lines, profiles).CHAR_01.refWav).toBe(made.refWav);
    expect(characterRefs(profiles, 'C:/other.mp4')).toEqual({});
    expect(onlineRequest(lines[0], settings, 'C:/film.mp4', profiles).voiceProfile?.referenceAudioPath).toBe(made.refWav);
    expect(onlineRequest({ ...lines[0], voiceOverride: true }, settings, 'C:/film.mp4', profiles).voiceProfile?.mode).toBe('design');
  });

  it('notices reassigned lines and numbers new characters', () => {
    const lines = [line(1, 'CHAR_01', 0, 3), line(2, 'CHAR_01', 7, 9)];
    expect(voiceIsStale(profile, 'CHAR_01', lines)).toBe(false);
    expect(voiceIsStale(profile, 'CHAR_01', [lines[0]])).toBe(true);
    expect(nextCharacterId(['CHAR_01', 'CHAR_03', undefined])).toBe('CHAR_02');
  });

  it('merges and splits characters in the store', () => {
    useTranslatorStore.setState({
      segments: [line(1, 'CHAR_01', 0, 3), line(2, 'CHAR_02', 4, 6), line(3, 'CHAR_02', 7, 9)],
      characters: ['CHAR_01', 'CHAR_02'].map((speakerId) => ({ speakerId, gender: 'male' as const, confidence: 1 })),
    });
    const store = () => useTranslatorStore.getState();
    store().reassignLines([2, 3], 'CHAR_01');
    expect(store().segments.map((s) => s.speakerId)).toEqual(['CHAR_01', 'CHAR_01', 'CHAR_01']);
    expect(store().characters.map((c) => c.speakerId)).toEqual(['CHAR_01']);
    expect(store().segments[1].audioPath).toBeNull();
    store().reassignLines([3], 'CHAR_02');
    expect(store().characters.map((c) => c.speakerId)).toEqual(['CHAR_01', 'CHAR_02']);
  });

  it('lets a voice picked for one line win, until that line moves to another character', () => {
    useTranslatorStore.setState({ segments: [line(1, 'CHAR_01', 0, 3)], characters: [] });
    useTranslatorStore.getState().setSpeaker(1, 'female');
    expect(useTranslatorStore.getState().segments[0].voiceOverride).toBe(true);
    useTranslatorStore.getState().reassignLines([1], 'CHAR_02');
    expect(useTranslatorStore.getState().segments[0].voiceOverride).toBe(false);
  });

  it('gives a batch video its reviewed characters by when they speak', () => {
    const saved = [{ speakerId: 'CHAR_07', refWav: 'a.wav', sourceVideo: 'C:/film.mp4', spans: [[0, 3]] }];
    const heard = [{ speakerId: 'CHAR_01', startSec: 0.2, endSec: 2.9 }, { speakerId: 'CHAR_07', startSec: 20, endSec: 22 }];
    const bound = bindCharacters(heard, saved, 'c:/film.mp4');
    expect(bound.segments.map((s: TranslatorSegment) => s.speakerId)).toEqual(['CHAR_07', undefined]);
    expect(bindCharacters(heard, saved, 'C:/other.mp4').voices).toEqual([]);
  });
});

describe('character voices in a project', () => {
  const folders: string[] = [];
  afterEach(() => folders.splice(0).forEach((f) => fs.rmSync(f, { recursive: true, force: true })));

  it('are still bound after saving and reopening', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kdmv-voices-'));
    folders.push(root);
    const file = path.join(root, 'Film.capproj');
    await projectIo.save(null, { clips: [], speakerVoiceProfiles: profiles }, file);
    const opened = projectIo.read(file).file.project.speakerVoiceProfiles;
    expect(opened.CHAR_01.character).toEqual(profile.character);
    expect(characterRefs(opened, 'C:/film.mp4').CHAR_01).toBe(made.refWav);
  });

  it('travel with a packaged project and are there again when it is opened', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kdmv-voices-'));
    folders.push(root);
    const video = path.join(root, 'film.mp4');
    const wav = path.join(root, 'CHAR_01.wav');
    fs.writeFileSync(video, 'video');
    fs.writeFileSync(wav, 'voice');
    const saved = {
      CHAR_01: { ...profile, referenceAudioPath: wav, character: { ...profile.character!, sourceVideo: video, references: [wav] } },
    };
    const packed = projectIo.buildPackage(path.join(root, 'out'), {
      title: 'Film', clips: [], media: [{ id: 'm', path: video }], speakerVoiceProfiles: saved,
    });
    fs.rmSync(wav);
    const opened = projectIo.read(path.join(packed.folder, 'Project.capproj')).file.project;
    const back = opened.speakerVoiceProfiles.CHAR_01;
    expect(fs.readFileSync(back.referenceAudioPath, 'utf8')).toBe('voice');
    expect(back.character.references).toEqual([back.referenceAudioPath]);
    expect(back.character.sourceVideo).toBe(opened.media[0].path);
    expect(characterRefs(opened.speakerVoiceProfiles, opened.media[0].path).CHAR_01).toBe(back.referenceAudioPath);
  });
});
