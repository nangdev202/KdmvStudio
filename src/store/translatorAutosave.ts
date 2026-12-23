/** Keeps the Translate page's lines on this computer, per video, so closing the app does not lose them. */
import type { TranslatorSegment } from '../types/translator';

const KEY = 'kdmv-translator-lines:v1';
const KEEP = 10;

interface Saved { video: string; segments: TranslatorSegment[] }
interface State { video: { filePath: string } | null; segments: TranslatorSegment[] }
interface Store {
  getState: () => State;
  setState: (patch: { segments: TranslatorSegment[] }) => void;
  subscribe: (listener: (state: State, previous: State) => void) => () => void;
}

/** Newest first. */
function read(storage: Storage): Saved[] {
  try {
    const list = JSON.parse(storage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

const translated = (segments: TranslatorSegment[]) => segments.some((s) => s.khmerText.trim());

function write(storage: Storage, video: string, segments: TranslatorSegment[]) {
  const list = read(storage);
  const old = list.find((entry) => entry.video === video);
  // Transcribing again starts with untranslated lines; do not let them replace a translation.
  if (old && translated(old.segments) && !translated(segments)) return;
  const rest = list.filter((entry) => entry.video !== video);
  try {
    storage.setItem(KEY, JSON.stringify([{ video, segments }, ...rest].slice(0, KEEP)));
  } catch {
    // Storage is full: the lines stay in memory and can still be exported.
  }
}

export function attachAutosave(store: Store, storage: Storage) {
  const videoOf = (state: State) => state.video?.filePath ?? '';
  const restore = () => {
    const state = store.getState();
    const saved = read(storage).find((entry) => entry.video === videoOf(state));
    if (!state.segments.length && saved) store.setState({ segments: saved.segments });
  };
  restore();
  return store.subscribe((state, previous) => {
    // Opening a video, even the same one again, empties the list: put its lines back.
    if (state.video !== previous.video && !state.segments.length) return restore();
    if (state.segments === previous.segments) return;
    // Transcription empties the list before refilling it, so an empty list is never saved.
    if (state.segments.length) write(storage, videoOf(state), state.segments);
  });
}
