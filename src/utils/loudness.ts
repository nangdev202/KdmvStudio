/** Delivery loudness targets. */
export type LoudnessTargetId = 'off' | 'youtube' | 'social' | 'podcast' | 'broadcast';

export interface LoudnessTarget {
  label: string;
  /** Integrated loudness, LUFS. */
  i: number;
  /** True peak ceiling, dBTP. */
  tp: number;
  lra: number;
}

export interface LoudnessReading {
  integrated: number;
  truePeak: number;
  lra: number;
}

export const LOUDNESS_TARGETS: Record<Exclude<LoudnessTargetId, 'off'>, LoudnessTarget> = {
  youtube: { label: 'YouTube (-14 LUFS, -1 dBTP)', i: -14, tp: -1, lra: 11 },
  social: { label: 'Shorts / TikTok (-14 LUFS, -1.5 dBTP)', i: -14, tp: -1.5, lra: 7 },
  podcast: { label: 'Podcast (-16 LUFS, -1 dBTP)', i: -16, tp: -1, lra: 11 },
  broadcast: { label: 'Broadcast EBU R128 (-23 LUFS, -1 dBTP)', i: -23, tp: -1, lra: 15 },
};

export const targetOf = (id: LoudnessTargetId) => (id === 'off' ? undefined : LOUDNESS_TARGETS[id]);

/** What to tell the user about a reading against a target. */
export function judgeLoudness(reading: LoudnessReading, target: LoudnessTarget) {
  const change = Number((target.i - reading.integrated).toFixed(1));
  return {
    change,
    onTarget: Math.abs(change) <= 1 && reading.truePeak <= target.tp,
    /** A plain gain would push the peaks over the ceiling, so the export has to compress them. */
    limited: reading.truePeak + change > target.tp,
  };
}
