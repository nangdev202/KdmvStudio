import type { AiRequest } from '../workers/ai.worker';
import { mediaUrl } from './media';

type Job = AiRequest extends infer R ? (R extends { id: number } ? Omit<R, 'id'> : never) : never;
let worker: Worker | undefined;
let nextId = 0;

/** Runs a model on this computer, in a background thread. */
export function runAi<T>(job: Job, onStatus: (status: string) => void): Promise<T> {
  worker ??= new Worker(new URL('../workers/ai.worker.ts', import.meta.url), { type: 'module' });
  const active = worker;
  const id = ++nextId;
  return new Promise<T>((resolve, reject) => {
    const done = () => { active.removeEventListener('message', message); active.removeEventListener('error', crash); };
    const message = (e: MessageEvent) => {
      if (e.data.id !== id) return;
      if (e.data.status) return onStatus(e.data.status);
      done();
      if (e.data.error) reject(new Error(e.data.error));
      else resolve(e.data.result as T);
    };
    const crash = (e: ErrorEvent) => { done(); worker = undefined; reject(new Error(e.message || 'The AI engine stopped.')); };
    active.addEventListener('message', message);
    active.addEventListener('error', crash);
    active.postMessage({ ...job, id });
  });
}

/** One part of a file's sound as mono samples; `from` and `seconds` are in source time. */
export async function readAudio(src: string, from: number, seconds: number, rate = 16000): Promise<Float32Array> {
  const data = await (await fetch(mediaUrl(src))).arrayBuffer();
  const context = new OfflineAudioContext(1, 1, rate);
  let audio: AudioBuffer;
  try { audio = await context.decodeAudioData(data); } catch { throw new Error('This clip has no sound the app can read.'); }
  const mono = new Float32Array(audio.length);
  for (let channel = 0; channel < audio.numberOfChannels; channel++) {
    audio.getChannelData(channel).forEach((v, i) => { mono[i] += v / audio.numberOfChannels; });
  }
  return mono.slice(Math.floor(from * audio.sampleRate), Math.ceil((from + seconds) * audio.sampleRate));
}
