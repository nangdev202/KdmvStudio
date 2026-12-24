// Keeps the recordings of library voices in one place, so clearing work files does not break them.
const fs = require('fs');
const path = require('path');

const folderFor = (root, id) => {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(String(id))) throw new Error('Invalid voice id.');
  return path.join(root, 'voice-library', id);
};

/** Copies the files and returns their new paths, in the same order. */
function keepVoice(root, { id, files }) {
  if (!Array.isArray(files) || files.length > 20 || !files.every((f) => /\.(wav|mp3|m4a|flac|ogg)$/i.test(f))) {
    throw new Error('Only voice recordings can be kept.');
  }
  const folder = folderFor(root, id);
  fs.mkdirSync(folder, { recursive: true });
  return files.map((file, i) => {
    const target = path.join(folder, `${String(i).padStart(2, '0')}-${path.basename(file)}`);
    fs.copyFileSync(file, target);
    return target;
  });
}

const removeVoice = (root, id) => fs.rmSync(folderFor(root, id), { recursive: true, force: true });

module.exports = { keepVoice, removeVoice };
