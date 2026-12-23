/** Voice profiles a line can be spoken with, so men and women keep their own voices in the dub. */

export type VoiceSlot = 'male' | 'female' | 'male2' | 'female2';

export const VOICE_SLOTS: Array<{ id: VoiceSlot; label: string; edge: string; pitch: string; style: string }> = [
  { id: 'male', label: 'Male', edge: 'km-KH-PisethNeural', pitch: '+0Hz', style: 'A young adult man, clear natural voice' },
  { id: 'female', label: 'Female', edge: 'km-KH-SreymomNeural', pitch: '+0Hz', style: 'A young adult woman, clear warm voice' },
  { id: 'male2', label: 'Male 2 (older)', edge: 'km-KH-PisethNeural', pitch: '-14Hz', style: 'An elderly man, deep slow weathered voice' },
  { id: 'female2', label: 'Female 2 (older)', edge: 'km-KH-SreymomNeural', pitch: '-14Hz', style: 'A middle-aged woman, low mature voice' },
];

/** What the user changed about a profile; anything left empty keeps the built-in value. */
export type ProfileChanges = Partial<Record<VoiceSlot, { label?: string; edge?: string; pitch?: string; style?: string } | undefined>>;

export function profileOf(id: VoiceSlot, changes: ProfileChanges = {}) {
  const base = VOICE_SLOTS.find((s) => s.id === id)!;
  const own = changes[id] ?? {};
  return { id, label: own.label?.trim() || base.label, edge: own.edge || base.edge, pitch: own.pitch || base.pitch, style: own.style?.trim() ? own.style : base.style };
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
