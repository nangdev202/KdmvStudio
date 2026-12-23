import { env, pipeline, RawImage } from '@huggingface/transformers';

env.allowLocalModels = false; // otherwise it first asks the dev server for model files and gets the app's HTML

export type AiRequest =
  | { id: number; task: 'transcribe'; audio: Float32Array; model: 'base' | 'small'; language: 'en' | 'km' }
  | { id: number; task: 'cutout'; image: Blob };

const loaded = new Map<string, Promise<any>>();
function load(id: number, kind: 'automatic-speech-recognition' | 'background-removal', model: string, options: object = {}) {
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
      const run = await load(request.id, 'automatic-speech-recognition', `onnx-community/whisper-${request.model}_timestamped`, { dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' } });
      self.postMessage({ id: request.id, status: 'Listening to the audio…' });
      // Khmer is written without spaces, so it gets whole phrases rather than word timings.
      const output = await run(request.audio, { language: request.language, task: 'transcribe', return_timestamps: request.language === 'en' ? 'word' : true, chunk_length_s: 30, stride_length_s: 5 });
      self.postMessage({ id: request.id, result: output.chunks ?? [] });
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
