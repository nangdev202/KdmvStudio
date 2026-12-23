import { useEffect, useRef } from 'react';
import { useTimelineStore } from '../store/useTimelineStore';

type Before = { tracks: ReturnType<typeof useTimelineStore.getState>['tracks']; clips: ReturnType<typeof useTimelineStore.getState>['clips'] };

/** Lets a slider show changes while it moves and record them as one Undo step when it is let go. */
export function useScrub() {
  const before = useRef<Before | null>(null);
  const commit = () => {
    if (before.current) useTimelineStore.getState().commitPreview(before.current);
    before.current = null;
  };
  // a panel that closes in mid-drag still records the change
  useEffect(() => commit, []);
  const scrub = (show: () => void) => {
    const { tracks, clips } = useTimelineStore.getState();
    before.current ??= { tracks, clips };
    show();
  };
  return { scrub, commit };
}
