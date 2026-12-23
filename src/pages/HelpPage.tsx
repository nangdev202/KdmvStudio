import { Keyboard, Languages, Sparkles, Video } from 'lucide-react';
import { PageShell } from './PageShell';

const shortcuts = [
  ['Space / K', 'Play or pause'],
  ['J / L', 'Jump back / forward 1s'],
  ['← →', 'Step one frame'],
  ['S or ⌘ B', 'Split selected clip at playhead'],
  ['[ / ]', 'Trim clip start / end to playhead'],
  ['0', 'Zoom timeline to fit'],
  ['M', 'Toggle beat marker at playhead'],
  ['Delete / ⇧ Delete', 'Delete / ripple delete clip'],
  ['⌘ Z / ⇧ ⌘ Z', 'Undo / redo'],
  ['⌘ S / ⇧ ⌘ S', 'Save / save as'],
  ['⌘ O', 'Open project'],
  ['⌘ C / ⌘ V', 'Copy / paste clip'],
  ['⌘ D', 'Duplicate clip'],
];

export function HelpPage() {
  return (
    <PageShell title="Help & Shortcuts">
      <div className="hm-wrap hlp-grid">
        <div className="stg-stack">
          <section className="stg-panel">
            <header className="stg-panel-head">
              <div className="stg-panel-icon accent">
                <Languages size={18} />
              </div>
              <div>
                <h2>AI Khmer Translator &amp; Dubbing</h2>
                <p>Built directly inside the Editor under the Translate rail tool.</p>
              </div>
            </header>
            <ol className="hlp-steps">
              <li>
                Open <b>Translate</b> in the left tool rail and import a video (or click <b>Use Selected</b> for a
                timeline clip).
              </li>
              <li>
                Click <b>Transcribe Audio</b> (Whisper) — subtitles stream live onto the Timeline — or import a UTF-8{' '}
                <code>.srt</code>.
              </li>
              <li>
                Enter your Gemini API key in <b>Translate</b> (or Settings) and translate all lines into natural spoken
                Khmer (customize <code>prompts/translate.txt</code> anytime).
              </li>
              <li>
                In <b>Dub</b>, generate Khmer voice with <b>Edge TTS</b> or local <b>VoxCPM2</b>, then click{' '}
                <b>Apply Dub &amp; Subs to Timeline</b> or <b>Export Dubbed MP4</b> (or use{' '}
                <b>1-Click Auto Translate &amp; Dub</b>).
              </li>
            </ol>
          </section>

          <section className="stg-panel">
            <header className="stg-panel-head">
              <div className="stg-panel-icon">
                <Video size={18} />
              </div>
              <div>
                <h2>Timeline Editing Workflow</h2>
                <p>Multi-track editing with GPU hardware acceleration.</p>
              </div>
            </header>
            <ol className="hlp-steps">
              <li>Import video, audio, or images from the Media panel and drop them onto the Timeline.</li>
              <li>Drag clip edges to trim, press <code>S</code> to split, or use <code>[</code> / <code>]</code> to trim to playhead.</li>
              <li>Select any clip to adjust transform, color, effects, speed curves, or audio in the right Inspector.</li>
              <li>Press <b>Export</b> in the top-right and pick a platform preset (hardware GPU encoding enabled automatically).</li>
            </ol>
          </section>

          <section className="stg-panel">
            <header className="stg-panel-head">
              <div className="stg-panel-icon">
                <Sparkles size={18} />
              </div>
              <div>
                <h2>AI &amp; Performance Tips</h2>
                <p>Get the fastest workflow on your device.</p>
              </div>
            </header>
            <p className="muted" style={{ margin: 0, lineHeight: 1.6 }}>
              Visit <b>Settings → System &amp; Hardware</b> to check detected GPU encoding (e.g., Apple VideoToolbox),
              run <b>Auto-Tune</b>, or clear cached preview proxies. Use Whisper <b>Tiny / Base</b> for ultra-fast
              drafts and <b>Small / Medium</b> for maximum accuracy.
            </p>
          </section>
        </div>

        <section className="stg-panel">
          <header className="stg-panel-head">
            <div className="stg-panel-icon">
              <Keyboard size={18} />
            </div>
            <div>
              <h2>Keyboard Shortcuts</h2>
              <p>On Windows and Linux use Ctrl in place of ⌘.</p>
            </div>
          </header>
          <div className="hlp-shortcuts">
            {shortcuts.map(([keys, action]) => (
              <div className="hlp-shortcut-row" key={keys}>
                <span>{action}</span>
                <kbd>{keys}</kbd>
              </div>
            ))}
          </div>
        </section>
      </div>
    </PageShell>
  );
}
