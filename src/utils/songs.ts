/** Lines marked as songs keep their original singing and get no Khmer voice. */
import type { TranslatorSegment } from '../types/translator';

type Line = Pick<TranslatorSegment, 'singing' | 'startSec' | 'endSec' | 'originalText' | 'khmerText'>;

/** Marked by hand, or written with music notes, as the voice builder reads it too. */
export const isSong = (s: Partial<Line>) => Boolean(s.singing) || /[♪♫♬]/.test(`${s.originalText ?? ''}${s.khmerText ?? ''}`);

/** Source-video times during which the original voices stay. */
export const songRanges = (segments: ReadonlyArray<Line>): Array<[number, number]> =>
  segments.filter(isSong).map((s) => [s.startSec, s.endSec]);
