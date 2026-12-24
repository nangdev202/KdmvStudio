/**
 * Works out the whole timeline after a pipeline run without touching it. If anything is wrong this throws,
 * and the caller has changed nothing.
 */
import type { TimelineTrack } from '../store/useTimelineStore';
import type { PipelineCue, PipelineDucking } from '../types/autoPipeline';
import type { TimelineClipState } from '../types/editor';
import type { AutoDuckingSettings } from '../types/timeline';
import { unmarkedMusicIds } from './audioDucking';
import { applyPreset, captionPresets } from './captionPresets';
import { fitCues, stampVoiceClips, type VoiceContext } from './cueTiming';
import { segmentKhmerWords } from './khmerCaptions';
import { voiceoverClipId } from './subtitleAudio';

export interface PipelineInsert {
  cues: PipelineCue[];
  context: VoiceContext;
  ducking: PipelineDucking;
}

export function planPipelineTimeline(
  state: { tracks: TimelineTrack[]; clips: TimelineClipState[] },
  { cues, context, ducking }: PipelineInsert,
  newId: () => string = () => crypto.randomUUID()
) {
  if (!cues.length) throw new Error('There is nothing to insert.');
  if (new Set(cues.map((c) => c.cueId)).size !== cues.length) throw new Error('Cue ids must be unique.');
  for (const cue of cues) {
    if (!cue.wavPath || !(cue.durationSec! > 0)) throw new Error(`"${cue.khmerText.slice(0, 24)}" has no audio.`);
    if (!cue.khmerText.trim()) throw new Error('A cue has no Khmer text.');
  }

  const tracks = [...state.tracks];
  const locked = (id: string) => Boolean(tracks.find((t) => t.id === id)?.locked);
  const track = (type: 'text' | 'audio', name: string) => {
    const found = tracks.find((t) => t.type === type && t.name === name);
    if (found?.locked) throw new Error(`Unlock the ${name} track first.`);
    if (found) return found.id;
    const made = { id: newId(), type, name } as TimelineTrack;
    tracks.push(made);
    return made.id;
  };
  const existing = new Map(state.clips.map((c) => [c.id, c]));
  const captionTrack = cues.map((c) => existing.get(c.cueId)?.trackId).find(Boolean) ?? track('text', 'Captions');
  const voTrack = track('audio', 'VO');
  const replaced = new Set(cues.flatMap((c) => [c.cueId, voiceoverClipId(c.cueId)]));
  if (state.clips.some((c) => replaced.has(c.id) && locked(c.trackId))) throw new Error('Unlock the caption and VO tracks first.');
  const kept = state.clips.filter((c) => !replaced.has(c.id));

  const places = fitCues(
    cues.map((c) => ({ id: c.cueId, start: c.startSec, end: c.endSec, seconds: c.durationSec! })),
    kept.filter((c) => c.trackId === voTrack || c.trackId === captionTrack).map((c) => ({ start: c.startTime, end: c.startTime + c.duration }))
  );

  const captions = cues.map((cue) => {
    const place = places.get(cue.cueId)!;
    const before = existing.get(cue.cueId);
    const base: TimelineClipState = before ?? {
      id: cue.cueId,
      trackId: captionTrack,
      type: 'text',
      src: '',
      name: cue.khmerText,
      startTime: place.start,
      duration: place.captionDuration,
      inPoint: 0,
      outPoint: place.captionDuration,
      transform: { x: 0, y: 380, scale: 1, rotation: 0, opacity: 1 },
      color: '#B85D19',
    };
    const styled = before ?? applyPreset(base, captionPresets[0]);
    const preserveHeardWords =
      cue.words &&
      cue.words.length > 1 &&
      cue.sourceText.trim() === cue.khmerText.trim() &&
      cue.endSec > cue.startSec;
    const scaledWords = preserveHeardWords
      ? cue.words!.map((w) => {
          const ratioStart = Math.max(0, Math.min(1, (w.start - cue.startSec) / (cue.endSec - cue.startSec)));
          const ratioEnd = Math.max(ratioStart, Math.min(1, (w.end - cue.startSec) / (cue.endSec - cue.startSec)));
          return {
            word: w.word,
            start: Number((place.start + ratioStart * place.duration).toFixed(3)),
            end: Number(Math.max(place.start + ratioStart * place.duration + 0.02, place.start + ratioEnd * place.duration).toFixed(3)),
          };
        })
      : segmentKhmerWords(cue.khmerText, place.start, place.start + place.duration);
    return {
      ...styled,
      trackId: captionTrack,
      name: cue.khmerText,
      secondaryText: cue.sourceText && cue.sourceText !== cue.khmerText ? cue.sourceText : styled.secondaryText,
      startTime: place.start,
      duration: place.captionDuration,
      outPoint: styled.inPoint + place.captionDuration,
      captionLanguage: 'km' as const,
      captionWords: scaledWords,
      speakerId: cue.speakerId,
      detectedGender: cue.gender,
      genderConfidence: cue.genderConfidence,
      speakerPitchHz: cue.pitchHz,
      asrConfidence: cue.asrConfidence,
      groupId: cue.groupId,
    };
  });

  const voiceovers = stampVoiceClips(
    cues.map((cue) => {
      const place = places.get(cue.cueId)!;
      return {
        id: voiceoverClipId(cue.cueId),
        cueId: cue.cueId,
        groupId: cue.groupId,
        trackId: voTrack,
        type: 'audio' as const,
        src: cue.wavPath!,
        name: `VO: ${cue.khmerText.replace(/\s+/g, ' ').slice(0, 28)}`,
        startTime: place.start,
        duration: place.duration,
        inPoint: 0,
        outPoint: cue.durationSec!,
        speed: place.speed === 1 ? undefined : place.speed,
        transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
        color: '#2F6F4E',
        audioRole: 'dialogue' as const,
      };
    }),
    captions,
    new Map(cues.map((c) => [c.cueId, c.durationSec!])),
    context
  );

  const music = new Set(unmarkedMusicIds(tracks, kept));
  const autoDucking: AutoDuckingSettings = {
    enabled: true,
    duckDb: ducking.duckMusicDb,
    attackMs: ducking.attackMs,
    releaseMs: ducking.releaseMs,
    targetRole: 'music',
  };
  return {
    tracks,
    clips: [...kept.map((c) => (music.has(c.id) ? { ...c, audioRole: 'music' as const } : c)), ...captions, ...voiceovers],
    autoDucking,
  };
}
