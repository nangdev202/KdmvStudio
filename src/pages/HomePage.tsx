import { FilePlus2, FolderOpen, LayoutTemplate, Play, X } from 'lucide-react';
import { PageShell } from './PageShell';
import { useEditorStore } from '../store/editorStore';
import { useProjectStore } from '../store/useProjectStore';
import { useTimelineStore } from '../store/useTimelineStore';

export function HomePage() {
  const { title, recent, notice, newProject, openProject, forget } = useProjectStore();
  const go = useEditorStore(s => s.go);
  const clipCount = useTimelineStore(s => s.clips.length);
  return <PageShell title="Projects">
    <div className="home-actions">
      <button onClick={newProject}><FilePlus2 size={22} /><b>New project</b><span>Start with an empty timeline</span></button>
      <button onClick={() => void openProject()}><FolderOpen size={22} /><b>Open project</b><span>Choose a .capproj file</span></button>
      <button onClick={() => go('templates')}><LayoutTemplate size={22} /><b>Start from a template</b><span>Titles and frame size set up for you</span></button>
      {clipCount > 0 && <button onClick={() => go('editor')}><Play size={22} /><b>Continue editing</b><span>{title}, {clipCount} {clipCount === 1 ? 'clip' : 'clips'}</span></button>}
    </div>
    {notice && <p className="proxy-error">{notice}</p>}
    <h2>Recent</h2>
    {recent.length === 0 ? <p className="muted">Projects you save or open appear here.</p> : <ul className="recent-list">{recent.map(r =>
      <li key={r.path}>
        <button className="recent-open" onClick={() => void openProject(r.path)}><b>{r.name}</b><span>{r.path}</span></button>
        <time>{new Date(r.openedAt).toLocaleDateString()}</time>
        <button className="icon-btn" title="Remove from this list (the file is kept)" onClick={() => forget(r.path)}><X size={14} /></button>
      </li>)}</ul>}
  </PageShell>;
}
