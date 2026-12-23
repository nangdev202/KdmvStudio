import type { ReactNode } from 'react';
import { useEditorStore, type Page } from '../store/editorStore';

const links: { page: Page; label: string }[] = [
  { page: 'home', label: 'Home' },
  { page: 'templates', label: 'Templates' },
  { page: 'editor', label: 'Editor' },
  { page: 'settings', label: 'Settings' },
  { page: 'help', label: 'Help' },
];

export function PageShell({ title, children }: { title: string; children: ReactNode }) {
  const page = useEditorStore((s) => s.page);
  const go = useEditorStore((s) => s.go);
  return (
    <main className="app">
      <header className="topbar ed-topbar">
        <button className="brand brand-link" onClick={() => go('home')}>
          <div className="brandmark">K</div>
          <span>
            Kdmv<b>Studio</b>
          </span>
        </button>
        <nav className="page-nav">
          {links.map((l) => (
            <button key={l.page} className={l.page === page ? 'active' : ''} onClick={() => go(l.page)}>
              {l.label}
            </button>
          ))}
        </nav>
      </header>
      <div className="page">
        <div className="page-body">
          <h1>{title}</h1>
          {children}
        </div>
      </div>
    </main>
  );
}
