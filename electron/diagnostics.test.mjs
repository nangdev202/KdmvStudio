import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { scrub, codecSupport } = require('./diagnostics.cjs');
const { redactObject } = require('./redact.cjs');

describe('diagnostics report', () => {
  it('removes keys and the home folder', () => {
    const home = 'C:\\Users\\someone';
    const text = scrub({ logs: [`${home}\\file.txt`, 'C:/Users/someone/x', 'key AIzaSyA1234567890abcdefg'] }, home);
    expect(text).not.toContain('someone');
    expect(text).not.toContain('AIza');
    expect(() => JSON.parse(text)).not.toThrow();
  });

  it('reads FFmpeg’s codec and filter lists', () => {
    const found = codecSupport(' V..... libx264  H.264\n V..... prores_ks  ProRes\n', ' ... ass  V->V  subtitles\n');
    expect(found.encoders).toMatchObject({ libx264: true, prores_ks: true, h264_nvenc: false });
    expect(found.filters).toMatchObject({ ass: true, lut3d: false });
  });

  it('recursively redacts credential fields and bearer strings in the exported bundle',()=>{
    const output=JSON.parse(scrub({device:{platform:'linux'},settings:{apiKey:'private-value'},logs:['Authorization: Bearer abc.def-123']} ,'C:\\not-a-home'));
    expect(output.settings.apiKey).toBe('[redacted]');expect(JSON.stringify(output)).not.toMatch(/private-value|abc\.def/);
    expect(redactObject({nested:{token:'private-token'}}).nested.token).toBe('[redacted]');
  });
});
