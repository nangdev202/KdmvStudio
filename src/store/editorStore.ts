import { create } from 'zustand';
import type { AspectRatio, AssetTab, EditorState } from '../types/editor';
import type { AudioGenMode } from '../types/audioGen';
import { useSettingsStore } from './useSettingsStore';

/** Something for the editor to open as soon as it is on screen, chosen from another page. */
export type EditorRequest =
  | { captions: 'generate' | 'edit' | 'timing' | 'style' | 'translate' | 'voiceover' }
  | { audio: AudioGenMode }
  | { tab: AssetTab }
  | { exportVideo: true }
  | { shortcuts: true };

export type Page = 'tools' | 'home' | 'templates' | 'editor' | 'settings' | 'help';

interface EditorStore {
  page: Page;
  state: EditorState;
  go: (page: Page) => void;
  openTranslator: () => void;
  request: EditorRequest | null;
  openTool: (request: EditorRequest) => void;
  clearRequest: () => void;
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
    state: { activeTab: 'Media', selectedClipId: null, isPlaying: false, aspectRatio: useSettingsStore.getState().defaultAspectRatio, zoom: 100 },
    go: page => { patch({ isPlaying: false }); set({ page }); },
    request: null,
    openTool: request => set(s => ({ page: 'editor', request, state: { ...s.state, isPlaying: false, activeTab: 'tab' in request ? request.tab : s.state.activeTab } })),
    clearRequest: () => set({ request: null }),
    openTranslator: () => set(s => ({ page: 'editor', state: { ...s.state, isPlaying: false, activeTab: 'Translate' } })),
    setTab: activeTab => patch({ activeTab }),
    togglePlay: () => set(s => ({ state: { ...s.state, isPlaying: !s.state.isPlaying } })),
    setRatio: aspectRatio => patch({ aspectRatio }),
    selectClip: selectedClipId => patch({ selectedClipId }),
    setZoom: zoom => patch({ zoom }),
  };
});
