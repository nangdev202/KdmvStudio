/** Tracks whether each voiceover clip still matches its subtitle, and lines them up again without re-speaking them. */
import type { SpeakerVoiceProfile, TtsLanguage } from '../types/audioGen';
import type { CaptionWord, TimelineClipState } from '../types/editor';
import { keptVoiceEnds, DEFAULT_SPEAKER } from './dubbing';
import { clampNaturalSpeed, cueSignature, NATURAL_SPEED, planSubtitleAudioTrack, voiceoverClipId, type DurationFitMode } from './subtitleAudio';

/** The choices in the Voiceover panel that shape what is spoken and how it is fitted. */
export interface DubSettings {
  textSource: 'primary' | 'secondary';
  language: TtsLanguage;
  voiceId: string;
  speakerVoices: Record<string, string>;
  speed: number;
  pitch: number;
  fitMode: DurationFitMode;
  minSpeed: number;
  maxSpeed: number;
}

export const DEFAULT_DUB_SETTINGS: DubSettings = {
  textSource: 'primary',
  language: 'km',
  voiceId: 'km-KH-PisethNeural',
  speakerVoices: {},
  speed: 1,
  pitch: 0,
  fitMode: 'tempo-stretch',
  minSpeed: NATURAL_SPEED.min,
  maxSpeed: NATURAL_SPEED.max,
};

/** Kept on a voiceover clip: what it was made with. */
export interface VoiceRecipe {
  settings: DubSettings;
  /** Length of the cue it was fitted to. */
  targetMs: number;
  /** Length of the spoken audio before any fitting. */
  sourceSec: number;
  /** Set when a run chose its own provider over the app's: both, as they were. */
  provider?: { used: string; app: string };
}

/** `content`: the words or voice changed, so it has to be spoken again. `timing`: the audio is right but misplaced. */
export type SyncState = 'content' | 'timing';

export interface VoiceContext {
  settings: DubSettings;
  profiles: Record<string, SpeakerVoiceProfile>;
  provider: string;
  /** The app's provider, when `provider` overrides it for one run. */
  appProvider?: string;
}

export const spokenText = (cue: TimelineClipState, source: DubSettings['textSource']) =>
  (source === 'secondary' ? cue.secondaryText || cue.name : cue.name)
    // a line break inside Khmer text is layout, not a pause
    .replace(/([\u1780-\u17FF])\r?\n(?=[\u1780-\u17FF])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

export const voiceFor = (cue: TimelineClipState, settings: DubSettings) =>
  (cue.speakerId && settings.speakerVoices[cue.speakerId]) || settings.voiceId;

/** FNV-1a: short, stable between runs, and enough to notice a change. */
function fingerprint(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** Differences in less than 10 ms are rounding, not edits. */
export const targetMs = (seconds: number) => Math.round(seconds * 100) * 10;

export function cueHash(cue: { text: string; voiceProfileId: string; fitMode: DurationFitMode; targetDurationMs: number }): string {
  // a zero-width space marks a Khmer word break; it does not change what is said
  const text = cue.text.normalize('NFC').replace(/\u200B/g, '').replace(/\s+/g, ' ').trim();
  return `h1:${fingerprint(JSON.stringify([text, cue.voiceProfileId, cue.fitMode, cue.targetDurationMs]))}`;
}

function voiceItem(cue: TimelineClipState, { settings, profiles, provider }: VoiceContext) {
  const profile = profiles[cue.speakerId ?? DEFAULT_SPEAKER];
  return {
    text: spokenText(cue, settings.textSource),
    voiceId: profile?.voiceId || voiceFor(cue, settings),
    language: settings.language,
    provider: provider as never,
    speed: settings.speed,
    pitchSemitones: settings.pitch,
    // the profile a first generation creates is a plain preset one, which sounds the same as none
    voiceProfile: profile && profile.mode !== 'preset' ? profile : undefined,
  };
}

/** Stands for everything about the voice that changes how a line sounds. */
export const voiceProfileId = (cue: TimelineClipState, context: VoiceContext) =>
  fingerprint(cueSignature({ ...voiceItem(cue, context), text: '' }));

const hashOf = (cue: TimelineClipState, context: VoiceContext, fitMode: DurationFitMode, ms: number) =>
  cueHash({ text: spokenText(cue, context.settings.textSource), voiceProfileId: voiceProfileId(cue, context), fitMode, targetDurationMs: ms });

const movedAway = (cue: TimelineClipState, voice: TimelineClipState) =>
  voice.startTime < cue.startTime - 0.05 || voice.startTime > cue.startTime + cue.duration;

export function syncState(cue: TimelineClipState, voice: TimelineClipState, context: VoiceContext): SyncState | undefined {
  const made = voice.voiceRecipe;
  // a line voiced with a run's own provider stays in sync until the app's provider is changed
  if (made?.provider && made.provider.app === context.provider) context = { ...context, provider: made.provider.used };
  if (made) {
    if (hashOf(cue, context, made.settings.fitMode, made.targetMs) !== voice.voiceSignature) return 'content';
    if (targetMs(cue.duration) !== made.targetMs || context.settings.fitMode !== made.settings.fitMode) return 'timing';
  } else if (voice.voiceSignature && voice.voiceSignature !== cueSignature(voiceItem(cue, context))) {
    // saved before recipes were kept
    return 'content';
  }
  return movedAway(cue, voice) ? 'timing' : undefined;
}

/** The lines whose voiceover is out of date, by subtitle id. Lines without a voiceover are not. */
export function outOfSync(captions: TimelineClipState[], clips: TimelineClipState[], context: VoiceContext): Map<string, SyncState> {
  const byId = new Map(clips.map((c) => [c.id, c]));
  const found = new Map<string, SyncState>();
  for (const cue of captions) {
    const voice = byId.get(voiceoverClipId(cue.id));
    const state = voice && syncState(cue, voice, context);
    if (state) found.set(cue.id, state);
  }
  return found;
}

/** Records on freshly made voiceover clips what they were made from. */
export function stampVoiceClips(
  made: TimelineClipState[],
  cues: TimelineClipState[],
  sourceSeconds: ReadonlyMap<string, number>,
  context: VoiceContext
): TimelineClipState[] {
  const byId = new Map(cues.map((c) => [voiceoverClipId(c.id), c]));
  return made.map((voice) => {
    const cue = byId.get(voice.id);
    if (!cue) return voice;
    const ms = targetMs(cue.duration);
    return {
      ...voice,
      voiceSignature: hashOf(cue, context, context.settings.fitMode, ms),
      voiceRecipe: {
        settings: context.settings,
        targetMs: ms,
        sourceSec: sourceSeconds.get(cue.id) ?? voice.outPoint,
        ...(context.appProvider && context.appProvider !== context.provider ? { provider: { used: context.provider, app: context.appProvider } } : {}),
      },
    };
  });
}

/** A dubbed line may run this far into the pause after it, and be spoken this much faster to stay on time. */
const SPILL_SECONDS = 2;
const CATCH_UP_SPEED = 1.4;

/**
 * Places each line's audio and caption so that neither overlaps the next. A voice longer than its line first uses
 * the pause before the next one, then is spoken faster; what still does not fit pushes the lines after it later.
 */
export function fitCues(
  cues: Array<{ id: string; start: number; end: number; seconds: number }>,
  taken: Array<{ start: number; end: number }> = []
) {
  const ordered = [...cues].sort((a, b) => a.start - b.start);
  const busy = [...taken].sort((a, b) => a.start - b.start);
  const placed = new Map<string, { start: number; duration: number; speed: number; captionDuration: number }>();
  let free = 0;
  ordered.forEach((cue, i) => {
    const next = ordered[i + 1]?.start ?? Infinity;
    const captionEnd = Math.min(cue.end, next);
    const slotEnd = Math.min(next, cue.end + SPILL_SECONDS);
    const at = (start: number) => {
      const room = Math.max(0.1, slotEnd - start);
      const wanted = cue.seconds > room ? cue.seconds / room : Math.min(1, cue.seconds / Math.max(0.1, cue.end - cue.start));
      const speed = Number((wanted > 1 ? Math.min(CATCH_UP_SPEED, wanted) : clampNaturalSpeed(wanted)).toFixed(3));
      const duration = cue.seconds / speed;
      return { start, duration, speed, captionDuration: Math.max(duration, captionEnd - start) };
    };
    let place = at(Math.max(cue.start, free));
    for (const other of busy) {
      if (other.start < place.start + place.captionDuration - 1e-6 && other.end > place.start + 1e-6) place = at(other.end);
    }
    placed.set(cue.id, place);
    free = place.start + place.captionDuration;
  });
  return placed;
}

/** Word timings follow their voiceover. Timings that were not taken from it are left alone. */
function moveWords(words: CaptionWord[] | undefined, from: TimelineClipState, to: { startTime: number; duration: number; speed?: number }) {
  if (!words?.length || words.some((w) => w.start < from.startTime - 0.05 || w.end > from.startTime + from.duration + 0.05)) return words;
  const at = (t: number) =>
    Number(Math.min(to.startTime + to.duration, to.startTime + ((t - from.startTime) * (from.speed ?? 1)) / (to.speed ?? 1)).toFixed(3));
  return words.map((w) => ({ word: w.word, start: at(w.start), end: at(w.end) }));
}

const shiftWords = (words: CaptionWord[] | undefined, by: number) => words?.map((w) => ({ word: w.word, start: w.start + by, end: w.end + by }));

export interface RealignOptions extends VoiceContext {
  /** Lines the user chose; others are only touched when a ripple moves them. */
  ids: ReadonlySet<string>;
  /**
   * `fit`: subtitles stay put and each voiceover is fitted to its cue again.
   * `ripple`: each voiceover plays at natural speed, its cue takes its length, and later cues move to make room.
   */
  mode: 'fit' | 'ripple';
}

export interface Realignment {
  /** Changes by clip id, for subtitles and voiceovers. */
  patches: Map<string, Partial<TimelineClipState>>;
  /** How many voiceovers were fitted again. */
  aligned: number;
}

/**
 * Places existing voiceover audio against its cues again. Nothing is spoken: a line whose words or voice
 * changed is left to be regenerated.
 */
export function realign(captions: TimelineClipState[], clips: TimelineClipState[], options: RealignOptions): Realignment {
  const byId = new Map(clips.map((c) => [c.id, c]));
  const cues = [...captions].sort((a, b) => a.startTime - b.startTime);
  const patches = new Map<string, Partial<TimelineClipState>>();
  const overruns = (cue: TimelineClipState, voice: TimelineClipState) => voice.startTime + voice.duration > cue.startTime + cue.duration + 0.05;
  const targets = new Map<string, TimelineClipState>();
  for (const cue of cues) {
    const voice = byId.get(voiceoverClipId(cue.id));
    if (!voice || !options.ids.has(cue.id)) continue;
    const state = syncState(cue, voice, options);
    if (state === 'content') continue;
    if (state === 'timing' || overruns(cue, voice)) targets.set(cue.id, voice);
  }
  if (!targets.size) return { patches, aligned: 0 };

  const sourceOf = (voice: TimelineClipState) => voice.voiceRecipe?.sourceSec ?? voice.outPoint;
  const restamp = (cue: TimelineClipState, voice: TimelineClipState, seconds: number) => {
    const ms = targetMs(seconds);
    return {
      voiceSignature: hashOf(cue, options, options.settings.fitMode, ms),
      voiceRecipe: { settings: { ...(voice.voiceRecipe?.settings ?? options.settings), fitMode: options.settings.fitMode }, targetMs: ms, sourceSec: sourceOf(voice) },
    };
  };

  if (options.mode === 'fit') {
    const results = [...targets].map(([clipId, voice]) => ({ clipId, ok: true, filePath: voice.src, durationSec: sourceOf(voice) }));
    const planned = planSubtitleAudioTrack(captions, results, {
      trackId: '',
      syncMode: 'match-timestamps',
      fitMode: options.settings.fitMode,
      minSpeed: options.settings.minSpeed,
      maxSpeed: options.settings.maxSpeed,
      keptEnds: keptVoiceEnds(clips, new Set(targets.keys())),
    });
    for (const fitted of planned.audioClips) {
      const cue = cues.find((c) => voiceoverClipId(c.id) === fitted.id)!;
      const voice = targets.get(cue.id)!;
      const place = { startTime: fitted.startTime, duration: fitted.duration, speed: fitted.speed };
      patches.set(voice.id, { ...place, inPoint: 0, outPoint: fitted.outPoint, fadeOut: fitted.fadeOut, ...restamp(cue, voice, cue.duration) });
      if (cue.captionWords) patches.set(cue.id, { captionWords: moveWords(cue.captionWords, voice, place) });
    }
    return { patches, aligned: planned.audioClips.length };
  }

  let offset = 0;
  let rippled = false;
  for (const cue of cues) {
    const startTime = Math.max(0, cue.startTime + offset);
    const voice = targets.get(cue.id);
    if (voice) {
      const duration = sourceOf(voice);
      const place = { startTime, duration, speed: undefined };
      const resized = { ...cue, startTime, duration };
      patches.set(cue.id, { startTime, duration, outPoint: duration, captionWords: moveWords(cue.captionWords, voice, place) });
      patches.set(voice.id, { ...place, inPoint: 0, outPoint: duration, fadeOut: undefined, ...restamp(resized, voice, duration) });
      offset += duration - cue.duration;
      rippled = true;
    } else if (rippled) {
      if (Math.abs(offset) > 1e-6) patches.set(cue.id, { startTime, captionWords: shiftWords(cue.captionWords, offset) });
      // back onto its cue: it may have been pushed late by the line that has just been given room
      const other = byId.get(voiceoverClipId(cue.id));
      if (other && Math.abs(other.startTime - startTime) > 1e-6) patches.set(other.id, { startTime });
    }
  }
  return { patches, aligned: targets.size };
}
