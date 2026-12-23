// Run with `node --test`. The project was renamed to kdmv-studio; the old name must not come back.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const old = new RegExp(['kdmv', 'cut'].join('[-_ ]?'), 'i');
// the one place that must still know the old name: it finds the data folder from before the rename
const allowed = (file, line) => file === path.join('electron', 'main.cjs') && /oldUserData/.test(line);

test('no stale project name', () => {
  const found = [];
  const look = (entry) => {
    const full = path.join(root, entry);
    if (!fs.existsSync(full)) return;
    if (fs.statSync(full).isDirectory()) {
      if (!/node_modules|__pycache__/.test(entry)) fs.readdirSync(full).forEach((name) => look(path.join(entry, name)));
      return;
    }
    if (!/\.(c?js|mjs|tsx?|json|md|ya?ml|py|html|css|txt)$|Dockerfile$/.test(entry)) return;
    fs.readFileSync(full, 'utf8').split('\n').forEach((line, i) => {
      if (old.test(line) && !allowed(entry, line)) found.push(`${entry}:${i + 1}`);
    });
  };
  ['src', 'electron', 'scripts', 'prompts', 'smoke', '.github', 'package.json', 'README.md', 'Dockerfile', 'compose.yaml', 'index.html'].forEach(look);
  assert.deepStrictEqual(found, []);
});
