/** Transcribe, translate, check, voice and insert, in order, redoing only what is missing or out of date. */
import type { PipelineAdapters, PipelineControl, PipelineCue } from '../types/autoPipeline';

const abortError = () => new DOMException('Pipeline cancelled.', 'AbortError');
export const isAbortError = (error: unknown) => (error as { name?: string } | null)?.name === 'AbortError';

/** Holds a run at its next step while paused. Cancelling releases it with an `AbortError`. */
export function createPauseGate() {
  let held: Promise<void> | undefined;
  let open: (() => void) | undefined;
  return {
    pause() {
      held ??= new Promise((resolve) => (open = resolve));
    },
    resume() {
      open?.();
      held = open = undefined;
    },
    async wait(signal: AbortSignal) {
      if (signal.aborted) throw abortError();
      if (!held) return;
      let stop = () => {};
      try {
        await Promise.race([
          held,
          new Promise<never>((_, reject) => {
            stop = () => reject(abortError());
            signal.addEventListener('abort', stop, { once: true });
          }),
        ]);
      } finally {
        signal.removeEventListener('abort', stop);
      }
    },
  };
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export async function runAutoPipeline(
  cached: PipelineCue[],
  adapters: PipelineAdapters,
  control: PipelineControl,
  /** With `only`, no other line is translated, voiced or inserted. */
  { only }: { only?: ReadonlySet<string> } = {}
): Promise<PipelineCue[]> {
  const { signal } = control;
  const chosen = (c: PipelineCue) => !only || only.has(c.cueId);
  let cues = cached;
  const publish = (next: PipelineCue[]) => {
    cues = next;
    control.onCues(next);
  };
  const patch = (cueId: string, change: Partial<PipelineCue>) => publish(cues.map((c) => (c.cueId === cueId ? { ...c, ...change } : c)));
  const checkpoint = async () => {
    await control.waitWhilePaused();
    if (signal.aborted) throw abortError();
  };

  await checkpoint();
  if (!cues.length && !only) {
    control.onStage('transcribing', 'Transcribing speech…');
    const heard = await adapters.transcribe(signal);
    if (!heard.length) throw new Error('No speech was found.');
    publish(heard);
  }

  await checkpoint();
  const untranslated = cues.filter((c) => chosen(c) && !c.khmerText.trim());
  if (untranslated.length) {
    control.onStage('translating', `Translating ${untranslated.length} line${untranslated.length === 1 ? '' : 's'} to Khmer…`);
    const made = await adapters.translate(untranslated, signal);
    publish(
      cues.map((c) => {
        if (!untranslated.some((u) => u.cueId === c.cueId)) return c;
        const text = made.get(c.cueId)?.trim();
        return text
          ? { ...c, khmerText: text, status: 'translated', error: undefined }
          : { ...c, status: 'failed', error: 'Translation returned no text.' };
      })
    );
  }

  if (adapters.autoFix) {
    control.onStage('checking', 'Checking the captions…');
    publish(adapters.autoFix(cues).map((fixed, i) => (chosen(cues[i]) ? fixed : cues[i])));
  }

  const stale = cues.filter((c) => chosen(c) && c.khmerText.trim() && !(c.wavPath && c.contentHash === adapters.contentHash(c)));
  for (const [index, cue] of stale.entries()) {
    await checkpoint();
    control.onStage('voicing', `Voicing line ${index + 1} of ${stale.length}…`);
    try {
      const audio = await adapters.voice(cue, signal);
      patch(cue.cueId, { wavPath: audio.path, durationSec: audio.durationSec, contentHash: adapters.contentHash(cue), status: 'voiced', error: undefined });
    } catch (error) {
      // a cancelled line has not failed
      if (signal.aborted || isAbortError(error)) throw abortError();
      patch(cue.cueId, { status: 'failed', error: message(error), wavPath: undefined, contentHash: undefined });
    }
  }

  await checkpoint();
  const ready = cues.filter((c) => chosen(c) && c.status === 'voiced' && c.wavPath);
  if (ready.length) {
    control.onStage('inserting', `Adding ${ready.length} line${ready.length === 1 ? '' : 's'} to the timeline…`);
    // if this throws, the lines stay 'voiced' with their audio, ready to be inserted again
    const placed = new Map((await adapters.insert(ready)).map((c) => [c.cueId, c]));
    publish(cues.map((c) => (placed.has(c.cueId) ? { ...placed.get(c.cueId)!, status: 'inserted', error: undefined } : c)));
  }
  return cues;
}
