import { env, pipeline, RawImage } from '@huggingface/transformers';
import type { AiProvider } from '../types/aiRouter';
import type { CapabilityRoute } from '../types/aiRouter';
import { orderedProviders } from '../utils/aiRouterService';

env.allowLocalModels = false; // otherwise it first asks the dev server for model files and gets the app's HTML

export type AiRequest =
  | { id: number; task: 'transcribe'; audio: Float32Array; model: 'base' | 'small'; language: 'en' | 'km'; provider?:AiProvider;route?:CapabilityRoute }
  | { id: number; task: 'cutout'; image: Blob }
  | { id: number; task: 'translate'; texts: string[]; from: string; to: string; provider?:AiProvider;route?:CapabilityRoute };

const loaded = new Map<string, Promise<any>>();
function load(id: number, kind: 'automatic-speech-recognition' | 'background-removal' | 'translation', model: string, options: object = {}) {
  if (!loaded.has(model)) {
    const progress_callback = (p: { status: string; file?: string; progress?: number }) => {
      if (p.status === 'progress' && p.file?.endsWith('.onnx')) self.postMessage({ id, status: `Downloading the AI model (first time only): ${Math.round(p.progress ?? 0)}%` });
    };
    const made = pipeline(kind, model, { ...options, progress_callback });
    made.catch(() => loaded.delete(model)); // let the next attempt retry, for example after going back online
    loaded.set(model, made);
  }
  return loaded.get(model)!;
}

self.onmessage = async (event: MessageEvent<AiRequest>) => {
  const request = event.data;
  try {
    if (request.task === 'transcribe') {
      const selected=request.route?orderedProviders(request.route).find(p=>p==='builtin_whisper'):request.provider||'builtin_whisper';
      if(!selected)throw new Error('No configured transcription provider is available in the local worker.');
      const run = await load(request.id, 'automatic-speech-recognition', `onnx-community/whisper-${request.model}_timestamped`, { dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' } });
      self.postMessage({ id: request.id, status: 'Listening to the audio…' });
      // Khmer is written without spaces, so it gets whole phrases rather than word timings.
      const output = await run(request.audio, { language: request.language, task: 'transcribe', return_timestamps: request.language === 'en' ? 'word' : true, chunk_length_s: 30, stride_length_s: 5 });
      self.postMessage({ id: request.id, result: output.chunks ?? [] });
    } else if (request.task === 'translate') {
      const selected=request.route?orderedProviders(request.route).find(p=>p==='nllb'):request.provider||'nllb';
      if(!selected)throw new Error('No configured translation provider is available in the local worker.');
      const run = await load(request.id, 'translation', 'Xenova/nllb-200-distilled-600M', { dtype: 'q8' });
      const translated: string[] = [];
      for (const [n, text] of request.texts.entries()) {
        self.postMessage({ id: request.id, status: `Translating line ${n + 1} of ${request.texts.length}…` });
        const [output] = await run(text, { src_lang: request.from, tgt_lang: request.to });
        translated.push(output?.translation_text ?? '');
      }
      self.postMessage({ id: request.id, result: translated });
    } else {
      const run = await load(request.id, 'background-removal', 'Xenova/modnet', { dtype: 'fp32' });
      self.postMessage({ id: request.id, status: 'Removing the background…' });
      const cut = await run(await RawImage.fromBlob(request.image));
      self.postMessage({ id: request.id, result: await cut.toBlob('image/png') });
    }
  } catch (error) {
    self.postMessage({ id: request.id, error: error instanceof Error ? error.message : String(error) });
  }
};
