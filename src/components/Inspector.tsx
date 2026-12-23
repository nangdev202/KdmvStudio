import { useState } from 'react';
import { useTimelineStore } from '../store/useTimelineStore';
import { Tabs } from './ui/Tabs';
import { SpeedCurveEditor } from './inspector/SpeedCurveEditor';
import { KeyframeInspector } from './inspector/KeyframeInspector';
import { ChromaKeySection } from './inspector/ChromaKeySection';
import { MaskingSection } from './inspector/MaskingSection';
import { SmartTools } from './inspector/SmartTools';
import { mediaKind } from '../utils/media';
import { EffectsSection } from './inspector/EffectsSection';
import { ProxyPanel } from './ProxyPanel';
import { AudioPanel } from './AudioPanel';
import { TextPanel } from './TextPanel';
import { AdjustmentPanel } from './AdjustmentPanel';
import { AutoDuckingSection } from './inspector/AutoDuckingSection';

type Tab = 'Video' | 'Text' | 'Audio' | 'Speed' | 'Effect';
type TransformKey = 'x' | 'y' | 'scale' | 'rotation' | 'opacity';
const fields: [TransformKey, string, number, string][] = [['scale', 'Scale', 100, '%'], ['x', 'Position X', 1, 'px'], ['y', 'Position Y', 1, 'px'], ['rotation', 'Rotation', 1, '°'], ['opacity', 'Opacity', 100, '%']];

export function Inspector() {
  const clip = useTimelineStore(s => s.clips.find(c => c.id === s.selectedClipId));
  const update = useTimelineStore(s => s.updateTransform);
  const [chosen, setTab] = useState<Tab>('Video');
  if (!clip) return <aside className="inspector"><div className="inspector-head">Properties</div><div className="empty-inspector">Select a clip to edit its properties.</div></aside>;

  const tabs: Tab[] = clip.type === 'effect' ? ['Effect'] : clip.type === 'audio' ? ['Audio', 'Speed'] : clip.type === 'text' ? ['Text', 'Video'] : ['Video', 'Audio', 'Speed'];
  const tab = tabs.includes(chosen) ? chosen : tabs[0];
  const visual = clip.type === 'video' || clip.type === 'overlay';

  return <aside className="inspector">
    <div className="inspector-head"><span>Properties</span><span className="clip-badge">{clip.type}</span></div>
    <Tabs variant="underline" value={tab} onChange={setTab} items={tabs.map(t=>({id:t,label:t}))}/>
    {tab === 'Video' && <>
      <section className="inspector-section"><label>Transform</label>{fields.map(([key, label, factor, suffix]) =>
        <div className="field" key={key}><span>{label}</span>
          <input type="number" value={Math.round(clip.transform[key] * factor * 100) / 100} onChange={e => update(clip.id, { [key]: Number(e.target.value) / factor })} />
          <small>{suffix}</small></div>)}</section>
      {visual && <><AdjustmentPanel clipId={clip.id} />{mediaKind(clip.src) === 'image' && <SmartTools clipId={clip.id} />}<EffectsSection clipId={clip.id} /><ChromaKeySection clipId={clip.id} /><MaskingSection clipId={clip.id} /><ProxyPanel /></>}
      <KeyframeInspector clipId={clip.id} />
    </>}
    {tab === 'Effect' && <EffectsSection clipId={clip.id} />}
    {tab === 'Text' && <TextPanel clipId={clip.id} />}
    {tab === 'Audio' && <><AudioPanel clipId={clip.id} /><AutoDuckingSection clipId={clip.id} /><SmartTools clipId={clip.id} /></>}
    {tab === 'Speed' && <SpeedCurveEditor clipId={clip.id} />}
  </aside>;
}
