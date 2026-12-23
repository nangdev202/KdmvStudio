import { useEffect, useState } from 'react';
import {
  Clock,
  Cpu,
  FilePlus2,
  FolderOpen,
  Languages,
  LayoutGrid,
  LayoutTemplate,
  Play,
  Save,
  Sparkles,
  X,
} from 'lucide-react';
import { PageShell } from './PageShell';
import { useEditorStore } from '../store/editorStore';
import { isDirty, useProjectStore } from '../store/useProjectStore';
import { useTimelineStore } from '../store/useTimelineStore';
import { useT } from '../i18n';

export function HomePage() {
  const tr = useT();
  const { title, filePath, recent, notice, newProject, openProject, saveProject, forget } = useProjectStore();
  const go = useEditorStore((s) => s.go);
  const openTranslator = useEditorStore((s) => s.openTranslator);
  const clips = useTimelineStore((s) => s.clips);
  const clipCount = clips.length;
  const unsaved = isDirty();
  const [hwSummary, setHwSummary] = useState<string>('');

  useEffect(() => {
    window.kdmv
      ?.deviceProfile()
      .then((p) => setHwSummary(`${p.cpuModel} · ${p.hwEncoder}`))
      .catch(() => {});
  }, []);

  return (
    <PageShell title="Studio Home">
      <div className="hm-wrap">
        {/* Hero Studio Banner */}
        <div className="hm-hero">
          <div className="hm-hero-copy">
            <span className="hm-badge">
              <Sparkles size={12} /> {tr('All-in-One Video Editor & AI Khmer Dubbing')}
            </span>
            <h2>{tr('Create, translate, and dub videos in one workspace.')}</h2>
            <p>
              Edit on a multi-track CapCut-style timeline, transcribe speech with Whisper, translate naturally to Khmer
              with Gemini, and dub with Edge TTS or local VoxCPM2.
            </p>
          </div>
          {hwSummary && (
            <button type="button" className="hm-hw-pill" onClick={() => go('settings')} title="Open Hardware & Performance Settings">
              <Cpu size={13} />
              <span>{hwSummary}</span>
            </button>
          )}
        </div>

        {/* Primary Action Cards */}
        <div className="hm-grid">
          <button className="hm-card primary" onClick={newProject}>
            <div className="hm-card-icon">
              <FilePlus2 size={20} />
            </div>
            <b>{tr('New Project')}</b>
            <span>{tr('Start editing on a fresh multi-track timeline')}</span>
          </button>

          <button className="hm-card accent" onClick={openTranslator}>
            <div className="hm-card-icon">
              <Languages size={20} />
            </div>
            <b>{tr('AI Khmer Translator')}</b>
            <span>Whisper → Gemini Khmer → AI Voiceover &amp; MP4</span>
          </button>

          <button className="hm-card" onClick={() => void openProject()}>
            <div className="hm-card-icon">
              <FolderOpen size={20} />
            </div>
            <b>{tr('Open Project')}</b>
            <span>{tr('Resume a saved .capproj studio project')}</span>
          </button>

          <button className="hm-card" onClick={() => go('templates')}>
            <div className="hm-card-icon">
              <LayoutTemplate size={20} />
            </div>
            <b>{tr('Templates')}</b>
            <span>{tr('Ready-made titles and social aspect ratios')}</span>
          </button>

          <button className="hm-card" onClick={() => go('tools')}>
            <div className="hm-card-icon">
              <LayoutGrid size={20} />
            </div>
            <b>{tr('All Tools')}</b>
            <span>{tr('Every feature in one place')}</span>
          </button>

          {clipCount > 0 && (
            <button className="hm-card resume" onClick={() => go('editor')}>
              <div className="hm-card-icon">
                <Play size={20} />
              </div>
              <b>{tr('Continue Editing')}</b>
              <span>
                {title} · {clipCount} {clipCount === 1 ? 'clip' : 'clips'}
              </span>
            </button>
          )}
        </div>

        {notice && <p className="proxy-error">{notice}</p>}

        {clipCount > 0 && (
          <section className="hm-save-panel" aria-label="Save current project">
            <div className="hm-save-copy">
              <span className="hm-save-icon"><Save size={17} /></span>
              <div>
                <b>{title}</b>
                <span className={unsaved ? 'hm-save-state dirty' : 'hm-save-state'}>
                  {unsaved ? 'Unsaved changes' : filePath ? 'All changes saved' : 'Not saved to a project file yet'}
                </span>
                {filePath && <small title={filePath}>{filePath}</small>}
              </div>
            </div>
            <div className="hm-save-actions">
              <button type="button" className="hm-save-primary" onClick={() => void saveProject()}>
                <Save size={14} /> Save Project
              </button>
              <button type="button" className="hm-save-secondary" onClick={() => void saveProject(true)}>Save As…</button>
            </div>
          </section>
        )}

        {/* Recent Projects Panel */}
        <section className="stg-panel" style={{ marginTop: 6 }}>
          <div className="hm-recent-head">
            <Clock size={15} />
            <h3>{tr('Recent Projects')}</h3>
            <span className="vts-count-pill">{recent.length}</span>
          </div>
          {recent.length === 0 ? (
            <div className="hm-empty">{tr('Projects you save or open will appear here for one-click access.')}</div>
          ) : (
            <ul className="hm-recent-list">
              {recent.map((r) => (
                <li key={r.path}>
                  <button className="hm-recent-open" onClick={() => void openProject(r.path)}>
                    <b>{r.name}</b>
                    <span>{r.path}</span>
                  </button>
                  <time>{new Date(r.openedAt).toLocaleDateString()}</time>
                  <button
                    className="vts-row-del"
                    title="Remove from recent list (keeps file on disk)"
                    onClick={() => forget(r.path)}
                  >
                    <X size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </PageShell>
  );
}
