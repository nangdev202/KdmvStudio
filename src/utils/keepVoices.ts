/** Lines rebuilt by the one-click pipeline keep the voice they already had until it makes them a new one. */
import type { TranslatorSegment } from '../types/translator';
import { isSong } from './songs';

export function keepVoices(next: TranslatorSegment[], before: TranslatorSegment[]): TranslatorSegment[] {
  const old = new Map(before.map((s) => [s.index, s]));
  const songs = before.filter(isSong);
  // a new transcription numbers and cuts lines differently, so a song is found again by its time
  const sung = (s: TranslatorSegment) =>
    songs.some((song) => Math.min(s.endSec, song.endSec) - Math.max(s.startSec, song.startSec) > (s.endSec - s.startSec) / 2);
  return next.map((fresh) => {
    const built = sung(fresh) ? { ...fresh, singing: true } : fresh;
    const had = old.get(built.index);
    const keepOverride = had?.speakerOverride;
    const line =
      keepOverride || (had?.speaker && !built.speaker)
        ? {
            ...built,
            speaker: keepOverride ? had.speaker : (built.speaker ?? had.speaker),
            speakerId: keepOverride ? (had.speakerId ?? built.speakerId) : (built.speakerId ?? had.speakerId),
            gender: keepOverride ? (had.gender ?? built.gender) : (built.gender ?? had.gender),
            speakerOverride: keepOverride,
          }
        : built;
    // a line whose words changed needs a new voice
    if (line.audioPath || !had?.audioPath || had.khmerText.trim() !== line.khmerText.trim()) return line;
    return { ...line, status: had.status, audioPath: had.audioPath, audioDurationSec: had.audioDurationSec, appliedSpeed: had.appliedSpeed };
  });
}
