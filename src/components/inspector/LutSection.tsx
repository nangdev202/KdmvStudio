import { useState } from 'react';
import { PanelSection } from '../ui/PanelSection';
import { SliderInput } from '../ui/SliderInput';
import { Button } from '../ui/Button';
import { useScrub } from '../../hooks/useScrub';
import { useTimelineStore } from '../../store/useTimelineStore';
import { parseCube } from '../../utils/cubeLut';
import { forgetLut } from '../../utils/lutCache';

/** The LUT of a clip, or of an adjustment layer (which grades everything under it). */
export function LutSection({ clipId }: { clipId: string }) {
  const clip = useTimelineStore((s) => s.clips.find((c) => c.id === clipId))!;
  const update = useTimelineStore((s) => s.updateProperties);
  const preview = useTimelineStore((s) => s.previewProperties);
  const { scrub, commit } = useScrub();
  const [error, setError] = useState('');
  const lut = clip.lut;

  const pick = async () => {
    setError('');
    if (!window.kdmv) return setError('LUTs work only in the desktop app.');
    const picked = await window.kdmv.pickLut();
    if (!picked) return;
    try {
      if (!picked.ok) throw new Error(picked.error);
      parseCube(picked.text);
      forgetLut(picked.path);
      update(clipId, { lut: { path: picked.path, name: picked.name, intensity: lut?.intensity ?? 1 } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const asLayer = () => {
    const timeline = useTimelineStore.getState();
    timeline.addClip({
      trackId: timeline.ensureTrack('effect', 'Effect'),
      type: 'effect',
      src: '',
      name: `LUT: ${lut!.name}`,
      startTime: clip.startTime,
      duration: clip.duration,
      inPoint: 0,
      outPoint: clip.duration,
      transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
      color: '#6B4FA0',
      effects: [],
      lut,
    });
    timeline.updateProperties(clipId, { lut: undefined });
  };

  return (
    <PanelSection title="3D LUT">
      {lut && (
        <>
          <p className="muted" title={lut.path}>{lut.name}</p>
          <SliderInput
            label="Intensity"
            value={Math.round(lut.intensity * 100)}
            suffix="%"
            onCommit={commit}
            onChange={(v) => scrub(() => preview(clipId, { lut: { ...lut, intensity: v / 100 } }))}
          />
        </>
      )}
      <div className="modal-actions">
        <Button onClick={() => void pick()}>{lut ? 'Replace .cube' : 'Load .cube LUT'}</Button>
        {lut && <Button onClick={() => update(clipId, { lut: undefined })}>Remove</Button>}
        {lut && clip.type !== 'effect' && <Button onClick={asLayer}>Move to adjustment layer</Button>}
      </div>
      {error && <p className="proxy-error">{error}</p>}
    </PanelSection>
  );
}
