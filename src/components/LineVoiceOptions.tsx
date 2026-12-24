/** The voices one line can be given: its character's own, the general ones, or any built model. */
import { useProjectStore } from '../store/useProjectStore';
import { useTranslatorStore } from '../store/useTranslatorStore';
import { useVoiceLibraryStore } from '../store/useVoiceLibraryStore';
import { useT } from '../i18n';
import type { TranslatorSegment } from '../types/translator';
import { characterRefs } from '../utils/characterVoices';
import { usable } from '../utils/voiceModels';
import { profileOf, VOICE_SLOTS } from '../utils/voiceProfiles';

export function LineVoiceOptions({ segment, disabled, label }: { segment: TranslatorSegment; disabled: boolean; label: string }) {
  const tr = useT();
  const changes = useTranslatorStore((s) => s.settings.voiceProfiles);
  const video = useTranslatorStore((s) => s.video?.filePath);
  const profiles = useProjectStore((s) => s.speakerVoiceProfiles);
  const own = useProjectStore((s) => s.voiceModels);
  const library = useVoiceLibraryStore((s) => s.models);
  const models = Object.values({ ...library, ...own }).filter(usable);
  const copied = Boolean(characterRefs(profiles, video)[segment.speakerId ?? '']);
  const value = segment.voiceModelId ? `model:${segment.voiceModelId}` : copied && !segment.voiceOverride ? '' : segment.speaker ?? '';

  return (
    <select className="ed-tr-voice" aria-label={label} value={value} disabled={disabled} onChange={(e) => useTranslatorStore.getState().setLineVoice(segment.index, e.target.value)}>
      <option value="">{tr(copied ? 'Character’s own voice' : 'Default voice')}</option>
      {VOICE_SLOTS.map((slot) => <option key={slot.id} value={slot.id}>{tr(profileOf(slot.id, changes).label)}</option>)}
      {models.length > 0 && (
        <optgroup label={tr('Voice models')}>
          {models.map((m) => <option key={m.id} value={`model:${m.id}`}>{m.name}</option>)}
        </optgroup>
      )}
    </select>
  );
}
