/** Voice profiles a line can be spoken with, so men, women, and children keep their own voices in the dub. */
import type { DetectedGender } from '../types/audioGen';

export type VoiceSlot = 'male' | 'female' | 'child' | 'male2' | 'female2';

export const VOICE_SLOTS: Array<{ id: VoiceSlot; label: string; edge: string; pitch: string; style: string; gender: DetectedGender }> = [
  { id: 'male', label: 'Male', edge: 'km-KH-PisethNeural', pitch: '+0Hz', style: 'A young adult man, clear natural voice', gender: 'male' },
  { id: 'female', label: 'Female', edge: 'km-KH-SreymomNeural', pitch: '+0Hz', style: 'A young adult woman, clear warm voice', gender: 'female' },
  { id: 'child', label: 'Child', edge: 'km-KH-SreymomNeural', pitch: '+24Hz', style: 'A young child, bright cheerful high-pitched voice', gender: 'child' },
  { id: 'male2', label: 'Male 2 (older)', edge: 'km-KH-PisethNeural', pitch: '-14Hz', style: 'An elderly man, deep slow weathered voice', gender: 'male' },
  { id: 'female2', label: 'Female 2 (older)', edge: 'km-KH-SreymomNeural', pitch: '-14Hz', style: 'A middle-aged woman, low mature voice', gender: 'female' },
];

export function slotForGender(gender: DetectedGender | undefined, rank = 0): VoiceSlot | undefined {
  if (gender === 'male') return rank > 0 ? 'male2' : 'male';
  if (gender === 'female') return rank > 0 ? 'female2' : 'female';
  if (gender === 'child') return 'child';
  return undefined;
}

export function genderOfSlot(slot: VoiceSlot | undefined): DetectedGender {
  if (!slot) return 'unknown';
  return VOICE_SLOTS.find((s) => s.id === slot)?.gender ?? 'unknown';
}

/** What the user changed about a profile; anything left empty keeps the built-in value. */
export type ProfileChanges = Partial<Record<VoiceSlot, { label?: string; edge?: string; pitch?: string; style?: string } | undefined>>;

export function profileOf(id: VoiceSlot, changes: ProfileChanges = {}) {
  const base = VOICE_SLOTS.find((s) => s.id === id) ?? VOICE_SLOTS[0];
  const own = changes[id] ?? {};
  return {
    id: base.id,
    label: own.label?.trim() || base.label,
    edge: own.edge || base.edge,
    pitch: own.pitch || base.pitch,
    style: own.style?.trim() ? own.style : base.style,
    gender: base.gender,
  };
}

/** Tells the worker when the following line starts, so a line can use the pause before it. */
export function withNextStart<T extends { index: number; startSec: number }>(targets: T[], all: T[]): Array<T & { nextStartSec?: number }> {
  const starts = all.map((s) => s.startSec).sort((a, b) => a - b);
  return targets.map((t) => ({ ...t, nextStartSec: starts.find((start) => start > t.startSec) }));
}

export interface SlotVoice { voice: string; pitch: string; stylePrompt: string; refWav: string }

/** What the worker needs to speak each profile with this provider. */
export function slotVoices(provider: string, refs: Partial<Record<VoiceSlot, string>> = {}, changes: ProfileChanges = {}): Record<VoiceSlot, SlotVoice> {
  return Object.fromEntries(VOICE_SLOTS.map((slot) => profileOf(slot.id, changes)).map((s) => [s.id, {
    voice: provider === 'edge_tts' ? s.edge : `voxcpm2-${s.id}`,
    pitch: s.pitch,
    stylePrompt: s.style,
    refWav: refs[s.id] ?? '',
  }])) as Record<VoiceSlot, SlotVoice>;
}
