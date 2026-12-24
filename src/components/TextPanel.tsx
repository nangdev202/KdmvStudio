import { useRef, useState } from 'react';
import { ColorPopover } from './ui/ColorPopover';
import { PanelSection } from './ui/PanelSection';
import { SliderInput } from './ui/SliderInput';
import { Button } from './ui/Button';
import { useTimelineStore } from '../store/useTimelineStore';
import { CAPTION_FONTS, CAPTION_STYLE_PRESETS } from '../types/captionPresets';
import { applyCaptionPresetToClip, getFontCssStack } from '../utils/captionPresetResolver';
import type { TextAnimationPreset, TextStyle } from '../types/editor';
import { useEditorStore } from '../store/editorStore';
import { useCaptionScope } from '../store/useCaptionScope';
import { isCaption } from '../utils/captionEdit';
import { boxColor, DEFAULT_BOX_PADDING, DEFAULT_HIGHLIGHT_COLOR, DEFAULT_OUTLINE_COLOR, frameSize, placeClips, positionSpots, scopeIds, styleClips } from '../utils/captionLayout';

const IN_OUT_ANIMS: TextAnimationPreset[] = ['none', 'Fade', 'Pop', 'Slide Up', 'Slide Down', 'Zoom In', 'Bounce', 'Typewriter'];
const LOOP_ANIMS: TextAnimationPreset[] = ['none', 'Pulse', 'Float', 'Glow', 'Jitter'];

type TimelineClips = ReturnType<typeof useTimelineStore.getState>['clips'];

export function TextPanel({ clipId }: { clipId: string }) {
  const clip = useTimelineStore((s) => s.clips.find((c) => c.id === clipId))!;
  const update = useTimelineStore((s) => s.updateProperties);
  const [script, setScript] = useState<'all' | 'khmer' | 'latin'>('all');
  const style = {
    fontFamily: 'Inter',
    fontSize: 42,
    color: '#F4F4F6',
    stroke: 0,
    bold: false,
    italic: false,
    dropShadow: false,
    backgroundPill: false,
    karaokeHighlight: false,
    animationIn: 'none' as TextAnimationPreset,
    animationOut: 'none' as TextAnimationPreset,
    animationLoop: 'none' as TextAnimationPreset,
    animationDuration: 0.35,
    ...clip.textStyle,
  };
  const edit = useTimelineStore((s) => s.editClips);
  const commitPreview = useTimelineStore((s) => s.commitPreview);
  const ratio = useEditorStore((s) => s.state.aspectRatio);
  const { all, setAll } = useCaptionScope();
  const caption = isCaption(clip);
  const scoped = () => {
    const { clips, tracks } = useTimelineStore.getState();
    return scopeIds(clips, clipId, all, new Set(tracks.filter((t) => t.locked).map((t) => t.id)));
  };

  // while a slider is held the change is only previewed, so one drag is one undo step
  const before = useRef<ReturnType<typeof useTimelineStore.getState> | null>(null);
  const live = (change: (clips: TimelineClips) => TimelineClips) => {
    before.current ??= useTimelineStore.getState();
    useTimelineStore.setState({ clips: change(useTimelineStore.getState().clips) });
  };
  const commit = () => {
    if (before.current) commitPreview(before.current);
    before.current = null;
  };

  const set = (p: Partial<TextStyle>) => edit((list) => styleClips(list, scoped(), p));
  const slide = (p: Partial<TextStyle>) => live((list) => styleClips(list, scoped(), p));
  const place = (to: { x?: number; y?: number }) => edit((list) => placeClips(list, scoped(), to));
  const frame = frameSize(ratio);
  const box = boxColor(clip.textStyle);
  const colorRow = (label: string, value: string, onChange: (hex: string) => void) => (
    <div className="cap-color">
      <span>{label}</span>
      <ColorPopover align="end" value={value} onChange={onChange} />
    </div>
  );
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
        <SliderInput label="Size" value={style.fontSize} min={20} max={240} suffix="px" onChange={(v) => slide({ fontSize: v })} onCommit={commit} />
      </PanelSection>

      {caption && (
        <label className="cap-scope">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
          <span>Apply position and style to all captions</span>
        </label>
      )}

      <PanelSection title="Position">
        <p className="muted">Drag the text on the video, or pick a spot.</p>
        <div className="cap-spots">
          {positionSpots(ratio).map((spot) => (
            <button
              type="button"
              key={spot.label}
              title={spot.label}
              aria-label={spot.label}
              className={clip.transform.x === spot.x && clip.transform.y === spot.y ? 'active' : ''}
              style={{ placeItems: `${spot.y < 0 ? 'start' : spot.y > 0 ? 'end' : 'center'} ${spot.x < 0 ? 'start' : spot.x > 0 ? 'end' : 'center'}` }}
              onClick={() => place({ x: spot.x, y: spot.y })}
            >
              <i />
            </button>
          ))}
        </div>
        <SliderInput label="Left / right" value={Math.round(clip.transform.x)} min={-frame.width / 2} max={frame.width / 2} onChange={(x) => live((list) => placeClips(list, scoped(), { x }))} onCommit={commit} />
        <SliderInput label="Up / down" value={Math.round(clip.transform.y)} min={-frame.height / 2} max={frame.height / 2} onChange={(y) => live((list) => placeClips(list, scoped(), { y }))} onCommit={commit} />
      </PanelSection>

      <PanelSection title="Colours">
        {colorRow('Text', style.color, (color) => set({ color }))}
        <label className="cap-check">
          <input type="checkbox" checked={style.backgroundPill} onChange={(e) => set({ backgroundPill: e.target.checked })} />
          <span>Background box</span>
        </label>
        {style.backgroundPill ? (
          <>
            {colorRow('Box colour', box.hex, (backgroundColor) => set({ backgroundColor, backgroundOpacity: box.opacity }))}
            <SliderInput label="Box opacity" value={Math.round(box.opacity * 100)} min={10} max={100} suffix="%" onChange={(v) => slide({ backgroundOpacity: v / 100 })} onCommit={commit} />
            <SliderInput label="Box padding" value={style.boxPadding ?? DEFAULT_BOX_PADDING} min={2} max={32} suffix="px" onChange={(v) => slide({ boxPadding: v })} onCommit={commit} />
          </>
        ) : (
          <>
            {colorRow('Outline colour', style.strokeColor ?? DEFAULT_OUTLINE_COLOR, (strokeColor) => set({ strokeColor }))}
            <SliderInput label="Outline" value={style.stroke} max={12} suffix="px" onChange={(v) => slide({ stroke: v })} onCommit={commit} />
          </>
        )}
        <label className="cap-check">
          <input type="checkbox" checked={style.karaokeHighlight} onChange={(e) => set({ karaokeHighlight: e.target.checked })} />
          <span>Highlight each word as it is spoken</span>
        </label>
        {style.karaokeHighlight && colorRow('Highlight colour', style.highlightColor ?? DEFAULT_HIGHLIGHT_COLOR, (highlightColor) => set({ highlightColor }))}
        {clip.secondaryText && colorRow('Second language', style.secondaryColor ?? DEFAULT_HIGHLIGHT_COLOR, (secondaryColor) => set({ secondaryColor }))}
        <div className="modal-actions">
          <Button variant={style.bold ? 'primary' : 'secondary'} onClick={() => set({ bold: !style.bold })}>
            Bold
          </Button>
          <Button variant={style.italic ? 'primary' : 'secondary'} onClick={() => set({ italic: !style.italic })}>
            Italic
          </Button>
          <Button variant={style.dropShadow ? 'primary' : 'secondary'} onClick={() => set({ dropShadow: !style.dropShadow })}>
            Drop Shadow
          </Button>
        </div>
      </PanelSection>

      <PanelSection title="Style presets">
        <div className="caption-preset-grid">
          {CAPTION_STYLE_PRESETS.map((p) => (
            <Button
              key={p.id}
              className="caption-preset-card"
              onClick={() => {
                const ids = scoped();
                edit((list) => list.map((c) => (ids.has(c.id) ? applyCaptionPresetToClip(c, p.id) : c)));
              }}
            >
              <span style={{ fontFamily: getFontCssStack(p.style.fontFamily), color: p.style.color, background: p.style.backgroundColor, padding: p.style.backgroundColor ? '0 6px' : 0, borderRadius: 4 }}>Aa សួស្តី</span>
              {p.name}
            </Button>
          ))}
        </div>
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
          <select className="design-select" value={style.animationIn} onChange={(e) => set({ animationIn: e.target.value as TextAnimationPreset })}>
            {IN_OUT_ANIMS.map((a) => (
              <option key={a} value={a}>
                {a === 'none' ? 'None' : a}
              </option>
            ))}
          </select>
        </label>
        <label className="modal-field">
          Out
          <select className="design-select" value={style.animationOut} onChange={(e) => set({ animationOut: e.target.value as TextAnimationPreset })}>
            {IN_OUT_ANIMS.map((a) => (
              <option key={a} value={a}>
                {a === 'none' ? 'None' : a}
              </option>
            ))}
          </select>
        </label>
        <label className="modal-field">
          Loop
          <select className="design-select" value={style.animationLoop} onChange={(e) => set({ animationLoop: e.target.value as TextAnimationPreset })}>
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
    </>
  );
}
