import type { VideoEffectConfig } from '../types/editor';
import type { CustomEffectPreset } from '../types/projectFile';

export const NAME_LIMIT = 60;

/** A preset made from a clip's effects. The effects get new ids each time the preset is used. */
export const toPreset = (name: string, effects: VideoEffectConfig[], id: string = crypto.randomUUID()): CustomEffectPreset =>
  ({ id, name: name.trim(), effects: effects.map(({ id: _, ...effect }) => effect) });

/** The presets in a saved file that can be used. Older files have none, and a damaged entry is skipped. */
export function readPresets(value: unknown): CustomEffectPreset[] {
  if (!Array.isArray(value)) return [];
  return value.filter((p): p is CustomEffectPreset =>
    typeof p?.id === 'string' && typeof p.name === 'string' && Array.isArray(p.effects) && p.effects.length > 0
    && p.effects.every((e: any) => typeof e?.presetId === 'string' && Number.isFinite(e.intensity) && Number.isFinite(e.speed)));
}
