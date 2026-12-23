import { useEffect, useMemo, useState, type RefObject } from 'react';
import { useTimelineStore } from '../../store/useTimelineStore';

/** The whole video in one thin strip: where the subtitles are, what is on screen, and a click to jump there. */
export function TimelineOverview({ scroller, total }: { scroller: RefObject<HTMLDivElement | null>; total: number }) {
  const clips = useTimelineStore((s) => s.clips);
  const zoom = useTimelineStore((s) => s.zoom);
  const playhead = useTimelineStore((s) => s.playheadTime);
  const [view, setView] = useState({ left: 0, width: 0 });

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const read = () => setView({ left: el.scrollLeft, width: el.clientWidth });
    read();
    el.addEventListener('scroll', read);
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => {
      el.removeEventListener('scroll', read);
      watch.disconnect();
    };
  }, [scroller, zoom]);

  const percent = (seconds: number) => `${Math.min(100, (100 * seconds) / total)}%`;
  const marks = useMemo(() => clips.filter((c) => c.type === 'text').map((c) => (
    <i key={c.id} style={{ left: `${(100 * c.startTime) / total}%`, width: `${(100 * c.duration) / total}%` }} />
  )), [clips, total]);

  const jump = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = scroller.current;
    if (!el) return;
    const box = e.currentTarget.getBoundingClientRect();
    const at = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * total;
    el.scrollLeft = at * zoom - el.clientWidth / 2;
    useTimelineStore.getState().setCurrentTime(at);
  };

  return (
    <div
      className="timeline-overview"
      title="Click or drag to move through the video"
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); jump(e); }}
      onPointerMove={(e) => { if (e.buttons === 1) jump(e); }}
    >
      {marks}
      <span className="overview-view" style={{ left: percent(view.left / zoom), width: percent(view.width / zoom) }} />
      <span className="overview-playhead" style={{ left: percent(playhead) }} />
    </div>
  );
}
