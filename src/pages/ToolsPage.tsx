import { AudioLines, Captions, Clock, Download, HelpCircle, Keyboard, Languages, Mic, Music, Palette, Settings, Sparkles, Sticker, Wand2, type LucideIcon } from 'lucide-react';
import { PageShell } from './PageShell';
import { BatchDub } from '../components/BatchDub';
import { useEditorStore, type EditorRequest, type Page } from '../store/editorStore';
import { useT } from '../i18n';

type Tool = [LucideIcon, string, string, EditorRequest | { page: Page }];

const GROUPS: [string, Tool[]][] = [
  ['Captions & dubbing', [
    [Wand2, 'One-click Khmer dub', 'Transcribe, translate and voice the whole timeline', { captions: 'generate' }],
    [Captions, 'Auto captions', 'Turn speech into timed subtitles', { captions: 'generate' }],
    [Languages, 'Translate & glossary', 'Translate captions to Khmer with your own terms', { captions: 'translate' }],
    [Mic, 'Voiceover studio', 'Voices per speaker, redo only changed lines', { captions: 'voiceover' }],
    [Clock, 'Caption timing', 'Shift and fix subtitle timing', { captions: 'timing' }],
    [Palette, 'Caption styles', 'Khmer fonts, highlight and outline', { captions: 'style' }],
  ]],
  ['Audio', [
    [AudioLines, 'Text to speech', 'Read any script aloud in Khmer', { audio: 'tts' }],
    [Music, 'Music & sound effects', 'Add background music and effects', { audio: 'music' }],
  ]],
  ['Edit & export', [
    [Languages, 'Translator', 'Translate and dub a single video', { tab: 'Translate' }],
    [Sticker, 'Effects & stickers', 'Looks, overlays and Khmer stickers', { tab: 'Stickers' }],
    [Download, 'Export & render queue', 'Save MP4, social sizes and more', { exportVideo: true }],
  ]],
  ['Help & setup', [
    [Keyboard, 'Keyboard shortcuts', 'Edit faster from the keyboard', { shortcuts: true }],
    [Settings, 'Settings', 'API keys, voices, export and hardware', { page: 'settings' }],
    [HelpCircle, 'Help', 'Guides and diagnostics', { page: 'help' }],
  ]],
];

export function ToolsPage() {
  const tr = useT();
  const { go, openTool } = useEditorStore.getState();
  return (
    <PageShell title={tr('Tools')}>
      <div className="hm-wrap">
        <BatchDub />
        {GROUPS.map(([title, tools]) => (
          <section key={title} className="tools-group">
            <h3>
              <Sparkles size={13} /> {tr(title)}
            </h3>
            <div className="tools-grid">
              {tools.map(([Icon, name, about, target]) => (
                <button key={name} className="hm-card" onClick={() => ('page' in target ? go(target.page) : openTool(target))}>
                  <div className="hm-card-icon">
                    <Icon size={20} />
                  </div>
                  <b>{tr(name)}</b>
                  <span>{tr(about)}</span>
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </PageShell>
  );
}
