/** What of a long timeline needs to be on screen. */

interface Span { id: string; startTime: number; duration: number; trackId: string }

/**
 * Which screenful is shown, so clips are only re-picked when the view has moved half a screen
 * instead of on every scrolled pixel.
 */
export const viewPage = (scrollLeft: number, width: number) => Math.floor(scrollLeft / Math.max(1, width / 2));

/** Clips within a screen of the view. Selected ones stay, so their menus and drags are not lost. */
export function clipsInView<T extends Span>(clips: T[], page: number, width: number, zoom: number, keep: ReadonlySet<string>): T[] {
  const half = Math.max(1, width / 2);
  const from = (page * half - width) / zoom;
  const to = (page * half + 2.5 * width) / zoom;
  return clips.filter((c) => keep.has(c.id) || (c.startTime + c.duration >= from && c.startTime <= to));
}

/** Tracks with nothing on them can be folded away; with no clips at all, every track stays. */
export function tracksToShow<T extends { id: string }>(tracks: T[], clips: Array<{ trackId: string }>, hideEmpty: boolean): T[] {
  const used = new Set(clips.map((c) => c.trackId));
  return hideEmpty && used.size ? tracks.filter((t) => used.has(t.id)) : tracks;
}
