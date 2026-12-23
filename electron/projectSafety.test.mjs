import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const projectIo = require('./projectIo.cjs');
const { scoreCandidate, matchMissing } = require('./mediaIo.cjs');

const temps = [];
const temp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kdmv-safety-'));
  temps.push(dir);
  return dir;
};
afterEach(() => temps.splice(0).forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

describe('autosave rotation', () => {
  it('keeps the five newest snapshots, newest first', () => {
    const root = temp();
    for (let n = 0; n < 8; n++) projectIo.writeRecovery(root, { title: `v${n}` });
    expect(projectIo.listRecovery(root).map((s) => s.title)).toEqual(['v7', 'v6', 'v5', 'v4', 'v3']);
    expect(fs.readdirSync(path.join(root, 'recovery')).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('tells a crash from a clean exit', () => {
    const root = temp();
    expect(projectIo.beginSession(root)).toBe(false);
    expect(projectIo.beginSession(root)).toBe(true);
    projectIo.endSession(root);
    expect(projectIo.beginSession(root)).toBe(false);
  });
});

describe('relink matching', () => {
  const missing = { clipId: 'c', fileName: 'take.mp4', fileSize: 100, durationSec: 4, sha256: 'abc' };

  it('ranks identical content above a matching name', () => {
    const renamed = scoreCandidate(missing, { fileName: 'other.mp4', fileSize: 100, durationSec: 4, sha256: 'abc' });
    const namesake = scoreCandidate(missing, { fileName: 'TAKE.mp4', fileSize: 5, durationSec: 60 });
    const converted = scoreCandidate(missing, { fileName: 'take.mov', fileSize: 80, durationSec: 4.05 });
    expect(renamed.score).toBeGreaterThanOrEqual(100);
    expect(renamed.score).toBeGreaterThan(converted.score);
    expect(converted.score).toBeGreaterThan(namesake.score);
    expect(namesake.reasons).toContain('name');
  });

  it('finds a renamed file in a folder by size and hash', async () => {
    const root = temp();
    const file = path.join(root, 'moved', 'renamed.mp4');
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, 'same bytes');
    fs.writeFileSync(path.join(root, 'unrelated.mp3'), 'x');
    const [match] = await matchMissing(root, [{ clipId: 'c', fileName: 'take.mp4', fileSize: 10, sha256: projectIo.hashFile(file) }], async () => undefined);
    expect(match.candidates.map((c) => c.fileName)).toEqual(['renamed.mp4']);
  });
});

describe('package', () => {
  it('copies media, captions and fonts into a folder that opens again', () => {
    const source = temp();
    const out = temp();
    const media = path.join(source, 'a.mp4');
    const extra = path.join(source, 'library.wav');
    fs.writeFileSync(media, 'video');
    fs.writeFileSync(extra, 'audio');
    const result = projectIo.buildPackage(out, {
      title: 'Demo',
      assSubtitles: '[Script Info]',
      media: [{ id: 'm', path: extra, name: 'library.wav' }],
      clips: [
        { id: 'v', type: 'video', src: media, name: 'a', startTime: 0, duration: 1 },
        { id: 't', type: 'text', src: '', name: 'សួស្តី', startTime: 0, duration: 1 },
        { id: 'gone', type: 'video', src: path.join(source, 'gone.mp4'), name: 'gone', startTime: 1, duration: 1 },
      ],
    });
    expect(result.mediaCount).toBe(2);
    expect(result.missing).toEqual(['gone.mp4']);
    expect(fs.readFileSync(path.join(result.folder, 'captions.ass'), 'utf8')).toBe('[Script Info]');
    expect(fs.readFileSync(path.join(result.folder, 'captions.srt'), 'utf8')).toContain('សួស្តី');
    expect(fs.readdirSync(path.join(result.folder, 'fonts')).some((f) => f.startsWith('NotoSansKhmer'))).toBe(true);
    fs.rmSync(source, { recursive: true });
    const opened = projectIo.read(path.join(result.folder, 'Project.capproj'));
    expect(fs.existsSync(opened.file.project.clips[0].src)).toBe(true);
    expect(fs.existsSync(opened.file.project.media[0].path)).toBe(true);
  });
});
