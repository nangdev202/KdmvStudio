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

const host = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};
const offline = (url: string) => unavailable(`The online voice server at ${host(url)} could not be reached.`);

export interface RemoteVoiceStatus {
  configured: boolean;
  online: boolean;
  /** Whether a voice can be copied from a sample. */
  canClone: boolean;
  /** Whether the server keeps voices, so a sample is not sent with every line. */
  canRegister: boolean;
  error?: string;
}

/** Neighbour of the speech address: `…/v1/speech` has `…/v1/health` and `…/v1/voices`. */
const beside = (url: string, name: string) => new URL(name, url).toString();
const headers = (options: RemoteVoiceOptions): Record<string, string> => (options.key ? { Authorization: `Bearer ${options.key}` } : {});

/**
 * Asks the server what it can do. Your own server may answer `GET health` with `{ canClone, canRegister }`;
 * without it, it is taken to accept a sample with each line and to keep no voices.
 */
export async function checkRemoteVoice(options: RemoteVoiceOptions, signal?: AbortSignal): Promise<RemoteVoiceStatus> {
  const type = options.type ?? 'custom';
  const canClone = type !== 'openai';
  if (!options.url) return { configured: false, online: false, canClone, canRegister: false, error: 'No online voice server is set. Add its address in Settings → Voice.' };
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const url = type === 'hf_space' ? `${options.url.replace(/\/+$/, '')}/gradio_api/info` : beside(options.url, 'health');
    const res = await fetchImpl(url, { headers: headers(options), signal: signal ?? AbortSignal.timeout(8000) });
    // a server without a health address still answered, so it is running
    if (!res.ok && ![404, 405].includes(res.status)) {
      return { configured: true, online: false, canClone, canRegister: false, error: `The online voice server at ${host(options.url)} answered HTTP ${res.status}.` };
    }
    const info = type === 'custom' && res.ok ? ((await res.json().catch(() => ({}))) as { canClone?: boolean; canRegister?: boolean }) : {};
    return { configured: true, online: true, canClone: canClone && info.canClone !== false, canRegister: type === 'custom' && info.canRegister === true };
  } catch {
    return { configured: true, online: false, canClone, canRegister: false, error: offline(options.url).message };
  }
}

export interface RemoteVoiceRegistration {
  characterId: string;
  gender?: string;
  label?: string;
  /** Paths of the clean reference WAVs on this computer. */
  clips: string[];
  manifest?: unknown;
}

/** Hands a character's clips to a server that keeps voices. Otherwise says how the voice will be used instead. */
export async function registerRemoteVoice(
  options: RemoteVoiceOptions,
  voice: RemoteVoiceRegistration,
  signal?: AbortSignal
): Promise<{ method: 'registered' | 'sample' | 'description'; voiceId?: string; note: string }> {
  const status = await checkRemoteVoice(options, signal);
  if (!status.online) throw unavailable(status.error!);
  if (!status.canClone) return { method: 'description', note: 'This server cannot copy a voice from a sample. It speaks from a description.' };
  if (!status.canRegister) return { method: 'sample', note: 'This server keeps no voices. The sample is sent with each line.' };
  if (!voice.clips.length) throw unavailable(`${voice.characterId} has no reference clips to register.`);
  const fetchImpl = options.fetchImpl ?? fetch;
  const body = JSON.stringify({
    model: 'voxcpm2', character_id: voice.characterId, gender: voice.gender, label: voice.label, manifest: voice.manifest,
    reference_clips: voice.clips.map((clip) => ({ name: path.basename(clip), audio_base64: fs.readFileSync(clip).toString('base64') })),
  });
  const res = await fetchImpl(beside(options.url, 'voices'), { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers(options) }, body, signal }).catch(() => {
    throw offline(options.url);
  });
  if (!res.ok) throw unavailable(`The server did not register the voice (HTTP ${res.status}).`);
  const { voice_id: voiceId } = (await res.json()) as { voice_id?: string };
  if (!voiceId) throw unavailable('The server registered no voice id.');
  return { method: 'registered', voiceId, note: 'Registered on your server.' };
}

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

  if (!options.url) throw unavailable('No online voice server is set. Add its address in Settings → Voice.');
  const send = async (url: string, init: RequestInit) => {
    const res = await fetchImpl(url, { ...init, signal }).catch((error) => {
      if (signal?.aborted) throw error;
      throw offline(url);
    });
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
    // a character's voice carries a description to fall back on; a sample picked by hand does not
    const fallback = reference ? (profile?.character ? profile.designPrompt : undefined) : control;
    if (reference && !fallback) throw unavailable('Voice cloning is not available through vLLM-Omni. Use local VoxCPM2 or the Hugging Face demo.');
    return bytes(await postJson(options.url, { model: 'openbmb/VoxCPM2', input: fallback ? `(${fallback})${text}` : text, voice: 'default' }));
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
    const { referenceAudioPath, character: _local, ...rest } = profile!;
    voiceProfile = { ...rest, referenceAudioBase64: fs.readFileSync(referenceAudioPath!).toString('base64') };
  }
  return bytes(await postJson(options.url, {
    model: 'voxcpm2', input: text, voice: profile?.voiceId, voice_profile: voiceProfile,
    target_duration_ms: request.targetDurationMs, fit_mode: request.fitMode, response_format: 'wav',
    cfg_value: generation.cfgValue, inference_timesteps: generation.steps,
  }));
}
