import type { TimelineClipState } from '../types/editor';
import { mixLut, parseCube, writeCube, type CubeLut } from './cubeLut';

const loaded = new Map<string, Promise<CubeLut>>();

export function loadLut(path: string): Promise<CubeLut> {
  let lut = loaded.get(path);
  if (!lut) {
    lut = (async () => {
      const result = await window.kdmv?.readLut(path);
      if (!result?.ok) throw new Error(result?.error ?? 'LUTs work only in the desktop app.');
      return parseCube(result.text);
    })();
    loaded.set(path, lut);
    // a file that could not be read may be there next time
    lut.catch(() => loaded.delete(path));
  }
  return lut;
}

/** Forgets a file so that it is read again, after the user picks it anew. */
export const forgetLut = (path: string) => loaded.delete(path);

/** The exact LUT each clip and adjustment layer previews with, for the export to bake in. */
export async function lutsForExport(clips: TimelineClipState[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const clip of clips) {
    if (!clip.lut) continue;
    try {
      out[clip.id] = writeCube(mixLut(await loadLut(clip.lut.path), clip.lut.intensity));
    } catch (error) {
      throw new Error(`LUT "${clip.lut.name}" on "${clip.name}": ${error instanceof Error ? error.message : error}`);
    }
  }
  return out;
}
