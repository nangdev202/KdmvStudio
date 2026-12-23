import { PanelSection } from '../ui/PanelSection';
import { Button } from '../ui/Button';
import { ColorPopover } from '../ui/ColorPopover';
import { useTimelineStore } from '../../store/useTimelineStore';
import { applyPreset, captionPresets } from '../../utils/captionPresets';
import type { TextStyle, TimelineClipState } from '../../types/editor';
import { CAPTION_FONTS, CAPTION_STYLE_PRESETS } from '../../types/captionPresets';
import { applyCaptionPresetToClip, getFontCssStack } from '../../utils/captionPresetResolver';
import { useState } from 'react';
import { Modal } from '../ui/Modal';

interface Props { captions: TimelineClipState[]; targets: ReadonlySet<string>; scope: string; onStatus: (text: string) => void; }

export function StyleTab({ captions, targets, scope, onStatus }: Props) {
  const edit = useTimelineStore(s => s.editClips);
  const first = captions.find(c => targets.has(c.id))?.textStyle;
  const speakers = [...new Set(captions.flatMap(c => c.speakerId ?? []))].sort();
  const colour = (match: (c: TimelineClipState) => boolean, key: 'color' | 'secondaryColor', value: string) =>
    edit(list => list.map(c => (match(c) && c.textStyle && c.textStyle[key] !== value ? { ...c, textStyle: { ...c.textStyle, [key]: value } as TextStyle } : c)));
  const row = (label: string, value: string, onChange: (hex: string) => void) =>
    <div className="speaker-row" key={label}><span>{label}</span><ColorPopover align="end" value={value} onChange={onChange} /></div>;

  if (!captions.length) return <p className="muted">No captions yet. Generate them, or import an .srt file.</p>;
  const [script, setScript] = useState<'all'|'khmer'|'latin'>('all');
  const [category, setCategory] = useState('all');
  const [saving, setSaving] = useState(false); const [name, setName] = useState('');
  const customs = useTimelineStore(s => s.customCaptionPresets);
  const apply = (id: string) => { edit(list => list.map(c => targets.has(c.id) ? applyCaptionPresetToClip(c, id) : c)); onStatus(`Applied preset to ${scope}.`); };
  const font = (family: string) => edit(list => list.map(c => targets.has(c.id) ? { ...c, textStyle: { ...(c.textStyle as any), fontFamily: family } } : c));
  return <>
    <PanelSection title="Presets">
      <p className="muted">Applies to {scope}.</p>
      <div className="preset-row">{['all','classroom','karaoke','creator','editorial','lower-third'].map(c => <Button key={c} variant={category===c?'primary':'secondary'} onClick={()=>setCategory(c)}>{c === 'all' ? 'All' : c.replace('-', ' ')}</Button>)}</div>
      <div className="caption-preset-grid">{CAPTION_STYLE_PRESETS.filter(p=>category==='all'||p.category===category).map(p=><Button key={p.id} className="caption-preset-card" onClick={()=>apply(p.id)}><span style={{color:p.badgeHex,fontFamily:getFontCssStack(p.style.fontFamily)}}>Aa សួស្តី</span>{p.name}</Button>)}</div>
      <Button onClick={()=>setSaving(true)}>Save as Preset</Button>
    </PanelSection>
    <PanelSection title="Custom"><div className="caption-preset-grid">{customs.map(p=><div className="caption-preset-card" key={p.id}><Button onClick={()=>{useTimelineStore.getState().applyCustomCaptionPreset(p.id,'selected')}}>{p.name}</Button><Button variant="icon" onClick={()=>useTimelineStore.getState().deleteCustomCaptionPreset(p.id)}>×</Button></div>)}</div>{!customs.length&&<p className="muted">No custom caption presets yet.</p>}</PanelSection>
    <PanelSection title="Fonts">
      <div className="preset-row">{(['all','khmer','latin'] as const).map(s=><Button key={s} variant={script===s?'primary':'secondary'} onClick={()=>setScript(s)}>{s[0].toUpperCase()+s.slice(1)}</Button>)}</div>
      <div className="caption-font-grid">{CAPTION_FONTS.filter(f=>script==='all'||f.script===script||f.script==='both').map(f=><Button key={f.family} variant={first?.fontFamily===f.family?'primary':'secondary'} onClick={()=>font(f.family)}><span style={{fontFamily:f.fallbackCss}}>សួស្តី / Hello</span>{f.label}</Button>)}</div>
    </PanelSection>
    <PanelSection title="Colors">
      {row('First language', first?.color ?? '#F4F4F6', hex => colour(c => targets.has(c.id), 'color', hex))}
      {row('Second language', first?.secondaryColor ?? '#00C4CC', hex => colour(c => targets.has(c.id), 'secondaryColor', hex))}
      {speakers.map(id => row(`Speaker ${id}`, captions.find(c => c.speakerId === id)?.textStyle?.color ?? '#F4F4F6', hex => colour(c => c.speakerId === id, 'color', hex)))}
    </PanelSection>
    {saving&&<Modal title="Save caption preset" onClose={()=>setSaving(false)}><label className="modal-field">Preset name<input autoFocus value={name} onChange={e=>setName(e.target.value)} /></label><div className="modal-actions"><Button variant="primary" disabled={!name.trim()} onClick={()=>{const id=[...targets][0];if(id)useTimelineStore.getState().saveCustomCaptionPreset(name,id);setName('');setSaving(false)}}>Save</Button><Button onClick={()=>setSaving(false)}>Cancel</Button></div></Modal>}
  </>;
}
