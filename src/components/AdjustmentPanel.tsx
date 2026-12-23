import { useScrub } from '../hooks/useScrub';
import { PanelSection } from './ui/PanelSection';
import { SliderInput } from './ui/SliderInput';
import { Button } from './ui/Button';
import { useTimelineStore } from '../store/useTimelineStore';
import type { Adjustments } from '../types/editor';

const fields = [
  ['exposure', 'Exposure', -100, 100],
  ['contrast', 'Contrast', -100, 100],
  ['saturation', 'Saturation', -100, 100],
  ['temperature', 'Temperature', -100, 100],
  ['tint', 'Tint', -100, 100],
  ['highlights', 'Highlights', -100, 100],
  ['shadows', 'Shadows', -100, 100],
  ['vignette', 'Vignette', 0, 100],
  ['sharpen', 'Sharpen', 0, 100],
] as const;

const DEFAULT_ADJ: Adjustments = {
  temperature: 0,
  tint: 0,
  saturation: 0,
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  vignette: 0,
  sharpen: 0,
  filter: 'none',
};

export function AdjustmentPanel({ clipId }: { clipId: string }) {
  const c = useTimelineStore((s) => s.clips.find((x) => x.id === clipId))!;
  const preview = useTimelineStore((s) => s.previewProperties);
  const update = useTimelineStore((s) => s.updateProperties);
  const applyAll = useTimelineStore((s) => s.applyAdjustmentsToAll);
  const { scrub, commit } = useScrub();
  const a: Adjustments = { ...DEFAULT_ADJ, ...c.adjustments };

  const autoEnhance = () =>
    update(clipId, {
      adjustments: { ...a, exposure: 6, contrast: 14, saturation: 12, shadows: 8, sharpen: 18 },
    });

  return (
    <PanelSection title="Color & Adjustments">
      <div className="modal-actions">
        <Button onClick={autoEnhance}>Auto Enhance</Button>
        <Button variant={c.mirror ? 'primary' : 'secondary'} onClick={() => update(clipId, { mirror: !c.mirror })}>
          {c.mirror ? 'Mirrored' : 'Mirror'}
        </Button>
        <Button onClick={() => update(clipId, { adjustments: { ...DEFAULT_ADJ }, blur: 0 })}>Reset</Button>
      </div>
      {fields.map(([key, label, min, max]) => (
        <SliderInput
          key={key}
          label={label}
          value={a[key]}
          min={min}
          max={max}
          suffix=""
          onCommit={commit}
          onChange={(v) => scrub(() => preview(clipId, { adjustments: { ...a, [key]: v } }))}
        />
      ))}
      <SliderInput
        label="Blur"
        value={c.blur ?? 0}
        min={0}
        max={100}
        suffix=""
        onCommit={commit}
        onChange={(v) => scrub(() => preview(clipId, { blur: v }))}
      />
      <Button onClick={() => applyAll(clipId)}>Apply Color to All Clips</Button>
    </PanelSection>
  );
}
