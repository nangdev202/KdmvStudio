// Lets the renderer (served over http) read imported files: kdmv-media://file/<encoded absolute path>
const { protocol, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');

const SCHEME = 'kdmv-media';
const TYPES = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', avi: 'video/x-msvideo',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', flac: 'audio/flac',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', bmp: 'image/bmp',
};

function registerScheme() {
  protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
}

async function serve(request) {
  const file = decodeURIComponent(new URL(request.url).pathname.slice(1));
  const type = TYPES[path.extname(file).slice(1).toLowerCase()];
  if (!type || !path.isAbsolute(file)) return new Response(null, { status: 403 });
  let size;
  try { size = (await fs.promises.stat(file)).size; } catch { return new Response(null, { status: 404 }); }

  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' };
  const range = /bytes=(\d*)-(\d*)/.exec(request.headers.get('range') ?? '');
  let start = 0;
  let end = size - 1;
  if (range && (range[1] || range[2])) {
    start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    if (range[1] && range[2]) end = Math.min(end, Number(range[2]));
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['Content-Length'] = String(Math.max(0, end - start + 1));
  const body = size ? Readable.toWeb(fs.createReadStream(file, { start, end })) : null;
  return new Response(body, { status: headers['Content-Range'] ? 206 : 200, headers });
}

const handleScheme = () => protocol.handle(SCHEME, serve);

async function pick(window) {
  const result = await dialog.showOpenDialog(window, {
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Video, audio and images', extensions: Object.keys(TYPES) }],
  });
  return result.canceled ? [] : result.filePaths;
}

module.exports = { registerScheme, handleScheme, pick };
