import { useState } from 'react';
import { Languages, Upload } from 'lucide-react';
import { useTimelineStore } from '../store/useTimelineStore';
import { useEditorStore } from '../store/editorStore';
import { useMediaStore } from '../store/useMediaStore';
import { Tabs } from './ui/Tabs';
import { Button } from './ui/Button';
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
import { FilterPanel } from './FilterPanel';
import { AutoDuckingSection } from './inspector/AutoDuckingSection';
import { LutSection } from './inspector/LutSection';

type Tab = 'Video' | 'Text' | 'Audio' | 'Speed' | 'Effect';
type TransformKey = 'x' | 'y' | 'scale' | 'rotation' | 'opacity';
const fields: [TransformKey, string, number, string][] = [
  ['scale', 'Scale', 100, '%'],
  ['x', 'Position X', 1, 'px'],
  ['y', 'Position Y', 1, 'px'],
  ['rotation', 'Rotation', 1, '°'],
  ['opacity', 'Opacity', 100, '%'],
];

export function Inspector() {
  const clip = useTimelineStore((s) => s.clips.find((c) => c.id === s.selectedClipId));
  const update = useTimelineStore((s) => s.updateTransform);
  const resetTransform = useTimelineStore((s) => s.resetTransform);
  const extractAudio = useTimelineStore((s) => s.extractAudioFromClip);
  // Until a tab is picked, each kind of clip opens on its first one: a subtitle on its words.
  const [chosen, setTab] = useState<Tab | null>(null);

  if (!clip) {
    return (
      <aside className="inspector ed-inspector-scroll">
        <div className="inspector-head">
          <span>Properties</span>
        </div>
        <div className="empty-inspector">
          <p style={{ margin: '0 0 12px' }}>Select any clip on the timeline to edit transform, color, audio, effects, or speed.</p>
          <div className="ed-empty-actions">
            <button
              type="button"
              className="vts-btn-secondary"
              onClick={() => {
                useEditorStore.getState().setTab('Media');
                void useMediaStore.getState().pickFiles();
              }}
            >
              <Upload size={13} /> Import Media
            </button>
            <button
              type="button"
              className="vts-btn-secondary"
              onClick={() => useEditorStore.getState().setTab('Translate')}
            >
              <Languages size={13} /> AI Khmer Translator
            </button>
          </div>
        </div>
      </aside>
    );
  }

  const tabs: Tab[] =
    clip.type === 'effect'
      ? ['Effect']
      : clip.type === 'audio'
      ? ['Audio', 'Speed']
      : clip.type === 'text'
      ? ['Text', 'Video']
      : ['Video', 'Audio', 'Speed'];
  const tab = chosen && tabs.includes(chosen) ? chosen : tabs[0];
  const visual = clip.type === 'video' || clip.type === 'overlay';
  const isVideoFile = visual && mediaKind(clip.src) === 'video';

  return (
    <aside className="inspector ed-inspector-scroll">
      <div className="inspector-head">
        <span className="ed-insp-title" title={clip.name}>{clip.name || 'Properties'}</span>
        <span className="clip-badge">{clip.type}</span>
      </div>
      <Tabs variant="underline" value={tab} onChange={setTab} items={tabs.map((t) => ({ id: t, label: t }))} />
      {tab === 'Video' && (
        <>
          <section className="inspector-section">
            <div className="section-row">
              <label>Transform</label>
              <Button variant="ghost" onClick={() => resetTransform(clip.id)}>
                Reset
              </Button>
            </div>
            {fields.map(([key, label, factor, suffix]) => (
              <div className="field" key={key}>
                <span>{label}</span>
                <input
                  type="number"
                  value={Math.round(clip.transform[key] * factor * 100) / 100}
                  onChange={(e) => update(clip.id, { [key]: Number(e.target.value) / factor })}
                />
                <small>{suffix}</small>
              </div>
            ))}
            {isVideoFile && (
              <div className="modal-actions" style={{ marginTop: 10 }}>
                <Button onClick={() => extractAudio(clip.id)}>Extract Audio</Button>
              </div>
            )}
          </section>
          {visual && (
            <>
              <AdjustmentPanel clipId={clip.id} />
              <FilterPanel clipId={clip.id} />
              <LutSection key={clip.id} clipId={clip.id} />
              {mediaKind(clip.src) === 'image' && <SmartTools clipId={clip.id} />}
              <EffectsSection clipId={clip.id} />
              <ChromaKeySection clipId={clip.id} />
              <MaskingSection clipId={clip.id} />
              <ProxyPanel />
            </>
          )}
          <KeyframeInspector clipId={clip.id} />
        </>
      )}
      {tab === 'Effect' && (
        <>
          <LutSection key={clip.id} clipId={clip.id} />
          <EffectsSection clipId={clip.id} />
        </>
      )}
      {tab === 'Text' && <TextPanel clipId={clip.id} />}
      {tab === 'Audio' && (
        <>
          <AudioPanel clipId={clip.id} />
          <AutoDuckingSection clipId={clip.id} />
          <SmartTools clipId={clip.id} />
        </>
      )}
      {tab === 'Speed' && <SpeedCurveEditor clipId={clip.id} />}
    </aside>
  );
}
