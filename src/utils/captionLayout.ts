/** Where captions sit and what colour their box is. Shared by the inspector, the preview and the export. */
import type { TextStyle, TimelineClipState } from '../types/editor';
import { isCaption } from './captionEdit';

export const DEFAULT_BOX_COLOR = '#222228';
export const DEFAULT_OUTLINE_COLOR = '#0F0F12';
export const DEFAULT_HIGHLIGHT_COLOR = '#00C4CC';
export const DEFAULT_BOX_PADDING = 10;
/** A drag this close to the middle line (in 1080-frame units) snaps onto it. */
export const SNAP_DISTANCE = 18;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** The box colour and how solid it is. Presets store it as #RRGGBB or #RRGGBBAA. */
export function boxColor(style: Partial<TextStyle> | undefined): { hex: string; opacity: number } {
  const found = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(style?.backgroundColor ?? '');
  const hex = found ? `#${found[1]}` : DEFAULT_BOX_COLOR;
  const alpha = found?.[2] ? parseInt(found[2], 16) / 255 : 1;
  return { hex, opacity: clamp01(style?.backgroundOpacity ?? alpha) };
}

/** Frame size in the units `transform.x` / `y` use: the short side is 1080. */
export function frameSize(ratio: string): { width: number; height: number } {
  const [w, h] = ratio.split(':').map(Number);
  if (!(w > 0) || !(h > 0)) return { width: 1920, height: 1080 };
  return w >= h ? { width: Math.round((1080 * w) / h), height: 1080 } : { width: 1080, height: Math.round((1080 * h) / w) };
}

/** Nine ready places, top-left to bottom-right. The bottom row is where new captions normally sit. */
export function positionSpots(ratio: string): Array<{ label: string; x: number; y: number }> {
  const { width, height } = frameSize(ratio);
  const rows = [['Top', -0.375], ['Middle', 0], ['Bottom', 0.4]] as const;
  const columns = [['left', -0.25], ['centre', 0], ['right', 0.25]] as const;
  return rows.flatMap(([row, fy]) =>
    columns.map(([column, fx]) => ({ label: `${row} ${column}`, x: Math.round(width * fx), y: Math.round(height * fy) }))
  );
}

/** The clips a change reaches: just this one, or every caption on an unlocked track. */
export function scopeIds(clips: TimelineClipState[], id: string, all: boolean, locked: ReadonlySet<string> = new Set()): Set<string> {
  const clip = clips.find((c) => c.id === id);
  if (!all || !clip || !isCaption(clip)) return new Set([id]);
  return new Set(clips.filter((c) => c.id === id || (isCaption(c) && !locked.has(c.trackId))).map((c) => c.id));
}

/** Puts the chosen clips at one place. Clips already there are returned unchanged. */
export function placeClips(clips: TimelineClipState[], ids: ReadonlySet<string>, to: { x?: number; y?: number }): TimelineClipState[] {
  return clips.map((c) => {
    if (!ids.has(c.id)) return c;
    const x = to.x ?? c.transform.x;
    const y = to.y ?? c.transform.y;
    return x === c.transform.x && y === c.transform.y ? c : { ...c, transform: { ...c.transform, x, y } };
  });
}

/** Changes only the given style fields, so each caption keeps the rest of its own look. */
export function styleClips(clips: TimelineClipState[], ids: ReadonlySet<string>, patch: Partial<TextStyle>): TimelineClipState[] {
  return clips.map((c) => (ids.has(c.id) ? { ...c, textStyle: { ...c.textStyle, ...patch } as TextStyle } : c));
}
