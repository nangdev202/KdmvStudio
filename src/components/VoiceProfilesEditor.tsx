import { useState } from 'react';
import { tr } from '../i18n';
import { useTranslatorStore } from '../store/useTranslatorStore';
import { profileOf, VOICE_SLOTS, type VoiceSlot } from '../utils/voiceProfiles';

/** How each voice profile sounds, and moving lines from one profile to another. */
export function VoiceProfilesEditor({ disabled }: { disabled: boolean }) {
  const settings = useTranslatorStore((s) => s.settings);
  const patchSettings = useTranslatorStore((s) => s.patchSettings);
  const segments = useTranslatorStore((s) => s.segments);
  const [id, setId] = useState<VoiceSlot>('male');
  const profile = profileOf(id, settings.voiceProfiles);
  const recording = settings.voiceRefs?.[id] ?? '';
  const count = segments.filter((s) => s.speaker === id).length;
  const edge = settings.ttsProvider === 'edge_tts';

  const change = (patch: Partial<typeof profile>) =>
    patchSettings({ voiceProfiles: { ...settings.voiceProfiles, [id]: { ...settings.voiceProfiles?.[id], ...patch } } });
  const setRecording = (path: string) => patchSettings({ voiceRefs: { ...settings.voiceRefs, [id]: path } });
  const moveLines = (to: VoiceSlot) =>
    useTranslatorStore.getState().applySpeakers(segments.filter((s) => s.speaker === id).map((s) => ({ index: s.index, speaker: to })));

  return (
    <fieldset className="vp-editor" disabled={disabled}>
      <label className="vts-field">
        <span>{tr('Voice profile')}</span>
        <select value={id} onChange={(e) => setId(e.target.value as VoiceSlot)}>
          {VOICE_SLOTS.map((s) => <option key={s.id} value={s.id}>{tr(profileOf(s.id, settings.voiceProfiles).label)}</option>)}
        </select>
      </label>
      <label className="vts-field">
        <span>{tr('Name')}</span>
        <input type="text" value={settings.voiceProfiles?.[id]?.label ?? ''} placeholder={tr(VOICE_SLOTS.find((s) => s.id === id)!.label)}
          onChange={(e) => change({ label: e.target.value })} />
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
            <span>{tr('Pitch')} ({profile.pitch})</span>
            <input type="range" min={-30} max={30} step={2} value={parseInt(profile.pitch, 10)}
              onChange={(e) => change({ pitch: `${Number(e.target.value) < 0 ? '' : '+'}${e.target.value}Hz` })} />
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
              <button type="button" className="vts-ghost-sm" onClick={async () => {
                const picked = await window.kdmv?.translatorPickAudio();
                if (picked) setRecording(picked);
              }}>{tr('Browse')}</button>
              {recording && <button type="button" className="vts-ghost-sm" title={tr('Clear reference audio')} onClick={() => setRecording('')}>×</button>}
            </div>
          </label>
        </>
      )}

      {settings.voiceProfiles?.[id] && (
        <button type="button" className="vts-ghost-sm" onClick={() => patchSettings({ voiceProfiles: { ...settings.voiceProfiles, [id]: undefined } })}>
          {tr('Reset this profile')}
        </button>
      )}
      <label className="vts-field">
        <span>{tr('Lines with this profile')}: {count}</span>
        <select value="" disabled={!count} onChange={(e) => moveLines(e.target.value as VoiceSlot)}>
          <option value="" disabled>{tr('Move them all to…')}</option>
          {VOICE_SLOTS.filter((s) => s.id !== id).map((s) => <option key={s.id} value={s.id}>{tr(profileOf(s.id, settings.voiceProfiles).label)}</option>)}
        </select>
      </label>
    </fieldset>
  );
}
