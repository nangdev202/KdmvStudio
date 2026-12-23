/**
 * `.cube` 3D LUTs. The preview and the export both use the data made here, with tetrahedral
 * interpolation (what FFmpeg's `lut3d` is asked for), so they agree.
 */
export interface CubeLut {
  size: number;
  /** size³ RGB triples; red changes fastest, then green, then blue. */
  data: Float32Array;
}

export const MAX_LUT_SIZE = 65;

export function parseCube(text: string): CubeLut {
  let size = 0;
  const values: number[] = [];
  for (const [number, raw] of text.split(/\r\n|\r|\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const [word, ...rest] = line.split(/\s+/);
    if (/^[A-Z_]/i.test(word)) {
      const key = word.toUpperCase();
      if (key === 'LUT_1D_SIZE') throw new Error('This is a 1D LUT. Load a 3D .cube file.');
      if (key === 'LUT_3D_SIZE') size = Number(rest[0]);
      // FFmpeg reads other input ranges differently, so they would not export as previewed
      if (key === 'DOMAIN_MIN' && rest.some((v) => Number(v) !== 0)) throw new Error('Only LUTs with a 0 to 1 input range are supported.');
      if (key === 'DOMAIN_MAX' && rest.some((v) => Number(v) !== 1)) throw new Error('Only LUTs with a 0 to 1 input range are supported.');
      if (key === 'LUT_3D_INPUT_RANGE' && (Number(rest[0]) !== 0 || Number(rest[1]) !== 1)) throw new Error('Only LUTs with a 0 to 1 input range are supported.');
      continue;
    }
    const triple = [word, ...rest].map(Number);
    if (triple.length !== 3 || !triple.every(Number.isFinite)) throw new Error(`Line ${number + 1} of the LUT is not three numbers.`);
    values.push(...triple);
    if (values.length > MAX_LUT_SIZE ** 3 * 3) throw new Error(`LUTs above ${MAX_LUT_SIZE} points are not supported.`);
  }
  if (!Number.isInteger(size) || size < 2 || size > MAX_LUT_SIZE) throw new Error(`LUT_3D_SIZE must be between 2 and ${MAX_LUT_SIZE}.`);
  if (values.length !== size ** 3 * 3) throw new Error(`The LUT should have ${size ** 3} colours but has ${values.length / 3}.`);
  return { size, data: Float32Array.from(values) };
}

/** Blends a LUT with "no change". Done on the lattice, so preview and export get identical numbers. */
export function mixLut(lut: CubeLut, intensity: number): CubeLut {
  const t = Math.max(0, Math.min(1, intensity));
  const { size } = lut;
  const data = new Float32Array(lut.data.length);
  for (let i = 0; i < size ** 3; i++) {
    const identity = [i % size, Math.floor(i / size) % size, Math.floor(i / size / size)];
    for (let c = 0; c < 3; c++) {
      const from = identity[c] / (size - 1);
      data[i * 3 + c] = from + (lut.data[i * 3 + c] - from) * t;
    }
  }
  return { size, data };
}

export function writeCube(lut: CubeLut): string {
  const lines = [`LUT_3D_SIZE ${lut.size}`];
  for (let i = 0; i < lut.data.length; i += 3) {
    lines.push(`${lut.data[i].toFixed(6)} ${lut.data[i + 1].toFixed(6)} ${lut.data[i + 2].toFixed(6)}`);
  }
  return `${lines.join('\n')}\n`;
}

/** Tetrahedral lookup of one colour, 0..1. The shader in `webglCompositor.ts` does the same. */
export function sampleLut({ size, data }: CubeLut, rgb: [number, number, number]): [number, number, number] {
  const p = rgb.map((v) => Math.max(0, Math.min(1, v)) * (size - 1));
  const base = p.map((v) => Math.min(Math.floor(v), size - 2));
  const f = p.map((v, i) => v - base[i]);
  // walk the cell along the axes from the largest fraction to the smallest
  const order = [0, 1, 2].sort((a, b) => f[b] - f[a]);
  const corner = [...base];
  const at = () => (corner[0] + corner[1] * size + corner[2] * size * size) * 3;
  let index = at();
  const out: [number, number, number] = [data[index], data[index + 1], data[index + 2]];
  for (const axis of order) {
    corner[axis]++;
    const next = at();
    for (let c = 0; c < 3; c++) out[c] += f[axis] * (data[next + c] - data[index + c]);
    index = next;
  }
  return out;
}
