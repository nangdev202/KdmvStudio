const fs = require('fs');
const path = require('path');

function getDialog() {
  return require('electron').dialog;
}

function envelope({ customEffectPresets = [], customCaptionPresets = [], ...project }) {
  return {
    schemaVersion: 1,
    savedAt: new Date().toISOString(),
    appVersion: '0.1.0',
    project: {
      ...project,
      clips: project.clips.map((c) => {
        const x = { ...c };
        delete x.proxySrc;
        delete x.proxyStatus;
        return x;
      }),
    },
    mediaManifest: project.clips
      .filter((c) => c.src)
      .map((c) => {
        let st = {};
        try {
          st = fs.statSync(c.src);
        } catch {}
        return {
          clipId: c.id,
          fileName: path.basename(c.src),
          absolutePath: c.src,
          fileSize: st.size,
          mtimeMs: st.mtimeMs,
          mediaType: c.type === 'audio' ? 'audio' : 'video',
        };
      }),
    customEffectPresets,
    customCaptionPresets,
  };
}

async function save(win, project, filePath) {
  if (!filePath) {
    const r = await getDialog().showSaveDialog(win, {
      defaultPath: 'Untitled.capproj',
      filters: [{ name: 'KdmvStudio Project', extensions: ['capproj'] }],
    });
    if (r.canceled) return { ok: false };
    filePath = r.filePath;
  }
  const tmp = `${filePath}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(envelope(project), null, 2));
  fs.renameSync(tmp, filePath);
  return { ok: true, filePath };
}

function read(filePath) {
  const file = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (file.schemaVersion !== 1) throw new Error('Unsupported .capproj schema version');
  return {
    ok: true,
    filePath,
    file,
    missingMedia: (file.mediaManifest || []).filter((m) => !fs.existsSync(m.absolutePath)),
  };
}

async function open(win) {
  const r = await getDialog().showOpenDialog(win, {
    properties: ['openFile'],
    filters: [{ name: 'KdmvStudio Project', extensions: ['capproj'] }],
  });
  if (r.canceled) return { ok: false };
  return read(r.filePaths[0]);
}

async function relink(win) {
  const r = await getDialog().showOpenDialog(win, { properties: ['openFile'] });
  if (r.canceled) return { ok: false };
  const p = r.filePaths[0];
  const st = fs.statSync(p);
  return { ok: true, path: p, fileName: path.basename(p), fileSize: st.size, extension: path.extname(p) };
}

module.exports = { save, open, read, relink };
