// Run with `node --test`. The main process loads these with plain Node, which (unlike the bundler and the other tests)
// needs full file names in imports. A module that does not load here stops the app from starting.
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const electron = path.join(__dirname, '..', 'electron');
// these need the Electron runtime itself
const needsElectron = new Set(['main.cjs', 'preload.cjs', 'mediaIo.cjs']);

test('main-process modules load', () => {
  for (const name of fs.readdirSync(electron)) {
    if (!/\.(cjs|ts)$/.test(name) || /\.(test|d)\./.test(name) || needsElectron.has(name)) continue;
    require(path.join(electron, name));
  }
});
