/**
 * Mask and chroma-key math shared by the preview (WebGL) and the export (FFmpeg filters), so a frame looks
 * the same in both. Everything is measured on the clip's own picture. No imports.
 */
export interface Mask {
  shape: string;
  feather?: number;
  invert?: boolean;
  x?: number;
  y?: number;
  scale?: number;
  rotation?: number;
}
export interface Key {
  enabled?: boolean;
  color?: string;
  similarity?: number;
  smoothness?: number;
  spillSuppression?: number;
}

const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));
const n = (v: number) => String(Number(v.toFixed(6)));
export const hasMask = (mask?: Mask) => Boolean(mask && ['linear', 'mirror', 'circle', 'rectangle', 'heart'].includes(mask.shape));

/** The numbers both implementations work from. x and y run from -500 to 500 across the picture. */
function geometry(mask: Mask) {
  const angle = ((mask.rotation ?? 0) * Math.PI) / 180;
  return {
    cx: 0.5 + clamp((mask.x ?? 0) / 1000, -0.5, 0.5),
    cy: 0.5 + clamp((mask.y ?? 0) / 1000, -0.5, 0.5),
    scale: clamp(mask.scale ?? 1, 0.1, 3),
    cos: Math.cos(angle),
    sin: Math.sin(angle),
    // feather is given in pixels of a 1080-line picture
    feather: Math.max(0, mask.feather ?? 0) / 1080,
  };
}

/** How opaque the mask leaves the pixel at column `x`, row `y` of a `w` by `h` picture: 0 to 1. */
export function maskAlpha(mask: Mask, x: number, y: number, w: number, h: number): number {
  if (!hasMask(mask)) return 1;
  const g = geometry(mask);
  const px = x + 0.5 - g.cx * w;
  const py = y + 0.5 - g.cy * h;
  const u = px * g.cos + py * g.sin;
  const v = py * g.cos - px * g.sin;
  const short = Math.min(w, h);
  let d: number; // distance outside the shape, in pixels; negative inside
  if (mask.shape === 'circle') d = Math.hypot(u, v) - 0.42 * g.scale * Math.hypot(w, h) * Math.SQRT1_2;
  else if (mask.shape === 'rectangle') d = Math.max(Math.abs(u) - Math.min(0.48, 0.38 * g.scale) * w, Math.abs(v) - Math.min(0.48, 0.36 * g.scale) * h);
  else if (mask.shape === 'linear') d = v;
  else if (mask.shape === 'mirror') d = Math.abs(v) - clamp(0.25 * g.scale, 0.05, 0.48) * h;
  else {
    // a square on its corner and a circle on each upper side make a heart
    const s = 0.24 * g.scale * short;
    const a = (u + v) * Math.SQRT1_2;
    const b = (v - u) * Math.SQRT1_2;
    const square = Math.max(Math.abs(a), Math.abs(b)) - s;
    const lobe = Math.hypot(Math.abs(u) - s * Math.SQRT1_2, v + s * Math.SQRT1_2) - s;
    d = Math.min(square, lobe);
  }
  const alpha = clamp(0.5 - d / Math.max(1, g.feather * short), 0, 1);
  return mask.invert ? 1 - alpha : alpha;
}

/** The same as `maskAlpha`, written as a `geq` expression (X, Y, W, H) giving 0..255. */
export function maskExpression(mask: Mask): string {
  const g = geometry(mask);
  const px = `(X+0.5-${n(g.cx)}*W)`;
  const py = `(Y+0.5-${n(g.cy)}*H)`;
  const u = `(${px}*${n(g.cos)}+${py}*${n(g.sin)})`;
  const v = `(${py}*${n(g.cos)}-${px}*${n(g.sin)})`;
  const short = 'min(W,H)';
  let d: string;
  if (mask.shape === 'circle') d = `hypot(${u},${v})-${n(0.42 * g.scale * Math.SQRT1_2)}*hypot(W,H)`;
  else if (mask.shape === 'rectangle') d = `max(abs(${u})-${n(Math.min(0.48, 0.38 * g.scale))}*W,abs(${v})-${n(Math.min(0.48, 0.36 * g.scale))}*H)`;
  else if (mask.shape === 'linear') d = v;
  else if (mask.shape === 'mirror') d = `abs(${v})-${n(clamp(0.25 * g.scale, 0.05, 0.48))}*H`;
  else {
    const s = `(${n(0.24 * g.scale)}*${short})`;
    const r = n(Math.SQRT1_2);
    d = `min(max(abs((${u}+${v})*${r}),abs((${v}-${u})*${r}))-${s},hypot(abs(${u})-${s}*${r},${v}+${s}*${r})-${s})`;
  }
  const alpha = `clip(0.5-(${d})/max(1,${n(g.feather)}*${short}),0,1)`;
  return `255*${mask.invert ? `(1-${alpha})` : alpha}`;
}

const rgbOf = (hex = '#00FF00') => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) || 0);

/**
 * The key colour and limits as FFmpeg's `chromakey` uses them. It converts the key colour with full-range
 * coefficients, while the pixels it compares against are limited-range video.
 */
export function keyValues(key: Key) {
  const [r, g, b] = rgbOf(key.color);
  return {
    u: -0.16874 * r - 0.33126 * g + 0.5 * b + 128,
    v: 0.5 * r - 0.41869 * g - 0.08131 * b + 128,
    similarity: clamp(key.similarity ?? 0.5, 0.01, 1),
    blend: clamp(key.smoothness ?? 0.2, 0, 1),
    spill: clamp(key.spillSuppression ?? 0, 0, 1),
    screen: b > g ? ('blue' as const) : ('green' as const),
  };
}

/** A pixel's chroma as video stores it (BT.601, limited range). */
export const chromaOf = (r: number, g: number, b: number) => ({
  u: 128 - 0.148223 * r - 0.290993 * g + 0.439216 * b,
  v: 128 + 0.439216 * r - 0.367788 * g - 0.071427 * b,
});

/** `around` holds the 3x3 pixels centred on the one being keyed, each as [r, g, b]. */
export function keyAlpha(key: Key, around: number[][]): number {
  const k = keyValues(key);
  const diff = around.reduce((sum, [r, g, b]) => {
    const c = chromaOf(r, g, b);
    return sum + Math.sqrt(((c.u - k.u) ** 2 + (c.v - k.v) ** 2) / (255 * 255 * 2));
  }, 0) / around.length;
  return k.blend > 0.0001 ? clamp((diff - k.similarity) / k.blend, 0, 1) : diff > k.similarity ? 1 : 0;
}

/** Takes the screen's tint off what is kept, as FFmpeg's `despill` does. Channels are 0..255. */
export function despill(key: Key, [r, g, b]: number[]): number[] {
  const { spill, screen } = keyValues(key);
  if (screen === 'blue') return [r, g, b - spill * Math.max(0, b - (r + g) / 2)];
  return [r, g - spill * Math.max(0, g - (r + b) / 2), b];
}

/** The export's filters for a chroma key, in order. */
export function keyFilters(key: Key): string[] {
  const k = keyValues(key);
  const filters = [`chromakey=color=0x${(key.color ?? '#00FF00').replace('#', '')}:similarity=${n(k.similarity)}:blend=${n(k.blend)}`, 'format=rgba'];
  if (k.spill > 0) filters.push(`despill=type=${k.screen}:mix=0.5:expand=0:green=${k.screen === 'green' ? n(-k.spill) : 0}:blue=${k.screen === 'blue' ? n(-k.spill) : 0}`, 'format=rgba');
  return filters;
}
