import { useRef, useState } from 'react';
import { Tabs } from '../ui/Tabs';
import { PanelSection } from '../ui/PanelSection';
import { SliderInput } from '../ui/SliderInput';
import { Button } from '../ui/Button';
import { useTimelineStore } from '../../store/useTimelineStore';
import { sampleSpeedCurve } from '../../utils/sampleSpeedCurve';

const presets = ['Montage', 'Hero', 'Bullet', 'Jump Cut', 'Reset'] as const;

export function SpeedCurveEditor({ clipId }: { clipId: string }) {
  const c = useTimelineStore((s) => s.clips.find((x) => x.id === clipId));
  const currentTime = useTimelineStore((s) => s.currentTime);
  const setCurrentTime = useTimelineStore((s) => s.setCurrentTime);
  const mode = c?.speedConfig?.mode ?? 'custom';
  const update = useTimelineStore((s) => s.updateSpeedCurvePoints);
  const setMode = useTimelineStore((s) => s.setSpeedMode);
  const setSpeed = useTimelineStore((s) => s.setLinearSpeed);
  const preset = useTimelineStore((s) => s.applySpeedPreset);
  const reverse = useTimelineStore((s) => s.toggleReverse);
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  if (!c || !['video', 'overlay', 'audio'].includes(c.type)) {
    return <div className="speed-empty">Select a video, overlay, or audio clip to edit speed.</div>;
  }

  const points = c.speedConfig?.points ?? [{ x: 0, y: 1 }, { x: 1, y: 1 }];
  const inside = currentTime >= c.startTime && currentTime <= c.startTime + c.duration;
  const t = inside ? Math.max(0, Math.min(1, (currentTime - c.startTime) / c.duration)) : 0;
  const speed = sampleSpeedCurve(points, t);

  const scrub = (e: React.PointerEvent<SVGSVGElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const r = e.currentTarget.getBoundingClientRect();
      setCurrentTime(c.startTime + Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) * c.duration);
    };
    const up = () => {
      e.currentTarget.releasePointerCapture(e.pointerId);
      e.currentTarget.removeEventListener('pointermove', move);
      e.currentTarget.removeEventListener('pointerup', up);
    };
    e.currentTarget.addEventListener('pointermove', move);
    e.currentTarget.addEventListener('pointerup', up);
  };

  const dragPoint = (e: React.PointerEvent<SVGCircleElement>, index: number) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const svg = svgRef.current;
    if (!svg) return;
    const isEdge = index === 0 || index === points.length - 1;
    const minX = index === 0 ? 0 : (points[index - 1]?.x ?? 0) + 0.03;
    const maxX = index === points.length - 1 ? 1 : (points[index + 1]?.x ?? 1) - 0.03;
    const move = (ev: PointerEvent) => {
      const r = svg.getBoundingClientRect();
      const nx = isEdge ? points[index].x : Math.max(minX, Math.min(maxX, (ev.clientX - r.left) / r.width));
      const ny = Math.max(0.1, Math.min(10, 10 - ((ev.clientY - r.top) / r.height) * 10));
      const next = points.map((pt, i) => (i === index ? { x: Number(nx.toFixed(3)), y: Number(ny.toFixed(2)) } : pt));
      update(clipId, next);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const removePoint = (e: React.MouseEvent, index: number) => {
    e.preventDefault();
    e.stopPropagation();
    if (index === 0 || index === points.length - 1 || points.length <= 2) return;
    update(clipId, points.filter((_, i) => i !== index));
  };

  return (
    <PanelSection title="Speed">
      <Tabs
        value={mode}
        onChange={(m) => setMode(clipId, m)}
        items={[{ id: 'custom', label: 'Custom' }, { id: 'curve', label: 'Curve' }]}
        variant="underline"
      />
      {mode === 'custom' ? (
        <SliderInput label="Speed" value={c.speed ?? 1} min={0.1} max={10} step={0.1} suffix="x" onChange={(v) => setSpeed(clipId, v)} />
      ) : (
        <>
          <div className="speed-curve-editor">
            <svg
              ref={svgRef}
              viewBox="0 0 300 150"
              onPointerDown={scrub}
              onDoubleClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                const nx = Math.max(0.03, Math.min(0.97, (e.clientX - r.left) / r.width));
                const ny = Math.max(0.1, Math.min(10, 10 - ((e.clientY - r.top) / r.height) * 10));
                const next = [...points, { x: Number(nx.toFixed(3)), y: Number(ny.toFixed(2)) }].sort((a, b) => a.x - b.x);
                update(clipId, next);
              }}
            >
              {[25, 50, 75].map((x) => (
                <line key={x} x1={x * 3} x2={x * 3} y1="0" y2="150" />
              ))}
              <line x1="0" x2="300" y1="135" y2="135" strokeDasharray="4 4" />
              <polyline points={points.map((p) => `${p.x * 300},${150 - (p.y / 10) * 150}`).join(' ')} />
              {points.map((p, i) => (
                <circle
                  key={i}
                  cx={p.x * 300}
                  cy={150 - (p.y / 10) * 150}
                  r="6"
                  onPointerDown={(e) => dragPoint(e, i)}
                  onContextMenu={(e) => removePoint(e, i)}
                  onMouseEnter={() => setHover(i)}
                  onMouseLeave={() => setHover(null)}
                />
              ))}
              {hover !== null && points[hover] && (
                <text x={Math.min(210, points[hover].x * 300 + 8)} y={Math.max(14, 150 - (points[hover].y / 10) * 150 - 8)}>
                  {Math.round(points[hover].x * 100)}% · {points[hover].y.toFixed(1)}x
                </text>
              )}
              <line className={inside ? 'speed-playhead' : 'speed-playhead speed-playhead-muted'} x1={t * 300} x2={t * 300} y1="0" y2="150" />
              <polygon
                className={inside ? 'speed-playhead-handle' : 'speed-playhead-handle speed-playhead-muted'}
                points={`${t * 300 - 5},0 ${t * 300 + 5},0 ${t * 300},7`}
              />
            </svg>
            <div className="speed-readout">
              {speed.toFixed(1)}x · {new Date(currentTime * 1000).toISOString().slice(14, 19)}
              {c.reversed ? ' · REVERSED' : ''}
            </div>
          </div>
          <small className="muted">Drag points to shape speed. Double-click to add, right-click to remove.</small>
          <div className="speed-presets">
            {presets.map((p) => (
              <Button key={p} onClick={() => preset(clipId, p)} variant={c.speedConfig?.preset === p ? 'primary' : 'secondary'}>
                {p}
              </Button>
            ))}
          </div>
        </>
      )}
      <Button variant={c.reversed ? 'primary' : 'secondary'} onClick={() => reverse(clipId)}>
        {c.reversed ? 'Reversed' : 'Reverse'}
      </Button>
    </PanelSection>
  );
}
