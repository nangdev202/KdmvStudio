import { describe, expect, it } from 'vitest';
import { mixLut, parseCube, sampleLut, writeCube } from './cubeLut';
import { renderScope } from './scopes';
import { judgeLoudness, LOUDNESS_TARGETS } from './loudness';

/** 2-point LUT that inverts. */
const INVERT = `TITLE "invert"
# comment
LUT_3D_SIZE 2
1 1 1
0 1 1
1 0 1
0 0 1
1 1 0
0 1 0
1 0 0
0 0 0
`;

describe('.cube LUTs', () => {
  it('parses and interpolates', () => {
    const out = sampleLut(parseCube(INVERT), [0.2, 0.5, 0.9]);
    expect(out.map((v) => Number(v.toFixed(6)))).toEqual([0.8, 0.5, 0.1]);
  });

  it('mixes with the untouched picture by intensity', () => {
    const lut = parseCube(INVERT);
    expect(sampleLut(mixLut(lut, 0), [0.2, 0.4, 0.6]).map((v) => Number(v.toFixed(6)))).toEqual([0.2, 0.4, 0.6]);
    expect(sampleLut(mixLut(lut, 0.5), [0, 0, 0])).toEqual([0.5, 0.5, 0.5]);
  });

  it('survives being written and read again', () => {
    const lut = parseCube(INVERT);
    expect(parseCube(writeCube(lut))).toEqual(lut);
  });

  it('refuses files that would not export as previewed', () => {
    expect(() => parseCube('LUT_1D_SIZE 16')).toThrow('1D');
    expect(() => parseCube(`DOMAIN_MAX 2 2 2\n${INVERT}`)).toThrow('0 to 1');
    expect(() => parseCube('LUT_3D_SIZE 2\n0 0 0')).toThrow('8 colours');
  });
});

describe('scopes', () => {
  const red = new Uint8ClampedArray([255, 0, 0, 255]);
  const litRows = (out: Uint8ClampedArray, column: number, channel: number, width: number) =>
    Array.from({ length: 11 }, (_, row) => row).filter((row) => out[(row * width + column) * 4 + channel] > 0);

  it('puts pure red at its Rec.709 luma on the waveform', () => {
    expect(litRows(renderScope(red, 1, 1, 'luma', 1, 11), 0, 1, 1)).toEqual([8]);
  });

  it('gives each channel its own third on the parade', () => {
    const out = renderScope(red, 1, 1, 'parade', 3, 11);
    expect(litRows(out, 0, 0, 3)).toEqual([0]);
    expect(litRows(out, 1, 1, 3)).toEqual([10]);
    expect(litRows(out, 2, 2, 3)).toEqual([10]);
  });
});

describe('loudness targets', () => {
  it('says how far off the mix is and whether peaks must be compressed', () => {
    expect(judgeLoudness({ integrated: -20, truePeak: -3, lra: 5 }, LOUDNESS_TARGETS.youtube)).toEqual({ change: 6, onTarget: false, limited: true });
    expect(judgeLoudness({ integrated: -23.2, truePeak: -5, lra: 5 }, LOUDNESS_TARGETS.broadcast).onTarget).toBe(true);
  });
});
