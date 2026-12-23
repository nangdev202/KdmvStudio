import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clearCache } from './proxyManager.cjs';

describe('clearCache', () => {
  it('deletes the cached proxies and reports the bytes freed', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kdmv-proxy-'));
    try {
      fs.writeFileSync(path.join(root, 'a.mp4'), 'abc');
      fs.writeFileSync(path.join(root, 'b.mp4'), 'de');
      expect(clearCache(root)).toEqual({ freedBytes: 5 });
      expect(fs.readdirSync(root)).toEqual([]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('frees nothing when there is no cache folder', () => {
    expect(clearCache(path.join(os.tmpdir(), 'kdmv-no-such-folder'))).toEqual({ freedBytes: 0 });
  });
});
