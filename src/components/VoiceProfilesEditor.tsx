import { useMemo, useState } from 'react';
import { tr } from '../i18n';
import { useTranslatorStore } from '../store/useTranslatorStore';
import type { CloneBackend, DetectedGender } from '../types/audioGen';
import { profileOf, slotForGender, VOICE_SLOTS, type VoiceSlot } from '../utils/voiceProfiles';
import { useProjectStore } from '../store/useProjectStore';
import { characterRefs } from '../utils/characterVoices';
import { VoiceModels } from './VoiceModels';
import { useVoiceLibraryStore } from '../store/useVoiceLibraryStore';
import { usable } from '../utils/voiceModels';

const GENDERS: Array<{ id: DetectedGender; label: string }> = [
  { id: 'male', label: 'Male' },
  { id: 'female', label: 'Female' },
  { id: 'child', label: 'Child' },
  { id: 'unknown', label: 'Unknown' },
];

/** Detected character (`CHAR_01`, `CHAR_02`, …) overrides + per-profile voice design & cloning controls. */
export function VoiceProfilesEditor({ disabled, onCheckClips, onCreateModels }: { disabled: boolean; onCheckClips: () => void; onCreateModels: () => void }) {
  const settings = useTranslatorStore((s) => s.settings);
  const patchSettings = useTranslatorStore((s) => s.patchSettings);
  const segments = useTranslatorStore((s) => s.segments);
  const characters = useTranslatorStore((s) => s.characters);
  const overrideCharacter = useTranslatorStore((s) => s.overrideCharacter);

  const video = useTranslatorStore((s) => s.video?.filePath);
  const projectProfiles = useProjectStore((s) => s.speakerVoiceProfiles);
  const copied = characterRefs(projectProfiles, video);

  const setProjectProfile = useProjectStore((s) => s.setSpeakerVoiceProfile);
  const own = useProjectStore((s) => s.voiceModels);
  const library = useVoiceLibraryStore((s) => s.models);
  const models = Object.values({ ...library, ...own }).filter(usable);

  /** What the character's lines are spoken with now; 'mixed' when they differ. */
  const voiceValue = (speakerId: string) => {
    const values = new Set(
      segments
        .filter((s) => s.speakerId === speakerId)
        .map((s) => (s.voiceModelId ? `model:${s.voiceModelId}` : copied[speakerId] && !s.voiceOverride ? '' : s.speaker ?? ''))
    );
    return values.size > 1 ? 'mixed' : [...values][0] ?? '';
  };

  const [id, setId] = useState<VoiceSlot>('male');
  const profile = profileOf(id, settings.voiceProfiles);
  const recording = settings.voiceRefs?.[id] ?? '';
  const count = segments.filter((s) => s.speaker === id).length;
  const edge = settings.ttsProvider === 'edge_tts';

  // Aggregate detected characters from store + segment list so imported/edited speakerIds also show up
  const characterRows = useMemo(() => {
    const byId = new Map<
      string,
      {
        speakerId: string;
        gender: DetectedGender;
        confidence: number;
        pitchHz: number | null;
        slot: VoiceSlot | undefined;
        lineCount: number;
        manual: boolean;
      }
    >();

    for (const c of characters) {
      if (!c.speakerId) continue;
      const ov = settings.characterOverrides?.[c.speakerId];
      const gender = ov?.gender ?? c.gender ?? 'unknown';
      byId.set(c.speakerId, {
        speakerId: c.speakerId,
        gender,
        confidence: c.confidence ?? 0,
        pitchHz: c.pitchHz ?? null,
        slot: ov?.slot ?? (c.voiceSlot as VoiceSlot | undefined) ?? slotForGender(gender),
        lineCount: 0,
        manual: Boolean(c.manualOverride || ov),
      });
    }

    for (const seg of segments) {
      if (!seg.speakerId) continue;
      const existing = byId.get(seg.speakerId);
      if (existing) {
        existing.lineCount += 1;
      } else {
        const ov = settings.characterOverrides?.[seg.speakerId];
        const gender = ov?.gender ?? seg.gender ?? 'unknown';
        byId.set(seg.speakerId, {
          speakerId: seg.speakerId,
          gender,
          confidence: seg.genderConfidence ?? 0,
          pitchHz: seg.pitchHz ?? null,
          slot: ov?.slot ?? seg.speaker ?? slotForGender(gender),
          lineCount: 1,
          manual: Boolean(ov),
        });
      }
    }
    return [...byId.values()].sort((a, b) => a.speakerId.localeCompare(b.speakerId));
  }, [characters, segments, settings.characterOverrides]);

  const change = (patch: Partial<typeof profile>) =>
    patchSettings({ voiceProfiles: { ...settings.voiceProfiles, [id]: { ...settings.voiceProfiles?.[id], ...patch } } });
  const setRecording = (path: string) => patchSettings({ voiceRefs: { ...settings.voiceRefs, [id]: path } });
  const moveLines = (to: VoiceSlot) =>
    useTranslatorStore
      .getState()
      .applySpeakers(segments.filter((s) => s.speaker === id).map((s) => ({ index: s.index, speaker: to })), undefined, true);

  return (
    <fieldset className="vp-editor" disabled={disabled}>
      <VoiceModels disabled={disabled} onCheck={onCheckClips} onCreate={onCreateModels} />
      {characterRows.length > 0 && (
        <div className="vp-characters">
          <div className="vts-label-row">
            <span>{tr('Detected characters')}</span>
            <b>{characterRows.length}</b>
          </div>
          {characterRows.map((char) => {
            const customLabel = settings.characterOverrides?.[char.speakerId]?.label ?? '';
            const confText = char.confidence > 0 ? `${Math.round(char.confidence * 100)}%` : '';
            return (
              <div key={char.speakerId} className="vp-char-card" style={{ marginBottom: 8 }}>
                <div className="vts-label-row">
                  <span>
                    <b>{char.speakerId}</b> · {char.lineCount}{' '}
                    {char.pitchHz ? `(${char.pitchHz} Hz${confText ? `, ${confText}` : ''})` : confText ? `(${confText})` : ''}
                  </span>
                  {copied[char.speakerId] && <small className="muted">{tr('Copied voice')}</small>}
                  {char.manual && <small className="muted">{tr('Manual override')}</small>}
                </div>
                <div className="vts-secret-row" style={{ gap: 6, marginTop: 4 }}>
                  <input
                    type="text"
                    aria-label={`${char.speakerId} ${tr('Name')}`}
                    placeholder={char.speakerId}
                    value={customLabel}
                    onChange={(e) => overrideCharacter(char.speakerId, { label: e.target.value })}
                  />
                  <select
                    aria-label={`${char.speakerId} ${tr('Gender')}`}
                    value={char.gender}
                    onChange={(e) => overrideCharacter(char.speakerId, { gender: e.target.value as DetectedGender })}
                  >
                    {GENDERS.map((g) => (
                      <option key={g.id} value={g.id}>
                        {tr(g.label)}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label={`${char.speakerId} ${tr('Voice profile')}`}
                    value={voiceValue(char.speakerId)}
                    onChange={(e) => useTranslatorStore.getState().setCharacterVoice(char.speakerId, e.target.value)}
                  >
                    {voiceValue(char.speakerId) === 'mixed' && <option value="mixed" disabled>{tr('Mixed voices')}</option>}
                    <option value="">{tr(copied[char.speakerId] ? 'Character’s own voice' : 'Default voice')}</option>
                    {VOICE_SLOTS.map((s) => (
                      <option key={s.id} value={s.id}>
                        {tr(profileOf(s.id, settings.voiceProfiles).label)}
                      </option>
                    ))}
                    {models.length > 0 && (
                      <optgroup label={tr('Voice models')}>
                        {models.map((m) => <option key={m.id} value={`model:${m.id}`}>{m.name}</option>)}
                      </optgroup>
                    )}
                  </select>
                  {copied[char.speakerId] && (
                    <select
                      aria-label={`${char.speakerId} ${tr('Speak this voice with')}`}
                      value={projectProfiles[char.speakerId]?.cloneBackend ?? ''}
                      onChange={(e) =>
                        setProjectProfile(char.speakerId, { ...projectProfiles[char.speakerId], cloneBackend: (e.target.value || undefined) as CloneBackend | undefined })
                      }
                    >
                      <option value="">{tr('As set in Settings')}</option>
                      <option value="auto">{tr('Automatic')}</option>
                      <option value="voxcpm-remote">{tr('Online server')}</option>
                      <option value="local-python">{tr('This computer')}</option>
                    </select>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <label className="vts-field">
        <span>{tr('Voice profile')}</span>
        <select value={id} onChange={(e) => setId(e.target.value as VoiceSlot)}>
          {VOICE_SLOTS.map((s) => (
            <option key={s.id} value={s.id}>
              {tr(profileOf(s.id, settings.voiceProfiles).label)}
            </option>
          ))}
        </select>
      </label>
      <label className="vts-field">
        <span>{tr('Name')}</span>
        <input
          type="text"
          value={settings.voiceProfiles?.[id]?.label ?? ''}
          placeholder={tr(VOICE_SLOTS.find((s) => s.id === id)!.label)}
          onChange={(e) => change({ label: e.target.value })}
        />
      </label>

      {edge && (
        <>
          <label className="vts-field">
            <span>{tr('Voice')}</span>
            <select value={profile.edge} onChange={(e) => change({ edge: e.target.value })}>
              <option value="km-KH-PisethNeural">{tr('Piseth (Khmer Male)')}</option>
              <option value="km-KH-SreymomNeural">{tr('Sreymom (Khmer Female)')}</option>
            </select>
          </label>
          <label className="vts-field">
            <span>
              {tr('Pitch')} ({profile.pitch})
            </span>
            <input
              type="range"
              min={-30}
              max={30}
              step={2}
              value={parseInt(profile.pitch, 10)}
              onChange={(e) => change({ pitch: `${Number(e.target.value) < 0 ? '' : '+'}${e.target.value}Hz` })}
            />
          </label>
        </>
      )}

      {settings.ttsProvider.startsWith('voxcpm2') && (
        <>
          <label className="vts-field">
            <span>{tr('Voice description')}</span>
            <input type="text" value={profile.style} onChange={(e) => change({ style: e.target.value })} />
          </label>
          <label className="vts-field">
            <span>{tr('Reference Voice Clone (optional)')}</span>
            <div className="vts-secret-row">
              <input type="text" readOnly placeholder={tr('Built-in voice')} value={recording} />
              <button
                type="button"
                className="vts-ghost-sm"
                onClick={async () => {
                  const picked = await window.kdmv?.translatorPickAudio();
                  if (picked) setRecording(picked);
                }}
              >
                {tr('Browse')}
              </button>
              {recording && (
                <button type="button" className="vts-ghost-sm" title={tr('Clear reference audio')} onClick={() => setRecording('')}>
                  ×
                </button>
              )}
            </div>
          </label>
        </>
      )}

      {settings.voiceProfiles?.[id] && (
        <button
          type="button"
          className="vts-ghost-sm"
          onClick={() => patchSettings({ voiceProfiles: { ...settings.voiceProfiles, [id]: undefined } })}
        >
          {tr('Reset this profile')}
        </button>
      )}
      <label className="vts-field">
        <span>
          {tr('Lines with this profile')}: {count}
        </span>
        <select value="" disabled={!count} onChange={(e) => moveLines(e.target.value as VoiceSlot)}>
          <option value="" disabled>
            {tr('Move them all to…')}
          </option>
          {VOICE_SLOTS.filter((s) => s.id !== id).map((s) => (
            <option key={s.id} value={s.id}>
              {tr(profileOf(s.id, settings.voiceProfiles).label)}
            </option>
          ))}
        </select>
      </label>
    </fieldset>
  );
}
