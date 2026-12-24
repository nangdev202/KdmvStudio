import { tr } from '../i18n';
import { useTimelineStore } from '../store/useTimelineStore';
import { useTranslatorStore } from '../store/useTranslatorStore';
import type { DetectedGender } from '../types/audioGen';
import { nextCharacterId } from '../utils/characterVoices';
import { LineVoiceOptions } from './LineVoiceOptions';

const GENDERS: Array<{ id: DetectedGender; label: string }> = [
  { id: 'male', label: 'Male' },
  { id: 'female', label: 'Female' },
  { id: 'child', label: 'Child' },
  { id: 'unknown', label: 'Unknown' },
];

function syncClipSpeakerMeta(
  index: number,
  patch: { speakerId?: string; detectedGender?: DetectedGender }
) {
  const clipId = `vts-sub-${index}`;
  useTimelineStore.setState((s) => ({
    clips: s.clips.map((c) => (c.id === clipId ? { ...c, ...patch } : c)),
  }));
}

/** Manual character, gender, and voice profile selector for one subtitle line. */
export function LineVoiceSelect({ index }: { index: number }) {
  const segment = useTranslatorStore((s) => s.segments.find((line) => line.index === index));
  const segments = useTranslatorStore((s) => s.segments);
  const characters = useTranslatorStore((s) => s.characters);
  const charOverrides = useTranslatorStore((s) => s.settings.characterOverrides);
  const busy = useTranslatorStore((s) => !!s.busyAction);

  if (!segment) return null;

  const knownIds = [
    ...new Set([
      ...characters.map((c) => c.speakerId),
      ...segments.map((s) => s.speakerId).filter((id): id is string => Boolean(id)),
    ]),
  ].sort();


  const confPct =
    typeof segment.genderConfidence === 'number' && segment.genderConfidence > 0
      ? `${Math.round(segment.genderConfidence * 100)}%`
      : null;

  return (
    <div className="ed-tr-line-voice-group">
      <div className="ed-tr-line-voice-meta">
        {segment.speakerId && <span className="studio-pill">{segment.speakerId}</span>}
        {confPct && (
          <small className="muted">
            {tr('Confidence')}: {confPct}
            {segment.pitchHz ? ` · ${segment.pitchHz} Hz` : ''}
          </small>
        )}
        {segment.speakerOverride && <small className="muted"> · {tr('Manual override')}</small>}
      </div>

      <label className="ed-tr-line-voice">
        <span>{tr('Character')}</span>
        <select
          className="ed-tr-voice"
          aria-label={tr('Character')}
          value={segment.speakerId ?? ''}
          disabled={busy}
          onChange={(e) => {
            const raw = e.target.value;
            const speakerId = raw === '__new__' ? nextCharacterId(knownIds) : raw || undefined;
            useTranslatorStore.getState().setSegmentSpeakerMeta(index, { speakerId });
            syncClipSpeakerMeta(index, { speakerId });
          }}
        >
          <option value="">{tr('Unassigned')}</option>
          {knownIds.map((spId) => {
            const customLabel = charOverrides?.[spId]?.label?.trim();
            return (
              <option key={spId} value={spId}>
                {customLabel ? `${spId} (${customLabel})` : spId}
              </option>
            );
          })}
          <option value="__new__">+ {tr('New character')}</option>
        </select>
      </label>

      <label className="ed-tr-line-voice">
        <span>{tr('Gender')}</span>
        <select
          className="ed-tr-voice"
          aria-label={tr('Gender')}
          value={segment.gender ?? 'unknown'}
          disabled={busy}
          onChange={(e) => {
            const gender = e.target.value as DetectedGender;
            useTranslatorStore.getState().setSegmentSpeakerMeta(index, { gender });
            syncClipSpeakerMeta(index, { detectedGender: gender });
          }}
        >
          {GENDERS.map((g) => (
            <option key={g.id} value={g.id}>
              {tr(g.label)}
            </option>
          ))}
        </select>
      </label>

      <label className="ed-tr-line-voice">
        <span>{tr('Voice profile')}</span>
        <LineVoiceOptions segment={segment} disabled={busy} label={tr('Voice profile')} />
      </label>
    </div>
  );
}
