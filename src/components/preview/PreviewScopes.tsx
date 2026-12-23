/** Waveform / parade over the preview. It samples a small copy of the picture a few times a second. */
import { useEffect, useRef, useState } from 'react';
import { renderScope, type ScopeMode } from '../../utils/scopes';

const WIDTH = 240;
const OUT = { width: 240, height: 100 };
const EVERY_MS = 125;

/** Redraws what the preview shows into a small canvas: each layer with its own transform, filter and opacity. */
function drawFrame(stage: HTMLElement, context: CanvasRenderingContext2D, width: number, height: number) {
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.filter = 'none';
  context.globalAlpha = 1;
  context.fillStyle = '#000';
  context.fillRect(0, 0, width, height);
  const composite = stage.querySelector<HTMLElement>('.composite');
  if (!composite) return;
  const zoom = width / stage.clientWidth;
  const overall = getComputedStyle(composite).filter;

  for (const layer of composite.querySelectorAll<HTMLElement>(':scope > .media-layer')) {
    const style = getComputedStyle(layer);
    if (style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
    const media =
      layer.querySelector<HTMLCanvasElement>('canvas.lut-canvas') ?? layer.querySelector<HTMLVideoElement | HTMLImageElement>('video, img');
    if (!media) continue;
    const sourceWidth = media instanceof HTMLVideoElement ? media.videoWidth : media instanceof HTMLImageElement ? media.naturalWidth : media.width;
    const sourceHeight = media instanceof HTMLVideoElement ? media.videoHeight : media instanceof HTMLImageElement ? media.naturalHeight : media.height;
    if (!sourceWidth || !sourceHeight) continue;

    const [originX, originY] = style.transformOrigin.split(' ').map(parseFloat);
    const matrix = new DOMMatrix(style.transform === 'none' ? undefined : style.transform);
    context.setTransform(zoom, 0, 0, zoom, 0, 0);
    context.translate(layer.offsetLeft + originX, layer.offsetTop + originY);
    context.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
    context.translate(-originX, -originY);
    if (layer.querySelector<HTMLElement>('.media-fx')?.style.transform.includes('scaleX(-1)')) {
      context.translate(layer.offsetWidth, 0);
      context.scale(-1, 1);
    }
    const fit = Math.min(layer.offsetWidth / sourceWidth, layer.offsetHeight / sourceHeight);
    const w = sourceWidth * fit;
    const h = sourceHeight * fit;
    context.filter = [style.filter, overall].filter((f) => f && f !== 'none').join(' ') || 'none';
    context.globalAlpha = Number(style.opacity);
    context.drawImage(media, (layer.offsetWidth - w) / 2, (layer.offsetHeight - h) / 2, w, h);
  }
}

export function PreviewScopes() {
  const [mode, setMode] = useState<ScopeMode | 'off'>('off');
  const root = useRef<HTMLDivElement>(null);
  const scope = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const stage = root.current?.parentElement;
    const context = scope.current?.getContext('2d');
    if (mode === 'off' || !stage || !context) return;
    const copy = document.createElement('canvas');
    const copyContext = copy.getContext('2d', { willReadFrequently: true })!;
    let timer = 0;
    const sample = () => {
      try {
        const height = Math.max(1, Math.round((WIDTH * stage.clientHeight) / Math.max(1, stage.clientWidth)));
        if (copy.width !== WIDTH || copy.height !== height) Object.assign(copy, { width: WIDTH, height });
        drawFrame(stage, copyContext, WIDTH, height);
        const frame = copyContext.getImageData(0, 0, WIDTH, height);
        const image = new ImageData(OUT.width, OUT.height);
        image.data.set(renderScope(frame.data, WIDTH, height, mode, OUT.width, OUT.height));
        context.putImageData(image, 0, 0);
        setError('');
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
      // a timer, so playback keeps the animation frames to itself
      timer = window.setTimeout(sample, EVERY_MS);
    };
    sample();
    return () => window.clearTimeout(timer);
  }, [mode]);

  return (
    <div ref={root} className="preview-scopes" onPointerDown={(e) => e.stopPropagation()}>
      {mode !== 'off' && <canvas ref={scope} width={OUT.width} height={OUT.height} aria-label={mode === 'luma' ? 'Luma waveform' : 'RGB parade'} />}
      {mode !== 'off' && error && <small>{error}</small>}
      <div>
        {(['off', 'luma', 'parade'] as const).map((id) => (
          <button key={id} type="button" className={mode === id ? 'active' : ''} aria-pressed={mode === id} onClick={() => setMode(id)}>
            {id === 'off' ? 'Scopes off' : id === 'luma' ? 'Waveform' : 'RGB Parade'}
          </button>
        ))}
      </div>
    </div>
  );
}
