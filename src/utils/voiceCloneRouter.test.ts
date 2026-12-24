import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { routeClone } from '../../electron/voiceCloneRouter';
import { checkRemoteVoice, registerRemoteVoice, synthesizeRemoteVoice } from '../../electron/voxcpmRemote';
import { cancelLocalTts, createTtsProviders, synthesizeTts } from '../../electron/audioGenerate';
import { needsRouter } from './characterVoices';
import type { VoiceProfile } from '../types/audioGen';

const quiet = () => {};
const ok = (modelId: string) => async () => ({ modelId });
const down = async () => {
  throw new Error('server down');
};
const folders: string[] = [];
const temp = () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'kdmv-clone-'));
  folders.push(folder);
  return folder;
};
afterEach(() => {
  cancelLocalTts();
  folders.splice(0).forEach((f) => fs.rmSync(f, { recursive: true, force: true }));
});

describe('voice clone router', () => {
  it('tries online first in auto, and records why it fell back', async () => {
    const logs: string[] = [];
    await expect(routeClone({ choice: 'auto', remote: { run: ok('r') }, local: { run: ok('l') }, log: quiet })).resolves.toEqual({ modelId: 'r', providerUsed: 'voxcpm-remote' });
    await expect(routeClone({ choice: 'auto', remote: { run: down }, local: { run: ok('l') }, log: (l) => logs.push(l) })).resolves.toEqual({
      modelId: 'l', providerUsed: 'local-python', fallbackReason: 'server down',
    });
    expect(logs).toEqual(['[voice-clone] providerUsed=local-python modelId=l fallbackReason=server down']);
    await expect(routeClone({ choice: 'auto', remote: { unavailable: 'no online server is set', run: down }, local: { run: ok('l') }, log: quiet })).resolves.toMatchObject({ fallbackReason: 'no online server is set' });
  });

  it('never switches away from a side that was asked for by name, or after a cancel', async () => {
    await expect(routeClone({ choice: 'voxcpm-remote', remote: { run: down }, local: { run: ok('l') }, log: quiet })).rejects.toThrow('server down');
    await expect(routeClone({ choice: 'local-python', remote: { run: ok('r') }, local: { run: ok('l') }, log: quiet })).resolves.toMatchObject({ modelId: 'l' });
    await expect(routeClone({ choice: 'auto', remote: { run: down }, local: { run: ok('l') }, cancelled: () => true, log: quiet })).rejects.toThrow('server down');
  });

  it('knows which lines the Translate page must send through the router', () => {
    const profile = { provider: 'voxcpm2_local', character: {} } as VoiceProfile;
    const settings = { cloneBackend: 'auto', localCloneEngine: 'voxcpm2' } as const;
    expect(needsRouter(profile, settings, false)).toBe(false);
    expect(needsRouter(profile, settings, true)).toBe(true);
    expect(needsRouter({ ...profile, cloneBackend: 'local-python' }, settings, true)).toBe(false);
    expect(needsRouter(profile, { ...settings, localCloneEngine: 'rvc' }, false)).toBe(true);
    expect(needsRouter({ provider: 'voxcpm2_local' }, settings, true)).toBe(false);
  });
});

describe('online voice server', () => {
  const answer = (status: number, body: unknown = {}) => ({ ok: status < 400, status, json: async () => body, arrayBuffer: async () => new TextEncoder().encode('RIFF').buffer });

  it('says clearly when it is not set up or not there', async () => {
    await expect(synthesizeRemoteVoice({ url: '' }, { text: 'a' })).rejects.toThrow('No online voice server is set');
    const offline = (async () => { throw new TypeError('fetch failed'); }) as any;
    await expect(synthesizeRemoteVoice({ url: 'http://gpu.lan/v1/speech', fetchImpl: offline }, { text: 'a' })).rejects.toThrow('gpu.lan could not be reached');
    await expect(checkRemoteVoice({ url: 'http://gpu.lan/v1/speech', fetchImpl: offline })).resolves.toMatchObject({ configured: true, online: false });
    await expect(checkRemoteVoice({ url: '' })).resolves.toMatchObject({ configured: false, online: false });
  });

  it('registers the clips where the server keeps voices, and otherwise says how the voice is used', async () => {
    const clip = path.join(temp(), 'CHAR_01_01.wav');
    fs.writeFileSync(clip, 'voice');
    const calls: Array<{ url: string; body?: any }> = [];
    const keeps = (async (url: string, init: any) => {
      calls.push({ url, body: init.body && JSON.parse(init.body) });
      return url.endsWith('/health') ? answer(200, { canRegister: true }) : answer(200, { voice_id: 'v7' });
    }) as any;
    const voice = { characterId: 'CHAR_01', clips: [clip], manifest: { segmentCount: 1 } };
    await expect(registerRemoteVoice({ url: 'http://gpu.lan/v1/speech', fetchImpl: keeps }, voice)).resolves.toMatchObject({ method: 'registered', voiceId: 'v7' });
    expect(calls[1].url).toBe('http://gpu.lan/v1/voices');
    expect(calls[1].body).toMatchObject({ character_id: 'CHAR_01', manifest: { segmentCount: 1 } });
    expect(Buffer.from(calls[1].body.reference_clips[0].audio_base64, 'base64').toString()).toBe('voice');
    const plain = (async () => answer(404)) as any;
    await expect(registerRemoteVoice({ url: 'http://gpu.lan/v1/speech', fetchImpl: plain }, voice)).resolves.toMatchObject({ method: 'sample' });
    await expect(registerRemoteVoice({ url: 'http://gpu.lan/v1/speech', type: 'openai', fetchImpl: plain }, voice)).resolves.toMatchObject({ method: 'description' });
  });
});

describe('a character voice through the speech service', () => {
  /** Stands in for the Python worker: same one-line-per-request protocol. */
  const fakeWorker = `require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
    const r = JSON.parse(l); require('fs').writeFileSync(r.out, 'RIFF');
    console.log(JSON.stringify({ id: r.id, ok: true, out: r.out, modelId: 'fake-' + (r.engine || 'voxcpm2') }));
  });`;
  const profile: VoiceProfile = {
    provider: 'voxcpm2_local', mode: 'clone', referenceAudioPath: 'a.wav',
    character: { characterId: 'CHAR_01', sourceVideo: 'film.mp4', references: ['a.wav'], seconds: 5, spans: [], method: 'sample', fineTuned: false },
  };

  const speak = async (settings: Parameters<typeof createTtsProviders>[0] extends infer O ? Partial<O> : never, voice = profile) => {
    const folder = temp();
    const script = path.join(folder, 'worker.cjs');
    fs.writeFileSync(script, fakeWorker);
    const sample = path.join(folder, 'a.wav');
    fs.writeFileSync(sample, 'RIFF');
    const providers = createTtsProviders({ pythonBinary: process.execPath, workerPath: script, cloneWorkerPath: script, ...settings });
    return synthesizeTts(
      { text: 'a', provider: 'voxcpm2_local', voiceProfile: { ...voice, referenceAudioPath: sample } },
      { outputDir: folder, pythonBinary: process.execPath, ttsScriptPath: script, providers }
    );
  };

  it('falls back to this computer when the online server is unreachable', async () => {
    const offline = async () => { throw new TypeError('fetch failed'); };
    const result = await speak({ remoteUrl: 'http://gpu.lan/v1/speech', fetchImpl: offline as any });
    expect(result).toMatchObject({ ok: true, providerUsed: 'local-python', modelId: 'openbmb/VoxCPM2' });
    expect(result.fallbackReason).toContain('could not be reached');
  });

  it('uses the chosen local engine, and reports an unconfigured server instead of crashing', async () => {
    await expect(speak({ localCloneEngine: 'rvc' })).resolves.toMatchObject({ ok: true, modelId: 'fake-rvc', providerUsed: 'local-python' });
    const result = await speak({ cloneBackend: 'voxcpm-remote' });
    expect(result).toMatchObject({ ok: false, errorCode: 'REMOTE_UNAVAILABLE' });
    expect(result.error).toContain('Set the remote VoxCPM2 URL');
  });
});
