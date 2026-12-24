import { describe, expect, it } from 'vitest';
import { synthesizeRemoteVoice } from '../../electron/voxcpmRemote';

const audio = { ok: true, arrayBuffer: async () => new TextEncoder().encode('RIFF').buffer };

describe('online VoxCPM2', () => {
  it('follows the Hugging Face demo protocol', async () => {
    const calls: Array<{ url: string; init: any }> = [];
    const fetchImpl = (async (url: string, init: any) => {
      calls.push({ url, init });
      if (url.endsWith('/call/generate')) return { ok: true, json: async () => ({ event_id: 'e1' }) };
      if (url.endsWith('/call/generate/e1')) return { ok: true, text: async () => 'event: complete\ndata: [{"url":"https://elsewhere.example/a.wav"}]\n\n' };
      return audio;
    }) as any;
    const out = await synthesizeRemoteVoice(
      { url: 'https://demo.hf.space/', key: 'hf_x', type: 'hf_space', generation: { cfgValue: 1.5, style: 'calm' }, fetchImpl },
      { text: 'សួស្តី' }
    );
    expect(out.toString()).toBe('RIFF');
    expect(calls[0].url).toBe('https://demo.hf.space/gradio_api/call/generate');
    expect(JSON.parse(calls[0].init.body).data).toEqual(['សួស្តី', 'calm', null, false, '', 1.5, false, false]);
    // the token is not sent to another host
    expect(calls[2].init.headers).toEqual({});
  });

  it('speaks a character from its description where the server takes no voice sample', async () => {
    let body: any;
    const fetchImpl = (async (_url: string, init: any) => { body = JSON.parse(init.body); return audio; }) as any;
    const character = { sourceVideo: 'film.mp4', references: [], seconds: 8, spans: [], method: 'description' as const, fineTuned: false as const };
    await synthesizeRemoteVoice(
      { url: 'http://localhost:8000/v1/audio/speech', type: 'openai', fetchImpl },
      { text: 'Hi', profile: { provider: 'voxcpm2_remote', mode: 'clone', referenceAudioPath: 'me.wav', designPrompt: 'old monk', character } }
    );
    expect(body.input).toBe('(old monk)Hi');
  });

  it('sends a plain speech request to vLLM-Omni and refuses cloning', async () => {
    let body: any;
    const fetchImpl = (async (_url: string, init: any) => { body = JSON.parse(init.body); return audio; }) as any;
    const options = { url: 'http://localhost:8000/v1/audio/speech', type: 'openai' as const, fetchImpl };
    await synthesizeRemoteVoice(options, { text: 'Hi', profile: { provider: 'voxcpm2_remote', mode: 'design', designPrompt: 'soft' } });
    expect(body).toEqual({ model: 'openbmb/VoxCPM2', input: '(soft)Hi', voice: 'default' });
    await expect(synthesizeRemoteVoice(options, { text: 'Hi', profile: { provider: 'voxcpm2_remote', referenceAudioPath: 'me.wav' } })).rejects.toThrow('cloning');
  });
});
