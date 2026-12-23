import { useState } from 'react';
import type { CustomCaptionPreset } from '../../types/projectFile';
import { Button } from '../ui/Button';
import { PanelSection } from '../ui/PanelSection';
import { getFontCssStack } from '../../utils/captionPresetResolver';
import { useTimelineStore } from '../../store/useTimelineStore';

export function CustomCaptionPresetsList({ presets, onSave }: { presets: CustomCaptionPreset[]; onSave: () => void }) {
  const [active, setActive] = useState<string>();
  const [editing, setEditing] = useState<string>();
  const [name, setName] = useState('');
  const store = useTimelineStore.getState();
  const rename = (p: CustomCaptionPreset) => { const next = name.trim(); if (next) store.renameCustomCaptionPreset(p.id, next); setEditing(undefined); };
  return <PanelSection title="Custom">
    {!presets.length ? <div className="custom-caption-empty"><p>No saved caption presets.</p><Button onClick={onSave}>Save as Preset</Button></div> : <div className="caption-preset-grid">
      {presets.map(p => <div key={p.id} className={`caption-preset-card ${active === p.id ? 'active' : ''}`} style={{ background: '#222228', border: `1px solid ${active === p.id ? '#00C4CC' : '#2C2C35'}`, borderRadius: 4, padding: 8 }} onClick={() => setActive(p.id)}>
        <div style={{ color: p.badgeHex, fontFamily: getFontCssStack(p.style.fontFamily), fontSize: 16 }}>សួស្តី / Sample</div>
        <div>{editing === p.id ? <input autoFocus value={name} onChange={e => setName(e.target.value)} onKeyDown={e => e.key === 'Enter' && rename(p)} /> : p.name}</div>
        <div className="muted tabular-nums">{p.style.fontFamily} · {p.style.fontSize}px · Karaoke {p.style.karaokeHighlight ? 'ON' : 'OFF'}</div>
        <div className="preset-row"><Button onClick={() => store.applyCustomCaptionPreset(p.id, 'selected')}>Apply Selected</Button><Button onClick={() => store.applyCustomCaptionPreset(p.id, 'all-subtitles')}>Apply All Subtitles</Button></div>
        <div className="preset-row"><Button onClick={() => { setEditing(p.id); setName(p.name); }}>Rename</Button><Button onClick={() => store.deleteCustomCaptionPreset(p.id)}>Delete</Button></div>
      </div>)}
    </div>}
  </PanelSection>;
}
