// Run with `node --test`. Executes the Python High-Recall STT timing, overlap stitching, BGM/QC, and model integrity tests.
const { test } = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const python = process.env.KDMV_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const suite = path.join(__dirname, '..', 'scripts', 'test_stt_high_recall.py');

test('Python STT fallback engines and second pass', () => {
  const engines = path.join(__dirname, '..', 'scripts', 'test_stt_engines.py');
  const result = spawnSync(python, [engines], { encoding: 'utf8', timeout: 45000 });
  assert.strictEqual(result.status, 0, result.stderr || result.stdout);
});

test('Python High-Recall STT unit suite', () => {
  const result = spawnSync(python, [suite], { encoding: 'utf8', timeout: 45000 });
  assert.strictEqual(result.status, 0, result.stderr || result.stdout);
});
