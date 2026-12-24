import type { ReactNode } from 'react';
import { useEditorStore, type Page } from '../store/editorStore';
import { LanguageSwitch } from '../components/LanguageSwitch';
import { useT } from '../i18n';

const links: { page: Page; label: string }[] = [
  { page: 'home', label: 'Home' },
  { page: 'tools', label: 'Tools' },
  { page: 'templates', label: 'Templates' },
  { page: 'editor', label: 'Editor' },
  { page: 'settings', label: 'Settings' },
  { page: 'help', label: 'Help' },
];

export function PageShell({ title, children }: { title: string; children: ReactNode }) {
  const tr = useT();
  const page = useEditorStore((s) => s.page);
  const go = useEditorStore((s) => s.go);
  return (
    <main className="app">
      <header className="topbar ed-topbar">
        <button className="brand brand-link" onClick={() => go('home')}>
          <div className="brandmark">K</div>
          <span>
            Kdmv <b>Studio</b>
          </span>
        </button>
        <nav className="page-nav">
          {links.map((l) => (
            <button key={l.page} className={l.page === page ? 'active' : ''} onClick={() => go(l.page)}>
              {tr(l.label)}
            </button>
          ))}
        </nav>
        <LanguageSwitch />
      </header>
      <div className="page">
        <div className="page-body">
          <h1>{tr(title)}</h1>
          {children}
        </div>
      </div>
    </main>
  );
}
