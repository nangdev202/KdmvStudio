import { describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { save, read } from './projectIo.cjs';

const presets = [{ id: 'p1', name: 'ពន្លឺទន់ · Soft', effects: [{ presetId: 'soft-glow', enabled: true, intensity: 40, speed: 1 }] }];

describe('project files', () => {
  const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kdmv-test-'));
  it('keeps Khmer preset names beside the project, under schema version 1', async () => {
    const folder = dir(), file = path.join(folder, 'a.capproj');
    await save(undefined, { tracks: [], clips: [], customEffectPresets: presets }, file);
    const { file: saved } = read(file);
    expect(saved.schemaVersion).toBe(1);
    expect(saved.customEffectPresets).toEqual(presets);
    expect(saved.project).not.toHaveProperty('customEffectPresets');
    expect(fs.readFileSync(file, 'utf8')).toContain('ពន្លឺទន់');
    fs.rmSync(folder, { recursive: true });
  });
  it('opens a file written before presets existed', () => {
    const folder = dir(), file = path.join(folder, 'old.capproj');
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, project: { tracks: [], clips: [] }, mediaManifest: [] }));
    expect(read(file).file.customEffectPresets).toBeUndefined();
    fs.rmSync(folder, { recursive: true });
  });
});
