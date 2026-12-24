/**
 * Post-transcription enrichment & caption quality inspection:
 * - Speaking rate (CPS & WPM) and inter-cue / intra-cue pause estimation.
 * - Low-confidence & clipped-word QC flagging.
 * - Character gender consolidation & default Khmer / target TTS voice pre-mapping.
 */
import {
  defaultVoiceForGender,
  type DetectedGender,
  type DetectedSpeakerInfo,
  type SpeakerVoiceProfile,
  type TtsLanguage,
  type TtsProviderId,
} from '../types/audioGen';
import type { PipelineCue } from '../types/autoPipeline';
import type { CaptionWord, TimelineClipState } from '../types/editor';
import { slotForGender, type VoiceSlot } from './voiceProfiles';
import {
  fixCaptionQc,
  inspectCaptionQc,
  khmerSafeLineBreaks,
  type CaptionQcCode,
  type CaptionQcIssue,
  type CaptionQcOptions,
} from './khmerCaptions';

export { fixCaptionQc, inspectCaptionQc, khmerSafeLineBreaks };
export type { CaptionQcCode, CaptionQcIssue, CaptionQcOptions };

const graphemes = new Intl.Segmenter('km', { granularity: 'grapheme' });
const wordSegmenter = new Intl.Segmenter('km', { granularity: 'word' });

export function countGraphemes(text: string): number {
  const cleaned = (text || '').replace(/\\N|\r?\n/g, '').trim();
  if (!cleaned) return 0;
  return Array.from(graphemes.segment(cleaned)).length;
}

export function countSpokenWords(text: string, timedWords?: CaptionWord[]): number {
  if (timedWords?.length) {
    const valid = timedWords.filter((w) => w.word.trim().length > 0);
    if (valid.length > 1) return valid.length;
  }
  const cleaned = (text || '').replace(/\\N|\r?\n/g, ' ').trim();
  if (!cleaned) return 0;
  let count = 0;
  for (const seg of wordSegmenter.segment(cleaned)) {
    if (seg.isWordLike) count += 1;
  }
  return Math.max(1, count);
}

export interface CueSpeechMetrics {
  speakingRateCps: number;
  speakingRateWpm: number;
  pauseBeforeSec: number;
  pauseAfterSec: number | null;
  maxWordGapSec: number;
  clippedWords: boolean;
  lowConfidence: boolean;
}

/** Checks whether word timings indicate a boundary-clipped or compressed onset/coda word. */
export function hasClippedWords(
  startSec: number,
  endSec: number,
  words?: CaptionWord[],
  clipBounds?: { startTime: number; endTime: number }
): boolean {
  if (!words?.length) return false;
  if (words.some((w) => w.start < startSec - 0.025 || w.end > endSec + 0.025)) return true;
  const edgeWords = [words[0], words[words.length - 1]];
  for (const w of edgeWords) {
    if (!w) continue;
    const dur = w.end - w.start;
    if (countGraphemes(w.word) >= 2 && dur < 0.045) return true;
  }
  if (clipBounds) {
    const first = words[0];
    const last = words[words.length - 1];
    if (first && first.start <= clipBounds.startTime + 0.008 && first.end - first.start < 0.08 && countGraphemes(first.word) >= 3) {
      return true;
    }
    if (last && last.end >= clipBounds.endTime - 0.008 && last.end - last.start < 0.08 && countGraphemes(last.word) >= 3) {
      return true;
    }
  }
  return false;
}

export function estimateCueSpeechMetrics(
  cue: Pick<PipelineCue, 'startSec' | 'endSec' | 'sourceText' | 'khmerText' | 'words' | 'asrConfidence'>,
  prevEndSec: number | null,
  nextStartSec: number | null,
  clipBounds?: { startTime: number; endTime: number },
  minConfidence = 0.45
): CueSpeechMetrics {
  const duration = Math.max(0.05, cue.endSec - cue.startSec);
  const activeText = (cue.khmerText?.trim() ? cue.khmerText : cue.sourceText) || '';
  const chars = countGraphemes(activeText);
  const wordsCount = countSpokenWords(activeText, cue.words);
  const speakingRateCps = Number((chars / duration).toFixed(2));
  const speakingRateWpm = Math.round((wordsCount / duration) * 60);
  const pauseBeforeSec = Number(Math.max(0, cue.startSec - (prevEndSec ?? cue.startSec)).toFixed(3));
  const pauseAfterSec = nextStartSec !== null ? Number(Math.max(0, nextStartSec - cue.endSec).toFixed(3)) : null;

  let maxWordGapSec = 0;
  if (cue.words && cue.words.length > 1) {
    for (let i = 1; i < cue.words.length; i++) {
      maxWordGapSec = Math.max(maxWordGapSec, cue.words[i].start - cue.words[i - 1].end);
    }
  }

  const clippedWords = hasClippedWords(cue.startSec, cue.endSec, cue.words, clipBounds);
  const lowConfidence = typeof cue.asrConfidence === 'number' && cue.asrConfidence < minConfidence;

  return {
    speakingRateCps,
    speakingRateWpm,
    pauseBeforeSec,
    pauseAfterSec,
    maxWordGapSec: Number(maxWordGapSec.toFixed(3)),
    clippedWords,
    lowConfidence,
  };
}

export interface PipelineEnrichmentSummary {
  totalCues: number;
  averageCps: number;
  averageWpm: number;
  averagePauseSec: number;
  lowConfidenceCount: number;
  clippedWordCount: number;
  characters: DetectedSpeakerInfo[];
  speakerVoices: Record<string, string>;
  qcIssues: CaptionQcIssue[];
}

export interface EnrichCuesOptions {
  targetLanguage?: TtsLanguage;
  provider?: TtsProviderId;
  defaultVoiceId?: string;
  existingCharacters?: DetectedSpeakerInfo[];
  existingSpeakerVoices?: Record<string, string>;
  existingProfiles?: Record<string, SpeakerVoiceProfile>;
  minConfidence?: number;
  maxCps?: number;
  clipBoundsById?: Map<string, { startTime: number; endTime: number }>;
}

/**
 * Runs the post-transcription enrichment pass over `cues`:
 * 1) Consolidates character clusters & detected genders (`SPEAKER_01`, `SPEAKER_02`, …).
 * 2) Pre-maps default Khmer/target TTS neural voices and VoxCPM2 speaker profiles.
 * 3) Estimates speaking rate (CPS/WPM) and pauses between & within cues.
 * 4) Flags low-confidence, clipped-word, CPS, duration, overlap, and Khmer syllable line-break QC issues.
 */
export function enrichPipelineCues(
  cues: PipelineCue[],
  options: EnrichCuesOptions = {}
): {
  cues: PipelineCue[];
  characters: DetectedSpeakerInfo[];
  speakerVoices: Record<string, string>;
  speakerProfiles: Record<string, SpeakerVoiceProfile>;
  summary: PipelineEnrichmentSummary;
} {
  const ordered = [...cues].sort((a, b) => a.startSec - b.startSec);
  const lang = options.targetLanguage ?? 'km';
  const provider: TtsProviderId = options.provider ?? 'edge_tts';
  const minConfidence = options.minConfidence ?? 0.45;

  // 1) Consolidate character list from worker characters + cue-level speakerId/gender metadata
  const charMap = new Map<string, DetectedSpeakerInfo>();
  for (const ch of options.existingCharacters ?? []) {
    if (ch.speakerId) charMap.set(ch.speakerId, { ...ch });
  }
  for (const cue of ordered) {
    if (!cue.speakerId) continue;
    const prev = charMap.get(cue.speakerId);
    if (prev) {
      prev.segmentCount = (prev.segmentCount ?? 0) + 1;
      if (prev.gender === 'unknown' && cue.gender && cue.gender !== 'unknown') {
        prev.gender = cue.gender;
        prev.confidence = cue.genderConfidence ?? prev.confidence;
      }
    } else {
      const g: DetectedGender = cue.gender ?? 'unknown';
      charMap.set(cue.speakerId, {
        speakerId: cue.speakerId,
        gender: g,
        confidence: cue.genderConfidence ?? (g === 'unknown' ? 0 : 0.7),
        pitchHz: cue.pitchHz ?? null,
        voiceSlot: cue.speaker ?? slotForGender(g) ?? null,
        segmentCount: 1,
      });
    }
  }
  const characters = [...charMap.values()].sort((a, b) => a.speakerId.localeCompare(b.speakerId));

  // 2) Pre-map default Khmer / target TTS voices and speaker profiles per character
  const speakerVoices: Record<string, string> = { ...(options.existingSpeakerVoices ?? {}) };
  const speakerProfiles: Record<string, SpeakerVoiceProfile> = { ...(options.existingProfiles ?? {}) };
  const genderRank: Record<string, number> = { male: 0, female: 0, child: 0 };

  for (const ch of characters) {
    const rank = genderRank[ch.gender] ?? 0;
    if (ch.gender in genderRank) genderRank[ch.gender] = rank + 1;
    if (!ch.voiceSlot && ch.gender !== 'unknown') {
      ch.voiceSlot = slotForGender(ch.gender, rank) ?? null;
    }
    const mapped = defaultVoiceForGender(ch.gender === 'unknown' ? 'male' : ch.gender, lang, rank);
    if (!speakerVoices[ch.speakerId] && ch.gender !== 'unknown') {
      speakerVoices[ch.speakerId] = mapped.voiceId;
    }
    if (!speakerProfiles[ch.speakerId] && ch.gender !== 'unknown') {
      speakerProfiles[ch.speakerId] = {
        provider,
        voiceId: speakerVoices[ch.speakerId] || mapped.voiceId,
        mode: provider.startsWith('voxcpm2') ? 'design' : 'preset',
        designPrompt: provider.startsWith('voxcpm2') ? mapped.designPrompt : undefined,
        gender: ch.gender,
        genderConfidence: ch.confidence,
        pitchHz: ch.pitchHz,
      };
    }
  }

  // 3) Enrich each cue with speaking rate, pauses, voice mapping, and clip representation for QC
  const fallbackVoice = options.defaultVoiceId ?? defaultVoiceForGender('male', lang, 0).voiceId;
  const enriched: PipelineCue[] = ordered.map((cue, idx) => {
    const prevEnd = idx > 0 ? ordered[idx - 1].endSec : null;
    const nextStart = idx + 1 < ordered.length ? ordered[idx + 1].startSec : null;
    const bounds = cue.sourceClipId ? options.clipBoundsById?.get(cue.sourceClipId) : undefined;
    const metrics = estimateCueSpeechMetrics(cue, prevEnd, nextStart, bounds, minConfidence);
    const charInfo = cue.speakerId ? charMap.get(cue.speakerId) : undefined;
    const resolvedGender = cue.gender ?? charInfo?.gender;
    const resolvedSlot = (cue.speaker ?? (charInfo?.voiceSlot as VoiceSlot | undefined) ?? slotForGender(resolvedGender)) as
      | VoiceSlot
      | undefined;
    const assignedVoiceId =
      (cue.speakerId && speakerVoices[cue.speakerId]) ||
      (resolvedGender && resolvedGender !== 'unknown' ? defaultVoiceForGender(resolvedGender, lang, 0).voiceId : fallbackVoice);

    return {
      ...cue,
      gender: resolvedGender,
      speaker: resolvedSlot,
      assignedVoiceId,
      speakingRateCps: metrics.speakingRateCps,
      speakingRateWpm: metrics.speakingRateWpm,
      pauseBeforeSec: metrics.pauseBeforeSec,
      pauseAfterSec: metrics.pauseAfterSec ?? undefined,
      clippedWords: metrics.clippedWords,
      lowConfidence: metrics.lowConfidence || cue.lowConfidence,
    };
  });

  // 4) Run full Caption QC inspection (including low-confidence & clipped-word checks)
  const qcClips: TimelineClipState[] = enriched.map((cue) => ({
    id: cue.cueId,
    trackId: 'text-1',
    type: 'text',
    src: '',
    name: cue.khmerText?.trim() ? cue.khmerText : cue.sourceText,
    secondaryText: cue.khmerText?.trim() && cue.sourceText && cue.sourceText !== cue.khmerText ? cue.sourceText : undefined,
    startTime: cue.startSec,
    duration: Math.max(0.05, cue.endSec - cue.startSec),
    inPoint: 0,
    outPoint: Math.max(0.05, cue.endSec - cue.startSec),
    transform: { x: 0, y: 380, scale: 1, rotation: 0, opacity: 1 },
    color: '#B85D19',
    captionWords: cue.words,
    speakerId: cue.speakerId,
    detectedGender: cue.gender,
    genderConfidence: cue.genderConfidence,
    asrConfidence: cue.lowConfidence && cue.asrConfidence === undefined ? minConfidence - 0.05 : cue.asrConfidence,
  }));

  const qcIssues = inspectCaptionQc(qcClips, { minConfidence, maxCps: options.maxCps });
  const issuesByCue = new Map<string, CaptionQcIssue[]>();
  for (const issue of qcIssues) {
    const list = issuesByCue.get(issue.clipId) ?? [];
    list.push(issue);
    issuesByCue.set(issue.clipId, list);
  }
  // Ensure clippedWords detected via source clip bounds are also reflected in issues
  for (const cue of enriched) {
    const list = issuesByCue.get(cue.cueId) ?? [];
    if (cue.clippedWords && !list.some((i) => i.code === 'clipped-words')) {
      const label = (cue.khmerText || cue.sourceText).slice(0, 24);
      const added: CaptionQcIssue = {
        clipId: cue.cueId,
        code: 'clipped-words',
        message: `${label}: word timing is clipped at caption boundary.`,
        severity: 'warning',
      };
      list.push(added);
      qcIssues.push(added);
      issuesByCue.set(cue.cueId, list);
    }
  }

  const finalCues = enriched.map((cue) => ({
    ...cue,
    qcIssues: issuesByCue.get(cue.cueId),
  }));

  const pauses = finalCues
    .map((c) => c.pauseAfterSec)
    .filter((p): p is number => typeof p === 'number' && Number.isFinite(p));
  const avgCps = finalCues.length
    ? Number((finalCues.reduce((acc, c) => acc + (c.speakingRateCps ?? 0), 0) / finalCues.length).toFixed(1))
    : 0;
  const avgWpm = finalCues.length
    ? Math.round(finalCues.reduce((acc, c) => acc + (c.speakingRateWpm ?? 0), 0) / finalCues.length)
    : 0;
  const avgPause = pauses.length ? Number((pauses.reduce((a, b) => a + b, 0) / pauses.length).toFixed(2)) : 0;

  return {
    cues: finalCues,
    characters,
    speakerVoices,
    speakerProfiles,
    summary: {
      totalCues: finalCues.length,
      averageCps: avgCps,
      averageWpm: avgWpm,
      averagePauseSec: avgPause,
      lowConfidenceCount: finalCues.filter((c) => c.lowConfidence).length,
      clippedWordCount: finalCues.filter((c) => c.clippedWords).length,
      characters,
      speakerVoices,
      qcIssues,
    },
  };
}
