import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const { createAiService } = createRequire(import.meta.url)('./aiService.cjs');

const service = () =>
  createAiService({
    userDataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'kdmv-stt-')),
    safeStorage: { isEncryptionAvailable: () => false },
    tools: {},
    env: { GEMINI_API_KEY: 'test-key' },
  });

describe('online speech-to-text settings for the workers', () => {
  it('sends nothing unless online fallback is allowed', () => {
    expect(service().sttEnv()).toEqual({});
  });

  it('passes the engines that have a key once it is', () => {
    const ai = service();
    ai.saveSettings({ allowCloudFallback: true });
    expect(JSON.parse(ai.sttEnv().KDMV_STT_CLOUD).map((e) => e.provider)).toEqual(['gemini']);
  });
});
