import { describe, expect, it } from 'vitest';
import { createStore } from 'zustand/vanilla';
import { attachAutosave } from './translatorAutosave';
import type { TranslatorSegment } from '../types/translator';

const line = (khmerText: string): TranslatorSegment => ({ index: 1, startSec: 0, endSec: 1, originalText: '我没事', khmerText, status: 'Translated', audioPath: null });

function memory(): Storage {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) } as Storage;
}

const app = (storage: Storage) => {
  const store = createStore<{ video: { filePath: string } | null; segments: TranslatorSegment[] }>(() => ({ video: null, segments: [] }));
  attachAutosave(store, storage);
  return store;
};

describe('translator autosave', () => {
  it('brings the lines back when the same video is opened again', () => {
    const storage = memory();
    const first = app(storage);
    first.setState({ video: { filePath: 'a.mp4' }, segments: [] });
    first.setState({ segments: [line('ខ្មែរ')] });

    const second = app(storage);
    second.setState({ video: { filePath: 'b.mp4' }, segments: [] });
    expect(second.getState().segments).toEqual([]);
    second.setState({ video: { filePath: 'a.mp4' }, segments: [] });
    expect(second.getState().segments[0].khmerText).toBe('ខ្មែរ');
  });

  it('keeps a translation when the video is transcribed again', () => {
    const storage = memory();
    const first = app(storage);
    first.setState({ segments: [line('ខ្មែរ')] });
    first.setState({ segments: [] });
    first.setState({ segments: [line('')] });
    expect(app(storage).getState().segments[0].khmerText).toBe('ខ្មែរ');
  });
});
