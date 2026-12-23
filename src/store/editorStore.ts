import { create } from 'zustand';
import type { AspectRatio, AssetTab, EditorState } from '../types/editor';

export type Page = 'home' | 'templates' | 'editor' | 'settings' | 'help';

interface EditorStore {
  page: Page;
  state: EditorState;
  go: (page: Page) => void;
  openTranslator: () => void;
  setTab: (activeTab: AssetTab) => void;
  togglePlay: () => void;
  setRatio: (aspectRatio: AspectRatio) => void;
  selectClip: (selectedClipId: string) => void;
  setZoom: (zoom: number) => void;
}

export const useEditorStore = create<EditorStore>(set => {
  const patch = (next: Partial<EditorState>) => set(s => ({ state: { ...s.state, ...next } }));
  return {
    page: 'home',
    state: { activeTab: 'Media', selectedClipId: null, isPlaying: false, aspectRatio: '16:9', zoom: 100 },
    go: page => { patch({ isPlaying: false }); set({ page }); },
    openTranslator: () => set(s => ({ page: 'editor', state: { ...s.state, isPlaying: false, activeTab: 'Translate' } })),
    setTab: activeTab => patch({ activeTab }),
    togglePlay: () => set(s => ({ state: { ...s.state, isPlaying: !s.state.isPlaying } })),
    setRatio: aspectRatio => patch({ aspectRatio }),
    selectClip: selectedClipId => patch({ selectedClipId }),
    setZoom: zoom => patch({ zoom }),
  };
});
