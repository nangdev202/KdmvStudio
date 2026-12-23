import { useState } from 'react';
import { Tabs } from './ui/Tabs';
import { Button } from './ui/Button';
import { useTimelineStore } from '../store/useTimelineStore';
import { useMediaStore } from '../store/useMediaStore';
import {
  renderStickerPng,
  STICKER_PRESETS,
  stickerDataUrl,
  type StickerCategory,
  type StickerPreset,
} from '../utils/stickers';

const CATEGORIES: Array<'All' | StickerCategory> = ['All', 'Khmer', 'Social', 'Callouts', 'Badges'];

export function StickersPanel() {
  const [category, setCategory] = useState<'All' | StickerCategory>('All');
  const [busyId, setBusyId] = useState<string | null>(null);
  const shown = STICKER_PRESETS.filter((s) => category === 'All' || s.category === category);

  const addSticker = async (preset: StickerPreset) => {
    setBusyId(preset.id);
    try {
      let src = stickerDataUrl(preset.svg);
      if (window.kdmv) {
        const png = await renderStickerPng(preset.svg);
        src = await window.kdmv.saveCutout(png);
        await useMediaStore.getState().importPaths([src]);
      }
      const timeline = useTimelineStore.getState();
      const trackId = timeline.tracks.find((t) => t.type === 'overlay' && !t.locked)?.id ?? timeline.ensureTrack('overlay', 'Overlay');
      timeline.addClip({
        trackId,
        type: 'overlay',
        src,
        name: preset.name,
        startTime: timeline.playheadTime,
        duration: 4,
        inPoint: 0,
        outPoint: 4,
        transform: { x: 0, y: -220, scale: 0.45, rotation: 0, opacity: 1 },
        color: '#6B3FA0',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="effects-tab">
      <Tabs
        variant="underline"
        value={category}
        onChange={setCategory}
        items={CATEGORIES.map((c) => ({ id: c, label: c }))}
      />
      <p className="muted">Click a sticker to place it on the Overlay track at the playhead. Drag or resize it on the preview.</p>
      <div className="effect-grid">
        {shown.map((s) => (
          <Button
            key={s.id}
            className="effect-card"
            disabled={busyId === s.id}
            onClick={() => void addSticker(s)}
          >
            <img className="sticker-thumb" src={stickerDataUrl(s.svg)} alt={s.name} draggable={false} />
            <span>{s.name}</span>
          </Button>
        ))}
      </div>
    </div>
  );
}

