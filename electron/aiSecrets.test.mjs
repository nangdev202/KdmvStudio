import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { redact, registerSecret, installLogRedaction } from './redact.cjs';
import { createAiService } from './aiService.cjs';
import { fetchWithRetry } from './aiHttp.cjs';

const KEY = 'AIzaSyTEST_not_a_real_key_1234567890';
// stands in for Electron's safeStorage; reversing the text is enough to show nothing plain is written
const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from([...s].reverse().join('')),
  decryptString: (b) => [...b.toString()].reverse().join(''),
};

const inTempDir = async (run) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kdmv-ai-'));
  try {
    await run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};
const everyFile = (dir) => fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');

describe('redaction', () => {
  it('removes keys in the shapes they travel in', () => {
    for (const text of [
      `https://x.test/v1?key=${KEY}&a=1`,
      `Authorization: Bearer abc.def-123456`,
      `{"apiKey":"plain-looking-value"}`,
      `x-goog-api-key: ${KEY}`,
      `bad key ${KEY}`,
    ]) {
      const out = redact(text);
      expect(out).toContain('[redacted]');
      expect(out).not.toMatch(/AIzaSyTEST|abc\.def|plain-looking/);
    }
  });

  it('removes a registered key that matches no pattern, from logs too', () => {
    registerSecret('totally-custom-token-987');
    const seen = vi.fn();
    const target = { log: seen, error: seen };
    installLogRedaction(target);
    target.error('request failed', new Error('token totally-custom-token-987 refused'), { note: 'totally-custom-token-987' });
    expect(seen.mock.calls.flat().join(' ')).not.toContain('totally-custom-token-987');
  });
});

describe('key storage', () => {
  it('writes keys encrypted and never hands them to the interface', () =>
    inTempDir((dir) => {
      const service = createAiService({ userDataDir: dir, safeStorage, env: {} });
      service.setKey('gemini', KEY);
      service.saveSettings({ apiKey: KEY, providers: { gemini: { apiKey: KEY, retries: 4 } } });
      expect(everyFile(dir)).not.toContain(KEY);
      expect(JSON.stringify(service.state())).not.toContain(KEY);
      expect(service.state().keys.gemini).toEqual({ saved: true, hint: '…7890' });
      expect(service.getKey('gemini')).toBe(KEY);
      expect(service.translateArgs({ geminiApiKey: 'from-the-interface' })[0].geminiApiKey).toBe(KEY);
    }));

  it('moves a plain-text key from the old settings file into encrypted storage', () =>
    inTempDir((dir) => {
      const legacy = path.join(dir, 'translator-studio-config.json');
      fs.writeFileSync(legacy, JSON.stringify({ geminiApiKey: KEY, batchSize: 20 }));
      const service = createAiService({ userDataDir: dir, safeStorage, env: {} });
      expect(service.state().keys.gemini.saved).toBe(true);
      expect(JSON.parse(fs.readFileSync(legacy, 'utf8'))).toEqual({ batchSize: 20 });
      expect(everyFile(dir)).not.toContain(KEY);
    }));

  it('keeps a key in memory only when the computer cannot encrypt', () =>
    inTempDir((dir) => {
      const service = createAiService({ userDataDir: dir, safeStorage: { isEncryptionAvailable: () => false }, env: {} });
      expect(service.setKey('gemini', KEY)).toEqual({ persisted: false });
      expect(service.getKey('gemini')).toBe(KEY);
      expect(fs.readdirSync(dir)).toEqual([]);
    }));
});

describe('retry with backoff', () => {
  it('waits longer each time and then succeeds', async () => {
    const waits = [];
    const statuses = [503, 429, 200];
    const fetchImpl = async () => new Response('', { status: statuses.shift() });
    const res = await fetchWithRetry('https://x.test', {}, { fetchImpl, retries: 3, baseDelayMs: 100, sleep: async (ms) => waits.push(ms) });
    expect(res.status).toBe(200);
    expect(waits).toEqual([100, 200]);
  });

  it('does not retry a refused key, and redacts network errors', async () => {
    const refused = vi.fn(async () => new Response('', { status: 401 }));
    await fetchWithRetry('https://x.test', {}, { fetchImpl: refused });
    expect(refused).toHaveBeenCalledTimes(1);
    const broken = async () => {
      throw new Error(`cannot reach https://x.test?key=${KEY}`);
    };
    await expect(fetchWithRetry('https://x.test', {}, { fetchImpl: broken, retries: 0 })).rejects.toThrow('key=[redacted]');
  });
});

describe('one key vault', () => {
  it('leaves encryption to keyStore.cjs alone', () => {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const users = fs.readdirSync(dir)
      .filter((name) => /\.(cjs|ts)$/.test(name) && !/\.test\./.test(name))
      .filter((name) => /(encrypt|decrypt)String\(/.test(fs.readFileSync(path.join(dir, name), 'utf8')));
    expect(users).toEqual(['keyStore.cjs']);
  });
});
