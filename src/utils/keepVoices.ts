/** Lines rebuilt by the one-click pipeline keep the voice they already had until it makes them a new one. */
import type { TranslatorSegment } from '../types/translator';

export function keepVoices(next: TranslatorSegment[], before: TranslatorSegment[]): TranslatorSegment[] {
  const old = new Map(before.map((s) => [s.index, s]));
  return next.map((built) => {
    const had = old.get(built.index);
    const line = had?.speaker && !built.speaker ? { ...built, speaker: had.speaker } : built;
    // a line whose words changed needs a new voice
    if (line.audioPath || !had?.audioPath || had.khmerText.trim() !== line.khmerText.trim()) return line;
    return { ...line, status: had.status, audioPath: had.audioPath, audioDurationSec: had.audioDurationSec, appliedSpeed: had.appliedSpeed };
  });
}
