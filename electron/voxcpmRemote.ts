// Online VoxCPM2: the official Hugging Face demo, a vLLM-Omni server, or your own server.
import * as fs from 'fs';
import * as path from 'path';
import type { SpeakerVoiceProfile } from '../src/types/audioGen';
import type { VoxCpmSettings } from '../src/types/ai';

export interface RemoteVoiceOptions {
  url: string;
  key?: string;
  type?: VoxCpmSettings['remoteType'];
  generation?: Partial<VoxCpmSettings>;
  fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
}

export interface RemoteVoiceRequest {
  text: string;
  profile?: SpeakerVoiceProfile;
  targetDurationMs?: number;
  fitMode?: string;
  signal?: AbortSignal;
}

const unavailable = (message: string) => Object.assign(new Error(message), { errorCode: 'REMOTE_UNAVAILABLE' });

/** The voice description sent in front of the words. A clone with a transcript ignores it, so none is sent. */
export function controlFor(profile?: SpeakerVoiceProfile, style = ''): string {
  if (profile?.mode === 'design' && profile.designPrompt) return profile.designPrompt;
  return profile?.referenceTranscript?.trim() ? '' : style.trim();
}

/** Returns the audio file's bytes. */
export async function synthesizeRemoteVoice(options: RemoteVoiceOptions, request: RemoteVoiceRequest): Promise<Buffer> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const { profile, text, signal } = request;
  const generation = options.generation ?? {};
  const type = options.type ?? 'custom';
  const auth: Record<string, string> = options.key ? { Authorization: `Bearer ${options.key}` } : {};
  const control = controlFor(profile, generation.style);
  const reference = profile?.referenceAudioPath;

  const send = async (url: string, init: RequestInit) => {
    const res = await fetchImpl(url, { ...init, signal });
    if (!res.ok) {
      const detail = await res.text?.().catch(() => '');
      if (/queue is full/i.test(detail ?? '')) throw unavailable('The online demo is full right now. Try again later, or use local VoxCPM2 or your own server.');
      throw unavailable(`Remote VoxCPM2 returned HTTP ${res.status}.`);
    }
    return res;
  };
  const postJson = (url: string, body: unknown) =>
    send(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...auth }, body: JSON.stringify(body) });
  const bytes = async (res: Response) => Buffer.from(await res.arrayBuffer());

  if (type === 'openai') {
    if (reference) throw unavailable('Voice cloning is not available through vLLM-Omni. Use local VoxCPM2 or the Hugging Face demo.');
    return bytes(await postJson(options.url, { model: 'openbmb/VoxCPM2', input: control ? `(${control})${text}` : text, voice: 'default' }));
  }

  if (type === 'hf_space') {
    const base = `${options.url.replace(/\/+$/, '')}/gradio_api`;
    let sample: unknown = null;
    if (reference) {
      const form = new FormData();
      form.append('files', new Blob([new Uint8Array(fs.readFileSync(reference))]), `reference${path.extname(reference) || '.wav'}`);
      const [uploaded] = (await (await send(`${base}/upload`, { method: 'POST', headers: auth, body: form })).json()) as string[];
      sample = { path: uploaded, meta: { _type: 'gradio.FileData' } };
    }
    const transcript = reference ? (profile?.referenceTranscript?.trim() ?? '') : '';
    // the order of the demo's /generate inputs
    const data = [text, control, sample, Boolean(transcript), transcript, generation.cfgValue ?? 2, Boolean(generation.normalize), Boolean(generation.denoise)];
    const { event_id: id } = (await (await postJson(`${base}/call/generate`, { data })).json()) as { event_id?: string };
    if (!id) throw unavailable('The Hugging Face demo did not accept the request.');
    const events = await (await send(`${base}/call/generate/${id}`, { headers: auth })).text();
    const done = /event: complete\s*\ndata: (.*)/.exec(events);
    if (!done) throw unavailable('The Hugging Face demo could not generate this line. It may be busy, or your free quota may be used up.');
    const file = (JSON.parse(done[1]) as Array<{ url?: string; path?: string } | null>)[0];
    const url = file?.url ?? (file?.path ? `${base}/file=${file.path}` : '');
    if (!url) throw unavailable('The Hugging Face demo returned no audio.');
    // the token only goes back to the server it was meant for
    return bytes(await send(url, { headers: new URL(url).origin === new URL(base).origin ? auth : {} }));
  }

  // your own server: it cannot read files here and has no need to know their names, so the voice sample is sent
  let voiceProfile: unknown = profile;
  if (reference) {
    const { referenceAudioPath, ...rest } = profile!;
    voiceProfile = { ...rest, referenceAudioBase64: fs.readFileSync(referenceAudioPath!).toString('base64') };
  }
  return bytes(await postJson(options.url, {
    model: 'voxcpm2', input: text, voice: profile?.voiceId, voice_profile: voiceProfile,
    target_duration_ms: request.targetDurationMs, fit_mode: request.fitMode, response_format: 'wav',
    cfg_value: generation.cfgValue, inference_timesteps: generation.steps,
  }));
}
