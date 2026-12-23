import { Button } from './ui/Button';
import { PanelSection } from './ui/PanelSection';
import { useTimelineStore } from '../store/useTimelineStore';
import type { FilterPreset } from '../types/editor';

const presets: FilterPreset[] = [
  'none',
  'Cinematic',
  'Khmer Cinema',
  'Warm Film',
  'Teal & Orange',
  'Cyber Neon',
  'B&W',
  'Vintage',
  'Noir',
  'Cool',
  'Sunset',
];

export function FilterPanel({ clipId }: { clipId?: string }) {
  const clip = useTimelineStore((s) => s.clips.find((c) => c.id === clipId));
  const update = useTimelineStore((s) => s.updateProperties);
  const active = clip?.adjustments?.filter ?? 'none';

  return (
    <PanelSection title="Filters & LUT Looks">
      <div className="filter-grid">
        {presets.map((p) => (
          <Button
            key={p}
            variant={active === p ? 'primary' : 'secondary'}
            onClick={() =>
              clipId &&
              update(clipId, {
                adjustments: {
                  temperature: 0,
                  tint: 0,
                  saturation: 0,
                  exposure: 0,
                  contrast: 0,
                  highlights: 0,
                  shadows: 0,
                  vignette: 0,
                  sharpen: 0,
                  ...clip?.adjustments,
                  filter: p,
                },
              })
            }
          >
            <span className={`filter-thumb filter-${p.replaceAll(' ', '-').replace('&', 'and')}`} />
            {p === 'none' ? 'Original' : p}
          </Button>
        ))}
      </div>
    </PanelSection>
  );
}
