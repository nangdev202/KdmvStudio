import { useState } from 'react';
import { ColorPopover } from './ui/ColorPopover';
import { PanelSection } from './ui/PanelSection';
import { SliderInput } from './ui/SliderInput';
import { Button } from './ui/Button';
import { useTimelineStore } from '../store/useTimelineStore';
import { CAPTION_FONTS, CAPTION_STYLE_PRESETS } from '../types/captionPresets';
import { applyCaptionPresetToClip, getFontCssStack } from '../utils/captionPresetResolver';
import type { TextAnimationPreset } from '../types/editor';

const IN_OUT_ANIMS: TextAnimationPreset[] = ['none', 'Fade', 'Pop', 'Slide Up', 'Slide Down', 'Zoom In', 'Bounce', 'Typewriter'];
const LOOP_ANIMS: TextAnimationPreset[] = ['none', 'Pulse', 'Float', 'Glow', 'Jitter'];

export function TextPanel({ clipId }: { clipId: string }) {
  const clip = useTimelineStore((s) => s.clips.find((c) => c.id === clipId))!;
  const update = useTimelineStore((s) => s.updateProperties);
  const [script, setScript] = useState<'all' | 'khmer' | 'latin'>('all');
  const style = {
    fontFamily: 'Inter',
    fontSize: 42,
    color: '#F4F4F6',
    stroke: 0,
    dropShadow: false,
    backgroundPill: false,
    karaokeHighlight: false,
    animationIn: 'none' as TextAnimationPreset,
    animationOut: 'none' as TextAnimationPreset,
    animationLoop: 'none' as TextAnimationPreset,
    animationDuration: 0.35,
    ...clip.textStyle,
  };
  const set = (p: Record<string, unknown>) => update(clipId, { textStyle: { ...style, ...p } as any });
  const edit = useTimelineStore((s) => s.editClips);
  const end = clip.startTime + clip.duration;
  const retime = (start: number, stop: number) => {
    if (!Number.isFinite(start) || !Number.isFinite(stop)) return;
    const startTime = Math.max(0, start);
    const duration = Math.max(0.1, stop - startTime);
    if (Math.abs(startTime - clip.startTime) < 0.005 && Math.abs(duration - clip.duration) < 0.005) return;
    edit((list) => list.map((c) => (c.id === clipId ? { ...c, startTime, duration, outPoint: c.inPoint + duration, captionWords: undefined } : c)));
  };

  return (
    <>
      <PanelSection title="Words">
        <textarea
          className="text-words"
          key={`main-${clip.id}-${clip.name}`}
          rows={3}
          defaultValue={clip.name}
          onBlur={(e) => e.target.value.trim() && update(clipId, { name: e.target.value.trim(), captionWords: undefined })}
        />
        <textarea
          className="text-words"
          key={`sec-${clip.id}-${clip.secondaryText ?? ''}`}
          rows={2}
          placeholder="Second language line (optional)"
          defaultValue={clip.secondaryText ?? ''}
          onBlur={(e) => {
            const next = e.target.value.trim() || undefined;
            if (next !== clip.secondaryText) update(clipId, { secondaryText: next });
          }}
        />
        <SliderInput label="Size" value={style.fontSize} min={20} max={240} suffix="px" onChange={(v) => set({ fontSize: v })} />
      </PanelSection>

      <PanelSection title="Timing">
        {([['Start', clip.startTime], ['End', end]] as const).map(([label, value]) => (
          <div className="field" key={`${label}-${clip.id}-${value}`}>
            <span>{label}</span>
            <input
              type="number"
              step={0.1}
              min={0}
              defaultValue={Number(value.toFixed(2))}
              onBlur={(e) => e.target.value !== '' && (label === 'Start' ? retime(Number(e.target.value), end) : retime(clip.startTime, Number(e.target.value)))}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            />
            <small>s</small>
          </div>
        ))}
      </PanelSection>

      <PanelSection title="Animation (In / Out / Loop)">
        <label className="modal-field">
          In
          <select className="design-select" value={style.animationIn} onChange={(e) => set({ animationIn: e.target.value })}>
            {IN_OUT_ANIMS.map((a) => (
              <option key={a} value={a}>
                {a === 'none' ? 'None' : a}
              </option>
            ))}
          </select>
        </label>
        <label className="modal-field">
          Out
          <select className="design-select" value={style.animationOut} onChange={(e) => set({ animationOut: e.target.value })}>
            {IN_OUT_ANIMS.map((a) => (
              <option key={a} value={a}>
                {a === 'none' ? 'None' : a}
              </option>
            ))}
          </select>
        </label>
        <label className="modal-field">
          Loop
          <select className="design-select" value={style.animationLoop} onChange={(e) => set({ animationLoop: e.target.value })}>
            {LOOP_ANIMS.map((a) => (
              <option key={a} value={a}>
                {a === 'none' ? 'None' : a}
              </option>
            ))}
          </select>
        </label>
        <SliderInput
          label="Duration"
          value={style.animationDuration}
          min={0.1}
          max={1.5}
          step={0.05}
          suffix="s"
          onChange={(v) => set({ animationDuration: v })}
        />
      </PanelSection>

      <PanelSection title="Fonts">
        <div className="preset-row">
          {(['all', 'khmer', 'latin'] as const).map((s) => (
            <Button key={s} variant={script === s ? 'primary' : 'secondary'} onClick={() => setScript(s)}>
              {s}
            </Button>
          ))}
        </div>
        <div className="caption-font-grid">
          {CAPTION_FONTS.filter((f) => script === 'all' || f.script === script || f.script === 'both').map((f) => (
            <Button key={f.family} variant={style.fontFamily === f.family ? 'primary' : 'secondary'} onClick={() => set({ fontFamily: f.family })}>
              <span style={{ fontFamily: f.fallbackCss }}>សួស្តី / Hello</span>
              {f.label}
            </Button>
          ))}
        </div>
      </PanelSection>

      <PanelSection title="Style presets">
        <div className="caption-preset-grid">
          {CAPTION_STYLE_PRESETS.map((p) => (
            <Button key={p.id} className="caption-preset-card" onClick={() => update(clipId, applyCaptionPresetToClip(clip, p.id))}>
              <span style={{ fontFamily: getFontCssStack(p.style.fontFamily), color: p.badgeHex }}>Aa សួស្តី</span>
              {p.name}
            </Button>
          ))}
        </div>
      </PanelSection>

      <PanelSection title="Typography">
        <ColorPopover value={style.color} onChange={(color) => set({ color })} />
        <SliderInput label="Stroke" value={style.stroke} max={12} suffix="px" onChange={(v) => set({ stroke: v })} />
        <div className="modal-actions">
          <Button variant={style.dropShadow ? 'primary' : 'secondary'} onClick={() => set({ dropShadow: !style.dropShadow })}>
            Drop Shadow
          </Button>
          <Button variant={style.backgroundPill ? 'primary' : 'secondary'} onClick={() => set({ backgroundPill: !style.backgroundPill })}>
            Background Pill
          </Button>
          <Button variant={style.karaokeHighlight ? 'primary' : 'secondary'} onClick={() => set({ karaokeHighlight: !style.karaokeHighlight })}>
            Karaoke
          </Button>
        </div>
      </PanelSection>
    </>
  );
}
