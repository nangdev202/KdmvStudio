/** Shows the sibling video or picture with its chroma key, LUTs and mask, frame by frame. */
import { useEffect, useRef, useState } from 'react';
import type { ClipLut } from '../../types/editor';
import { loadLut } from '../../utils/lutCache';
import { mixLut } from '../../utils/cubeLut';
import { WebGLPreviewCompositor, type Cutout } from '../../utils/webglCompositor';

export function LutOverlay({ luts, background, active, cutout = {} }: { luts: ClipLut[]; background: string; active: boolean; cutout?: Cutout }) {
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const key = JSON.stringify(luts.map((l) => [l.path, l.intensity]));
  const cut = JSON.stringify(cutout);
  // what is cut away must show what is underneath, not the backdrop
  const seeThrough = Boolean(cutout.key?.enabled || cutout.mask);

  useEffect(() => {
    const box = host.current;
    const media = box?.parentElement?.querySelector<HTMLVideoElement | HTMLImageElement>(':scope > video, :scope > img');
    // hidden clips stay mounted; they need no GPU context until they show
    if (!box || !media || !active) return;
    const canvas = document.createElement('canvas');
    canvas.className = 'layer-media lut-canvas';
    let compositor: WebGLPreviewCompositor | null = null;
    let frame = 0;
    let stopped = false;
    let drawn = -1;

    const tick = () => {
      const time = media instanceof HTMLVideoElement ? media.currentTime : 0;
      if (compositor && (time !== drawn || (media instanceof HTMLVideoElement && !media.paused))) {
        try {
          if (compositor.render(media)) {
            drawn = time;
            // the original stays until there is something to put in its place
            if (!canvas.isConnected) {
              box.appendChild(canvas);
              media.style.opacity = '0';
            }
          }
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
          return;
        }
      }
      frame = requestAnimationFrame(tick);
    };
    const redraw = () => (drawn = -1);
    media.addEventListener('seeked', redraw);
    media.addEventListener('loadeddata', redraw);

    Promise.all((JSON.parse(key) as Array<[string, number]>).map(async ([path, intensity]) => mixLut(await loadLut(path), intensity)))
      .then((ready) => {
        if (stopped) return;
        compositor = new WebGLPreviewCompositor(canvas, { onContextChange: redraw });
        compositor.setLuts(ready);
        compositor.setCutout(JSON.parse(cut) as Cutout);
        setError('');
        tick();
      })
      .catch((e) => !stopped && setError(e instanceof Error ? e.message : String(e)));

    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      media.removeEventListener('seeked', redraw);
      media.removeEventListener('loadeddata', redraw);
      media.style.opacity = '';
      canvas.remove();
      compositor?.dispose();
    };
  }, [key, cut, active]);

  useEffect(() => {
    const canvas = host.current?.querySelector('canvas');
    if (canvas) canvas.style.background = seeThrough ? 'transparent' : background;
  });

  return (
    <div ref={host} className="lut-overlay" style={{ background: 'transparent' }}>
      {error && active && <span className="lut-error">Not shown: {error}</span>}
    </div>
  );
}
