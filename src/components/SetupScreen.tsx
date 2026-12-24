import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Check, Loader2, X } from 'lucide-react';
import { Button } from './ui/Button';

type Item = Awaited<ReturnType<NonNullable<typeof window.kdmv>['checkRequirements']>>[number];

export const OPEN_SETUP = 'kdmv:open-setup';

/** Checks requirements before the app is shown, and stays out of the way when nothing is missing. */
export function SetupScreen({ children }: { children: ReactNode }) {
  const desktop = Boolean(window.kdmv?.checkRequirements);
  const [open, setOpen] = useState(false);
  const [starting, setStarting] = useState(desktop);
  const [items, setItems] = useState<Item[] | null>(null);
  const [installing, setInstalling] = useState('');
  const [line, setLine] = useState('');
  const [error, setError] = useState('');

  const check = useCallback(async () => {
    setItems(null);
    try {
      const found = await window.kdmv!.checkRequirements();
      setItems(found);
      return found;
    } catch (e) {
      setItems([]);
      setError(e instanceof Error ? e.message : String(e));
      return [];
    }
  }, []);

  useEffect(() => {
    if (!desktop) return;
    void check().then((found) => {
      setOpen(found.some((item) => !item.ok));
      setStarting(false);
    });
    const show = () => { setOpen(true); setError(''); void check(); };
    window.addEventListener(OPEN_SETUP, show);
    const stop = window.kdmv!.onSetupProgress(setLine);
    return () => { window.removeEventListener(OPEN_SETUP, show); stop(); };
  }, [desktop, check]);

  const install = async (ids: string[]) => {
    setError('');
    for (const id of ids) {
      setInstalling(id);
      setLine('Starting…');
      const result = await window.kdmv!.installRequirement(id);
      if (!result.ok) { setError(result.error || 'Installation failed.'); break; }
    }
    setInstalling('');
    await check();
  };

  if (starting) return <div className="setup-screen"><p className="setup-muted"><Loader2 size={16} className="spin" /> Checking requirements…</p></div>;
  const missing = items?.filter((item) => !item.ok) ?? [];
  return (
    <>
    {children}
    {open && <div className="setup-screen">
      <div className="setup-card">
        <h2>Requirements</h2>
        <p className="setup-muted">Kdmv Studio needs these programs. Installing downloads them from the internet.</p>
        {!items && <p className="setup-muted"><Loader2 size={16} className="spin" /> Checking…</p>}
        {items?.map((item) => (
          <div className="setup-row" key={item.id}>
            {installing === item.id ? <Loader2 size={18} className="spin" /> : item.ok ? <Check size={18} className="setup-ok" /> : <X size={18} className="setup-missing" />}
            <div>
              <b>{item.label}</b>
              <small>{item.use}</small>
              <small>{item.detail}{!item.ok && item.needs ? `. ${item.needs}.` : ''}{!item.ok && !item.canInstall && !item.needs ? '. Install it manually.' : ''}</small>
            </div>
            {!item.ok && item.canInstall && <Button disabled={Boolean(installing)} onClick={() => void install([item.id])}>Install</Button>}
          </div>
        ))}
        {installing && <p className="setup-log">{line}</p>}
        {error && <p className="setup-log setup-missing">{error}</p>}
        <footer>
          <Button disabled={!items || Boolean(installing)} onClick={() => { setError(''); void check(); }}>Check again</Button>
          {missing.length > 0 && (
            // Python comes before its packages in the list, so installing in order works
            <Button disabled={Boolean(installing) || !missing.some((item) => item.canInstall)} onClick={() => void install(missing.map((item) => item.id))}>Install all</Button>
          )}
          <Button variant="primary" disabled={Boolean(installing)} onClick={() => setOpen(false)}>
            {items && missing.length === 0 ? 'Open Kdmv Studio' : 'Continue anyway'}
          </Button>
        </footer>
      </div>
    </div>}
    </>
  );
}
