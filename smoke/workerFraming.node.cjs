// Run with `node --test`. The TTS worker must answer each JSON line with one JSON line, and survive a bad one.
const { test } = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const python = process.env.KDMV_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const worker = path.join(__dirname, '..', 'scripts', 'tts_worker.py');

test('TTS worker JSON framing', () => {
  // the edge_tts server rejects every request, so nothing is sent anywhere and no model is needed
  const input = ['{"id":"one","op":"health"}', 'this is not json', '{"id":"two","op":"health"}', ''].join('\n');
  const result = spawnSync(python, [worker, '--server', '--backend', 'edge_tts'], { input, encoding: 'utf8', timeout: 30000 });
  assert.strictEqual(result.status, 0, result.stderr);
  const replies = result.stdout.trim().split(/\r?\n/).map((line) => JSON.parse(line));
  assert.strictEqual(replies.length, 3);
  assert.deepStrictEqual([replies[0].id, replies[2].id], ['one', 'two']);
  assert.ok(replies.every((r) => r.ok === false && typeof r.errorCode === 'string'));
});
