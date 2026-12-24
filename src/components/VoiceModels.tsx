/** Check each character's reference clips, create the voice models, and manage the ones kept for reuse. */
import { useRef } from 'react';
import { Play, RefreshCw, Trash2, Users, X } from 'lucide-react';
import { useTranslatorStore } from '../store/useTranslatorStore';
import { useProjectStore } from '../store/useProjectStore';
import { useVoiceLibraryStore } from '../store/useVoiceLibraryStore';
import { useT } from '../i18n';
import { mediaUrl } from '../utils/media';
import { clipBadges, profileFromModel, usable } from '../utils/voiceModels';
import type { ReferenceClip, VoiceModelRecord, VoiceModelStatus } from '../types/voiceModel';

const STATUS: Record<VoiceModelStatus, string> = {
  ready: 'Ready: model registered',
  'fallback-ref-only': 'Ready: copies the reference clips',
  training: 'Building…',
  failed: 'Failed',
};

export function VoiceModels({ disabled, onCheck, onCreate }: { disabled: boolean; onCheck: () => void; onCreate: () => void }) {
  const tr = useT();
  const video = useTranslatorStore((s) => s.video?.filePath);
  const segments = useTranslatorStore((s) => s.segments);
  const models = useProjectStore((s) => s.voiceModels);
  const library = useVoiceLibraryStore((s) => s.models);
  const draft = useVoiceLibraryStore((s) => (s.draft?.videoPath === video ? s.draft : null));
  const setClips = useVoiceLibraryStore((s) => s.setClips);
  const audio = useRef<HTMLAudioElement | null>(null);

  const ids = [...new Set(segments.map((s) => s.speakerId).filter((id): id is string => Boolean(id)))].sort();
  const mine = Object.values(models).filter((m) => m.sourceVideo === video).sort((a, b) => a.characterId.localeCompare(b.characterId));
  const kept = Object.values(library);

  const play = (file: string) => {
    audio.current?.pause();
    audio.current = new Audio(mediaUrl(file));
    void audio.current.play().catch(() => {});
  };

  /** Gives a kept voice to one of this video's characters. */
  const use = (model: VoiceModelRecord, speakerId: string) => {
    const bound = { ...model, id: `${speakerId}-${model.id}`, characterId: speakerId, sourceVideo: video };
    const profile = profileFromModel(bound);
    profile.character!.spans = segments.filter((s) => s.speakerId === speakerId).map((s) => [s.startSec, s.endSec]);
    useProjectStore.getState().setVoiceModel(bound.id, bound, speakerId);
    useProjectStore.getState().setSpeakerVoiceProfile(speakerId, profile);
  };

  const badges = (clip: ReferenceClip) => {
    const badge = clipBadges(clip);
    return (
      <>
        <span className={`vm-badge ${badge.short ? 'fair' : ''}`}>{clip.durationSec.toFixed(1)}s</span>
        <span className={`vm-badge ${badge.tone}`}>{badge.snr}</span>
      </>
    );
  };

  const playButton = (file: string) => (
    <button type="button" title={tr('Play this voice')} aria-label={tr('Play this voice')} onClick={() => play(file)}>
      <Play size={11} />
    </button>
  );

  return (
    <div className="vm">
      <div className="vm-actions">
        <button type="button" className="vts-ghost-sm" disabled={disabled || !video || !segments.length} onClick={onCheck}>
          <RefreshCw size={12} /> {tr('Check reference clips')}
        </button>
        <button type="button" className="vts-btn-secondary" disabled={disabled || !video || !segments.length} onClick={onCreate}>
          <Users size={13} /> {tr('Create Voice Models')}
        </button>
      </div>
      <small className="muted">{tr('Creating mutes the original voices and keeps the music and sound effects. Lines marked as songs keep their singing and are never copied.')}</small>

      {draft?.voices.map((voice) => (
        <div className="vm-card" key={voice.speakerId}>
          <b>{voice.speakerId}</b>
          {voice.clips.map((clip, i) => (
            <div className="vm-clip" key={clip.path}>
              {badges(clip)}
              {playButton(clip.path)}
              <select
                aria-label={`${tr('Replace this clip')} ${i + 1}`}
                value=""
                disabled={disabled}
                onChange={async (e) => {
                  const picked = e.target.value === '__file__' ? await window.kdmv?.translatorPickAudio() : e.target.value;
                  if (!picked) return;
                  const found = voice.spare.find((c) => c.path === picked);
                  // a file of the user's own is measured when the voice is built
                  setClips(voice.speakerId, voice.clips.map((c, at) => (at === i ? found ?? { path: picked, durationSec: 0, snrDb: 0 } : c)));
                }}
              >
                <option value="" disabled>{tr('Replace…')}</option>
                {voice.spare.filter((s) => !voice.clips.some((c) => c.path === s.path)).map((s) => (
                  <option key={s.path} value={s.path}>{`${s.durationSec.toFixed(1)}s · ${clipBadges(s).snr} · ${tr('at')} ${Math.round(s.startSec ?? 0)}s`}</option>
                ))}
                <option value="__file__">{tr('From a file…')}</option>
              </select>
              <button type="button" title={tr('Remove this clip')} aria-label={tr('Remove this clip')} disabled={disabled} onClick={() => setClips(voice.speakerId, voice.clips.filter((_, at) => at !== i))}>
                <X size={11} />
              </button>
            </div>
          ))}
          {!voice.clips.length && <small className="muted">{tr('No clips kept: no voice will be made.')}</small>}
        </div>
      ))}
      {Object.entries(draft?.reasons ?? {}).map(([id, reason]) => (
        <small className="muted" key={id}>{`${id}: ${tr('no usable clip')} (${reason})`}</small>
      ))}

      {!draft && mine.map((model) => (
        <div className="vm-card" key={model.id}>
          <div className="vm-clip">
            <b>{model.name}</b>
            <span className={`vm-badge ${model.status === 'failed' ? 'poor' : 'good'}`}>{tr(STATUS[model.status])}</span>
          </div>
          {model.referenceClips.map((clip) => (
            <div className="vm-clip" key={clip.path}>
              {badges(clip)}
              {playButton(clip.path)}
            </div>
          ))}
          {model.note && <small className="muted">{model.note}</small>}
          {usable(model) && (
            <button type="button" className="vts-ghost-sm" disabled={disabled} onClick={() => void useVoiceLibraryStore.getState().keep(model)}>
              {tr(library[model.id]?.createdAt === model.createdAt ? 'Saved to library' : 'Save to library')}
            </button>
          )}
        </div>
      ))}

      {kept.length > 0 && (
        <div className="vm-card">
          <b>{tr('Voice library')}</b>
          {kept.map((model) => (
            <div className="vm-clip" key={model.id}>
              <span className="vm-name">{model.name}</span>
              {playButton(model.referenceAudioPath)}
              <select aria-label={`${tr('Use for character')} ${model.name}`} value="" disabled={disabled || !ids.length} onChange={(e) => use(model, e.target.value)}>
                <option value="" disabled>{tr('Use for…')}</option>
                {ids.map((id) => <option key={id} value={id}>{id}</option>)}
              </select>
              <button type="button" title={tr('Delete from library')} aria-label={`${tr('Delete from library')}: ${model.name}`} onClick={() => window.confirm(`${tr('Delete from library')}: ${model.name}?`) && void useVoiceLibraryStore.getState().remove(model.id)}>
                <Trash2 size={11} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
