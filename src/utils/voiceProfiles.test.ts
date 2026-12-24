import { beforeEach, describe, expect, it } from 'vitest';
import { useDubStore } from '../store/useDubStore';
import { useTranslatorStore } from '../store/useTranslatorStore';
import { slotForGender, slotVoices, VOICE_SLOTS, withNextStart } from './voiceProfiles';

describe('voiceProfiles & speaker/gender store writeback', () => {
  beforeEach(() => {
    useTranslatorStore.setState({
      segments: [
        { index: 1, startSec: 0, endSec: 2, originalText: 'Hello', khmerText: 'សួស្តី', status: 'Translated', audioPath: '/old1.wav' },
        { index: 2, startSec: 3, endSec: 5, originalText: 'Hi', khmerText: 'ជម្រាបសួរ', status: 'Translated', audioPath: '/old2.wav' },
        { index: 3, startSec: 6, endSec: 8, originalText: 'Again', khmerText: 'ម្ដងទៀត', status: 'Translated', audioPath: '/old3.wav' },
      ],
      characters: [],
      settings: { ...useTranslatorStore.getState().settings, characterOverrides: undefined },
    });
    useDubStore.setState({ settings: {}, detectedSpeakers: {}, failed: {}, progress: null, cancelled: false });
  });

  it('gives each line the start of the line after it, also when only some are voiced again', () => {
    const all = [{ index: 1, startSec: 0 }, { index: 2, startSec: 3 }, { index: 3, startSec: 9 }];
    expect(withNextStart([all[1], all[2]], all).map((l) => l.nextStartSec)).toEqual([9, undefined]);
  });

  it('includes male, female, child, male2, and female2 voice slots', () => {
    expect(VOICE_SLOTS.map((s) => s.id)).toEqual(['male', 'female', 'child', 'male2', 'female2']);
    expect(slotForGender('child')).toBe('child');
    const edgeVoices = slotVoices('edge_tts');
    expect(edgeVoices.male.voice).toBe('km-KH-PisethNeural');
    expect(edgeVoices.female.voice).toBe('km-KH-SreymomNeural');
    expect(edgeVoices.child).toMatchObject({ voice: 'km-KH-SreymomNeural', pitch: '+24Hz' });
  });

  it('writes detected speaker clusters & gender to TranslatorStore and supports line + character manual overrides', () => {
    const store = useTranslatorStore.getState();
    store.applySpeakers(
      [
        { index: 1, speakerId: 'SPEAKER_01', speaker: 'male', gender: 'male', genderConfidence: 0.91, pitchHz: 120 },
        { index: 2, speakerId: 'SPEAKER_02', speaker: 'female', gender: 'female', genderConfidence: 0.88, pitchHz: 215 },
        { index: 3, speakerId: 'SPEAKER_01', speaker: 'male', gender: 'male', genderConfidence: 0.89, pitchHz: 122 },
      ],
      [
        { speakerId: 'SPEAKER_01', gender: 'male', confidence: 0.9, pitchHz: 121, voiceSlot: 'male', segmentCount: 2 },
        { speakerId: 'SPEAKER_02', gender: 'female', confidence: 0.88, pitchHz: 215, voiceSlot: 'female', segmentCount: 1 },
      ]
    );

    expect(useTranslatorStore.getState().segments.map((s) => [s.speakerId, s.gender, s.speaker])).toEqual([
      ['SPEAKER_01', 'male', 'male'],
      ['SPEAKER_02', 'female', 'female'],
      ['SPEAKER_01', 'male', 'male'],
    ]);

    // Manual override on character SPEAKER_01 -> 'child' updates BOTH SPEAKER_01 lines (1 & 3) and clears stale audioPath
    useTranslatorStore.getState().overrideCharacter('SPEAKER_01', { gender: 'child', label: 'Little Brother' });
    const afterCharOverride = useTranslatorStore.getState().segments;
    expect(afterCharOverride[0]).toMatchObject({ speakerId: 'SPEAKER_01', gender: 'child', speaker: 'child', audioPath: null });
    expect(afterCharOverride[2]).toMatchObject({ speakerId: 'SPEAKER_01', gender: 'child', speaker: 'child', audioPath: null });
    expect(afterCharOverride[1]).toMatchObject({ speakerId: 'SPEAKER_02', gender: 'female', speaker: 'female', audioPath: '/old2.wav' });

    // Manual override on single line #2 -> 'male2' locks speakerOverride so non-forced re-detection does not overwrite it
    useTranslatorStore.getState().setSegmentSpeakerMeta(2, { speaker: 'male2' });
    expect(useTranslatorStore.getState().segments[1]).toMatchObject({ speaker: 'male2', gender: 'male', speakerOverride: true, audioPath: null });

    useTranslatorStore.getState().applySpeakers([
      { index: 2, speakerId: 'SPEAKER_02', speaker: 'female', gender: 'female', genderConfidence: 0.75, pitchHz: 210 },
    ]);
    expect(useTranslatorStore.getState().segments[1].speaker).toBe('male2');
  });

  it('auto-maps detected speaker genders in DubStore and preserves manual gender overrides', () => {
    const proj = 'proj-khmer-1';
    useDubStore.getState().applyDetectedSpeakers(
      proj,
      [
        { speakerId: 'SPEAKER_01', gender: 'male', confidence: 0.92, segmentCount: 4 },
        { speakerId: 'SPEAKER_02', gender: 'female', confidence: 0.87, segmentCount: 3 },
      ],
      'km'
    );
    expect(useDubStore.getState().settings[proj].speakerVoices).toEqual({
      SPEAKER_01: 'km-KH-PisethNeural',
      SPEAKER_02: 'km-KH-SreymomNeural',
    });

    // User manually overrides SPEAKER_01 from male -> female
    useDubStore.getState().overrideSpeakerGender(proj, 'SPEAKER_01', { gender: 'female' });
    expect(useDubStore.getState().settings[proj].speakerVoices.SPEAKER_01).toBe('km-KH-SreymomNeural');
    expect(useDubStore.getState().detectedSpeakers[proj].SPEAKER_01.manualOverride).toBe(true);

    // Subsequent automatic detection must NOT overwrite user's manual override on SPEAKER_01
    useDubStore.getState().applyDetectedSpeakers(
      proj,
      [{ speakerId: 'SPEAKER_01', gender: 'male', confidence: 0.95, segmentCount: 5 }],
      'km'
    );
    expect(useDubStore.getState().settings[proj].speakerVoices.SPEAKER_01).toBe('km-KH-SreymomNeural');
    expect(useDubStore.getState().detectedSpeakers[proj].SPEAKER_01.gender).toBe('female');
  });
});
