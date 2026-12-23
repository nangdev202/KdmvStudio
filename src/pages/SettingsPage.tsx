import { useCallback, useEffect, useState } from 'react';
import { PageShell } from './PageShell';
import { Button } from '../components/ui/Button';
import { SliderInput } from '../components/ui/SliderInput';
import { useSettingsStore, type ExportDefaults } from '../store/useSettingsStore';

export function SettingsPage() {
  const { resolution, fps, preset, crf, autosaveFile, update } = useSettingsStore();
  const [ffmpeg, setFfmpeg] = useState('Checking…');
  const [cache, setCache] = useState('');
  const check = useCallback(async () => {
    if (!window.kdmv) return setFfmpeg('Available only in the desktop app.');
    setFfmpeg('Checking…');
    const status = await window.kdmv.ffmpegStatus();
    setFfmpeg(!status.installed ? 'Not installed. Export needs it: run "brew install ffmpeg" in Terminal.'
      : status.canDrawText ? `Ready (version ${status.version}).` : `Version ${status.version} is installed but cannot draw text. Try "brew install ffmpeg-full".`);
  }, []);
  useEffect(() => { void check(); }, [check]);
  const clear = async () => {
    if (!window.kdmv) return;
    const { freedBytes } = await window.kdmv.clearProxyCache();
    setCache(`Freed ${(freedBytes / 1e6).toFixed(1)} MB.`);
  };
  return <PageShell title="Settings">
    <section className="page-card"><h2>Export defaults</h2>
      <label className="modal-field">Resolution<select className="design-select" value={resolution} onChange={e => update({ resolution: e.target.value as ExportDefaults['resolution'] })}><option>720p</option><option>1080p</option><option>4K</option></select></label>
      <label className="modal-field">Frames per second<select className="design-select" value={fps} onChange={e => update({ fps: Number(e.target.value) as ExportDefaults['fps'] })}><option value="24">24</option><option value="30">30</option><option value="60">60</option></select></label>
      <label className="modal-field">Encoding speed<select className="design-select" value={preset} onChange={e => update({ preset: e.target.value as ExportDefaults['preset'] })}><option value="veryfast">Fast, larger file</option><option value="medium">Balanced</option><option value="slow">Slow, smaller file</option></select></label>
      <SliderInput label="Quality (CRF, lower is better)" value={crf} min={16} max={32} onChange={value => update({ crf: value })} />
    </section>
    <section className="page-card"><h2>Autosave</h2><p>Your work is always kept on this computer and comes back when you reopen the app.</p>
      <label className="check"><input type="checkbox" checked={autosaveFile} onChange={e => update({ autosaveFile: e.target.checked })} /> Also save changes to the project file, once it has one</label></section>
    <section className="page-card"><h2>FFmpeg</h2><p>{ffmpeg}</p><Button onClick={() => void check()}>Check again</Button></section>
    <section className="page-card"><h2>Storage</h2><p>Preview copies of large videos are cached on this computer.</p><Button onClick={() => void clear()}>Clear preview cache</Button>{cache && <p className="muted">{cache}</p>}</section>
  </PageShell>;
}
