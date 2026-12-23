import { tr } from '../i18n';
import { useTranslatorStore } from '../store/useTranslatorStore';
import { profileOf, VOICE_SLOTS, type VoiceSlot } from '../utils/voiceProfiles';

/** The voice profile of one subtitle line. */
export function LineVoiceSelect({ index }: { index: number }) {
  const segment = useTranslatorStore((s) => s.segments.find((line) => line.index === index));
  const changes = useTranslatorStore((s) => s.settings.voiceProfiles);
  const busy = useTranslatorStore((s) => !!s.busyAction);
  if (!segment) return null;
  return (
    <label className="ed-tr-line-voice">
      <span>{tr('Voice profile')}</span>
      <select
        className="ed-tr-voice"
        value={segment.speaker ?? ''}
        disabled={busy}
        onChange={(e) => useTranslatorStore.getState().setSpeaker(index, (e.target.value || undefined) as VoiceSlot | undefined)}
      >
        <option value="">{tr('Default voice')}</option>
        {VOICE_SLOTS.map((slot) => <option key={slot.id} value={slot.id}>{tr(profileOf(slot.id, changes).label)}</option>)}
      </select>
    </label>
  );
}
