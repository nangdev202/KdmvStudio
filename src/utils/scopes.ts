/** Luma waveform and RGB parade, computed from a small copy of the preview frame. */
export type ScopeMode = 'luma' | 'parade';

/**
 * `pixels` is RGBA of `width`×`height`. Returns RGBA of `outWidth`×`outHeight`:
 * across is the position in the picture, up is the level, brighter means more pixels.
 */
export function renderScope(pixels: Uint8ClampedArray, width: number, height: number, mode: ScopeMode, outWidth: number, outHeight: number) {
  const out = new Uint8ClampedArray(outWidth * outHeight * 4);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  const panes = mode === 'parade' ? 3 : 1;
  const paneWidth = Math.floor(outWidth / panes);
  const gain = Math.max(12, Math.round((2400 / height) * (width / paneWidth)));

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      const column = Math.floor((x * paneWidth) / width);
      for (let pane = 0; pane < panes; pane++) {
        // Rec.709 luma
        const level = mode === 'luma' ? 0.2126 * pixels[at] + 0.7152 * pixels[at + 1] + 0.0722 * pixels[at + 2] : pixels[at + pane];
        const row = Math.round((1 - level / 255) * (outHeight - 1));
        const to = (row * outWidth + pane * paneWidth + column) * 4;
        if (mode === 'luma') {
          out[to] += gain * 0.6;
          out[to + 1] += gain;
          out[to + 2] += gain * 0.6;
        } else out[to + pane] += gain;
      }
    }
  }
  return out;
}
