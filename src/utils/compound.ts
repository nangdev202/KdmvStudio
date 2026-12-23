/**
 * Compound clips. Members stay ordinary clips, so preview and export need no special case; each carries the
 * compounds it belongs to (innermost first), and the timeline draws the outermost one as a single block.
 */
import type { SavedSequence, TimelineClipState, TrackKind } from '../types/editor';
import { shiftClip } from './captionEdit';

export const outerCompound = (clip: TimelineClipState) => clip.compound?.at(-1);
export const membersOf = (clips: TimelineClipState[], id: string) => clips.filter((c) => outerCompound(c)?.id === id);

/** The chosen clips, plus the rest of any compound one of them is in. */
export function wholeSelection(clips: TimelineClipState[], ids: readonly string[]): Set<string> {
  const chosen = new Set(ids);
  const compounds = new Set(clips.filter((c) => chosen.has(c.id)).map((c) => outerCompound(c)?.id).filter(Boolean));
  return new Set(clips.filter((c) => chosen.has(c.id) || compounds.has(outerCompound(c)?.id)).map((c) => c.id));
}

export function collapse(clips: TimelineClipState[], ids: readonly string[], name: string, newId: () => string): TimelineClipState[] {
  const members = wholeSelection(clips, ids);
  // one clip, or one compound on its own, is not worth wrapping
  const units = new Set(clips.filter((c) => members.has(c.id)).map((c) => outerCompound(c)?.id ?? c.id));
  if (units.size < 2) return clips;
  const compound = { id: newId(), name };
  return clips.map((c) => (members.has(c.id) ? { ...c, compound: [...(c.compound ?? []), compound] } : c));
}

/** Takes off one level: compounds inside it stay compounds. */
export function expand(clips: TimelineClipState[], id: string): TimelineClipState[] {
  return clips.map((c) => {
    if (outerCompound(c)?.id !== id) return c;
    const rest = c.compound!.slice(0, -1);
    return { ...c, compound: rest.length ? rest : undefined };
  });
}

/** Moves every member by the same amount, without letting the first go before zero. */
export function moveCompound(clips: TimelineClipState[], id: string, by: number): TimelineClipState[] {
  const members = membersOf(clips, id);
  if (!members.length) return clips;
  const shift = Math.max(by, -Math.min(...members.map((c) => c.startTime)));
  return shift ? clips.map((c) => (outerCompound(c)?.id === id ? shiftClip(c, shift) : c)) : clips;
}

export function toSequence(clips: TimelineClipState[], id: string, newId: () => string): SavedSequence | null {
  const members = membersOf(clips, id);
  if (!members.length) return null;
  const from = Math.min(...members.map((c) => c.startTime));
  return { id: newId(), name: outerCompound(members[0])!.name, clips: members.map((c) => shiftClip(c, -from)) };
}

/**
 * A fresh copy of a sequence at `at`: new clip, group and compound ids, on tracks of the same kind. If that spot
 * is taken on any of its tracks, the copy goes after the last clip there instead.
 */
export function placeSequence(
  clips: TimelineClipState[],
  sequence: SavedSequence,
  at: number,
  tracks: Array<{ id: string; type: TrackKind }>,
  newId: () => string
): TimelineClipState[] {
  const ids = new Map<string, string>();
  const fresh = (old: string) => ids.get(old) ?? ids.set(old, newId()).get(old)!;
  const trackFor = (c: TimelineClipState) => (tracks.some((t) => t.id === c.trackId) ? c.trackId : tracks.find((t) => t.type === c.type)?.id ?? c.trackId);
  const length = Math.max(...sequence.clips.map((c) => c.startTime + c.duration));
  const used = new Set(sequence.clips.map(trackFor));
  const there = clips.filter((c) => used.has(c.trackId));
  const taken = there.some((c) => c.startTime < at + length - 0.001 && c.startTime + c.duration > at + 0.001);
  const start = taken ? Math.max(...there.map((c) => c.startTime + c.duration)) : Math.max(0, at);
  return sequence.clips.map((c) =>
    shiftClip(
      {
        ...c,
        id: fresh(c.id),
        trackId: trackFor(c),
        groupId: c.groupId && fresh(c.groupId),
        compound: c.compound?.map((entry) => ({ ...entry, id: fresh(entry.id) })),
        transitions: c.transitions?.map((t) => ({ ...t, clipAId: fresh(t.clipAId), clipBId: fresh(t.clipBId) })),
      },
      start
    )
  );
}
