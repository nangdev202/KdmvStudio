/**
 * The dubbing workflow as one chain: character voices are registered, lines are spoken with them, and the result is
 * put on the timeline and turned into an export. Python, the voice server and the speech models are stood in for.
 * The sound of the exported file is checked in smoke/dubWorkflow.node.cjs.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cancelLocalTts, createTtsProviders, synthesizeTts } from '../../electron/audioGenerate';
import { buildExportArgs } from '../../electron/ffmpegExport.cjs';
import { registerRemoteVoice, synthesizeRemoteVoice } from '../../electron/voxcpmRemote';
import { useTimelineStore } from '../store/useTimelineStore';
import type { PipelineCue } from '../types/autoPipeline';
import type { TimelineClipState } from '../types/editor';
import type { VoiceProfile } from '../types/audioGen';
import { buildAssSubtitles } from './assSubtitles';
import { characterProfile, type MadeVoice } from './characterVoices';
import { DEFAULT_DUB_SETTINGS } from './cueTiming';
import { keepVoices } from './keepVoices';
import { songRanges } from './songs';
import { lineVoiceProfile, profileFromModel, voiceModelRecord } from './voiceModels';
import { useTranslatorStore } from '../store/useTranslatorStore';

const FILM = '/films/film.mp4';
const SERVER = 'http://gpu.lan/v1/speech';
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'kdmv-workflow-'));
const file = (name: string) => path.join(folder, name);

/** Speaks the worker's line protocol and notes what it was asked, in place of the Python voice worker. */
const FAKE_WORKER = `
const fs = require('fs');
require('readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const request = JSON.parse(line);
  fs.appendFileSync(${JSON.stringify(file('asked.jsonl'))}, line + '\\n');
  fs.writeFileSync(request.out, 'RIFF');
  console.log(JSON.stringify({ id: request.id, ok: true, durationSec: 1 }));
});
`;

const made = (speakerId: string): MadeVoice => {
  const refWav = file(`${speakerId}.wav`);
  fs.writeFileSync(refWav, speakerId);
  return {
    speakerId, refWav, seconds: 8, lines: 1, references: [refWav], spans: [[0, 2]],
    clips: [{ path: refWav, durationSec: 8, snrDb: 24 }], spare: [],
  };
};

const calls: Array<{ url: string; body?: any }> = [];
/** A server that keeps voices and speaks. */
const server = async (url: string, init: any) => {
  calls.push({ url, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined });
  const body = url.endsWith('/health') ? { canRegister: true } : url.endsWith('/voices') ? { voice_id: 'voice-01' } : {};
  return { ok: true, status: 200, json: async () => body, arrayBuffer: async () => new TextEncoder().encode('RIFF').buffer } as any;
};

const profiles: Record<string, VoiceProfile> = {};
const voices: Record<string, MadeVoice> = {};

beforeAll(async () => {
  fs.writeFileSync(file('worker.cjs'), FAKE_WORKER);
  for (const id of ['CHAR_01', 'CHAR_02']) {
    voices[id] = made(id);
    profiles[id] = characterProfile(voices[id], {
      videoPath: FILM, label: id, gender: id === 'CHAR_01' ? 'male' : 'female', provider: 'voxcpm2', settings: useTranslatorStore.getState().settings,
    });
  }
  profiles.CHAR_02.cloneBackend = 'local-python';
});

afterAll(() => {
  cancelLocalTts();
  fs.rmSync(folder, { recursive: true, force: true });
});

describe('character voices', () => {
  it('registers on a server that keeps voices, and keeps the clips as the voice otherwise', async () => {
    const registration = await registerRemoteVoice({ url: SERVER, fetchImpl: server }, { characterId: 'CHAR_01', clips: voices.CHAR_01.references });
    expect(registration).toMatchObject({ method: 'registered', voiceId: 'voice-01' });
    profiles.CHAR_01.character!.remote = { url: SERVER, voiceId: registration.voiceId! };

    const record = (id: string, extra = {}) => voiceModelRecord({
      characterId: id, name: id, gender: profiles[id].gender!, videoPath: FILM, referenceAudioPath: voices[id].refWav, clips: voices[id].clips, ...extra,
    });
    const online = record('CHAR_01', { registration: { ok: true, ...registration } });
    expect(online).toMatchObject({ status: 'ready', provider: 'voxcpm-remote', modelOrRefId: 'voice-01' });
    expect(record('CHAR_02')).toMatchObject({ status: 'fallback-ref-only', provider: 'local-python', modelOrRefId: voices.CHAR_02.refWav });

    // picked by hand for a line, the registered voice must still be asked for by its id
    calls.length = 0;
    await synthesizeRemoteVoice({ url: SERVER, fetchImpl: server }, { text: 'សួស្តី', profile: profileFromModel(online) });
    expect(calls.at(-1)!.body.voice).toBe('voice-01');
  });

  it('speaks each line with its own character, online or on this computer', async () => {
    const providers = createTtsProviders({
      pythonBinary: process.execPath, workerPath: file('worker.cjs'), remoteUrl: SERVER, cloneBackend: 'auto', fetchImpl: server,
    });
    calls.length = 0;
    const speak = (speakerId: string) => synthesizeTts(
      { provider: 'voxcpm2_local', text: 'សួស្តី', language: 'km', voiceProfile: lineVoiceProfile({ speakerId }, profiles, {}, FILM) } as any,
      { outputDir: file('spoken'), pythonBinary: process.execPath, ttsScriptPath: '', providers });

    await expect(speak('CHAR_01')).resolves.toMatchObject({ ok: true, providerUsed: 'voxcpm-remote', modelId: 'voice-01' });
    await expect(speak('CHAR_02')).resolves.toMatchObject({ ok: true, providerUsed: 'local-python' });

    expect(calls.map((c) => c.body?.voice_profile?.label)).toEqual(['CHAR_01']);
    const asked = fs.readFileSync(file('asked.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(asked.map((r) => r.voiceProfile.referenceAudioPath)).toEqual([voices.CHAR_02.refWav]);
  });

  it('fails a line with a reason when the voice Python is not there', async () => {
    cancelLocalTts();
    const providers = createTtsProviders({ pythonBinary: file('no-such-python'), workerPath: file('worker.cjs') });
    const result = await synthesizeTts(
      { provider: 'voxcpm2_local', text: 'សួស្តី', language: 'km', voiceProfile: profiles.CHAR_02 } as any,
      { outputDir: file('missing'), pythonBinary: '', ttsScriptPath: '', providers });
    expect(result).toMatchObject({ ok: false, errorCode: 'WORKER_CRASHED' });
    expect(result.error).toBeTruthy();
  });
});

describe('a voice for a whole character', () => {
  const line = (index: number, speakerId: string) =>
    ({ index, speakerId, speaker: 'male', gender: 'male', startSec: index, endSec: index + 1, originalText: 'x', khmerText: 'ក', audioPath: '/old.wav' }) as any;
  const lines = () => useTranslatorStore.getState().segments;
  const spokenWith = () => lines().map((s) => lineVoiceProfile(s, profiles, {}, FILM)?.label);

  it('replaces the copied voice on all its lines, and gives it back', () => {
    useTranslatorStore.setState({ segments: [line(1, 'CHAR_01'), line(2, 'CHAR_02'), line(3, 'CHAR_01')], characters: [] });
    useTranslatorStore.getState().setCharacterVoice('CHAR_01', 'female');
    expect(spokenWith()).toEqual([undefined, 'CHAR_02', undefined]);
    expect(lines().map((s) => [s.speaker, s.audioPath])).toEqual([['female', null], ['male', '/old.wav'], ['female', null]]);

    useTranslatorStore.getState().setCharacterVoice('CHAR_01', 'model:monk');
    expect(lines().map((s) => s.voiceModelId)).toEqual(['monk', undefined, 'monk']);

    useTranslatorStore.getState().setCharacterVoice('CHAR_01', '');
    expect(spokenWith()).toEqual(['CHAR_01', 'CHAR_02', 'CHAR_01']);
    expect(lines().every((s) => !s.voiceModelId && !s.voiceOverride)).toBe(true);
  });
});

describe('songs', () => {
  const line = (index: number, startSec: number, endSec: number, more = {}) =>
    ({ index, startSec, endSec, originalText: 'x', khmerText: 'ក', ...more }) as any;

  it('keeps the marked times, and finds a song again after a new transcription', () => {
    const before = [line(1, 0, 2), line(2, 2, 6, { singing: true }), line(3, 6, 8, { originalText: '♪ la' })];
    expect(songRanges(before)).toEqual([[2, 6], [6, 8]]);
    const after = keepVoices([line(1, 0, 1.8), line(2, 1.8, 4), line(3, 4, 6.2)], before);
    expect(after.map((s) => Boolean(s.singing))).toEqual([false, true, true]);
  });
});

describe('timeline and export', () => {
  const stems = { source: FILM, music: '/stems/bed.wav', vocals: '/stems/vocals.wav' };
  const base = { inPoint: 0, outPoint: 10, startTime: 0, duration: 10, transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, color: '#000' };
  const film = { ...base, id: 'film', trackId: 'video', type: 'video', src: FILM, name: 'film', dialogueStems: stems, dialogueMuted: true } as TimelineClipState;
  const door = { ...base, id: 'door', trackId: 'fx', type: 'audio', src: '/sfx/door.wav', name: 'door', audioRole: 'sfx' } as TimelineClipState;
  const off = { enabled: false, duckDb: 12, attackMs: 25, releaseMs: 350, targetRole: 'music' as const };
  const cue = (cueId: string, speakerId: string, startSec: number, khmerText: string): PipelineCue => ({
    cueId, groupId: `group-${cueId}`, speakerId, startSec, endSec: startSec + 2, sourceText: cueId, khmerText,
    status: 'voiced', wavPath: `/vo/${cueId}.wav`, durationSec: 2,
  });

  const graphOf = () => {
    const { tracks, clips, autoDucking } = useTimelineStore.getState();
    const { args } = buildExportArgs({
      project: { tracks, clips, autoDucking }, output: 'out.mp4', hasAudio: () => true, subtitles: 'captions.ass',
    } as any);
    const inputs = args.flatMap((a, i) => (args[i - 1] === '-i' ? [a] : []));
    const filters = args[args.indexOf('-filter_complex') + 1].split(';');
    const source = new Map(filters.flatMap((f) => {
      const found = /^\[(\d+):a\].*\[(sound\d+)\]$/.exec(f);
      return found ? [[found[2], inputs[Number(found[1])]] as const] : [];
    }));
    const into = (end: RegExp) => [...(filters.find((f) => end.test(f)) ?? '').replace(end, '').matchAll(/\[(sound\d+|ducked|voicebus)\]/g)]
      .map((m) => source.get(m[1]) ?? m[1]);
    return { inputs, filters, music: into(/\[musicbus\]$/), voice: into(/\[voicebus\]$/), final: into(/\[aout\]$/) };
  };

  it('keeps the roles, the ducking and the Khmer captions through undo and redo', () => {
    useTimelineStore.setState({
      tracks: [{ id: 'video', type: 'video', name: 'Video' }, { id: 'fx', type: 'audio', name: 'SFX' }],
      clips: [film, door], autoDucking: off, past: [], future: [],
    });
    useTimelineStore.getState().applyAutoPipeline({
      cues: [cue('a', 'CHAR_01', 1, 'សួស្តីបង'), cue('b', 'CHAR_02', 5, 'តោះទៅផ្ទះ')],
      context: { settings: DEFAULT_DUB_SETTINGS, profiles: {}, provider: 'voxcpm2_local' },
      ducking: { duckMusicDb: 12, attackMs: 25, releaseMs: 350 },
    });
    const after = useTimelineStore.getState().clips;
    const graph = graphOf();

    expect(graph.music).toEqual([stems.music]);
    expect(graph.voice).toEqual(['/vo/a.wav', '/vo/b.wav']);
    expect(graph.final).toEqual(['ducked', 'voicebus', '/sfx/door.wav']);
    expect(graph.filters.some((f) => f.startsWith('[musicbus][voicekey]sidechaincompress'))).toBe(true);
    // the film's own sound, with its voices, is nowhere in the mix
    expect(graph.filters.join(';')).not.toContain(`[${graph.inputs.indexOf(FILM)}:a]`);
    expect(graph.inputs).not.toContain(stems.vocals);

    const ass = buildAssSubtitles({ clips: after, tracks: [] } as any);
    const lines = ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
    expect(lines).toHaveLength(2);
    expect(lines.every((l) => l.includes('\\fnKantumruy Pro'))).toBe(true);
    expect(graph.filters.join(';')).toContain('ass=captions.ass');

    useTimelineStore.getState().undo();
    expect(useTimelineStore.getState().clips).toEqual([film, door]);
    expect(useTimelineStore.getState().autoDucking).toEqual(off);
    expect(graphOf().filters.join(';')).not.toContain('sidechaincompress');

    useTimelineStore.getState().redo();
    expect(useTimelineStore.getState().clips).toEqual(after);
    expect(graphOf()).toEqual(graph);
  });
});
