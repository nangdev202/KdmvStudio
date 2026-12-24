/** Review who says each line, then make and list the voice model of each character in the loaded video. */
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Play, Users, X } from 'lucide-react';
import { useTranslatorStore } from '../store/useTranslatorStore';
import { useProjectStore } from '../store/useProjectStore';
import { useT } from '../i18n';
import { mediaUrl } from '../utils/media';
import { characterRefs, nextCharacterId, voiceIsStale } from '../utils/characterVoices';

const NEW = '__new__';

export function CharacterVoices({ onChange, disabled }: { onChange: () => void; disabled: boolean }) {
  const tr = useT();
  const video = useTranslatorStore((s) => s.video?.filePath);
  const characters = useTranslatorStore((s) => s.characters);
  const overrides = useTranslatorStore((s) => s.settings.characterOverrides);
  const segments = useTranslatorStore((s) => s.segments);
  const profiles = useProjectStore((s) => s.speakerVoiceProfiles);
  const [open, setOpen] = useState<string | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const audio = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => audio.current?.pause(), []);

  const ids = [...new Set(segments.map((s) => s.speakerId).filter((id): id is string => Boolean(id)))].sort();
  const copied = characterRefs(profiles, video);
  const nameOf = (id: string) => overrides?.[id]?.label || characters.find((c) => c.speakerId === id)?.label || id;

  /** Plays a file, or one stretch of it. */
  const play = (file: string, from = 0, to = Infinity) => {
    audio.current?.pause();
    const player = new Audio(mediaUrl(file));
    player.currentTime = from;
    player.ontimeupdate = () => {
      if (player.currentTime >= to) player.pause();
    };
    audio.current = player;
    void player.play().catch(() => {});
  };

  const move = (indices: number[], target: string) => {
    const to = target === NEW ? nextCharacterId(ids) : target;
    useTranslatorStore.getState().reassignLines(indices, to);
    setPicked([]);
    onChange();
  };

  return (
    <div className="vts-characters">
      <small className="muted">
        <Users size={12} /> {tr(!segments.length ? 'Transcribe the video first.' : 'Check who says each line, and mark songs, before creating voice models.')}
      </small>
      {ids.map((id) => {
        const lines = segments.filter((s) => s.speakerId === id);
        const profile = copied[id] ? profiles[id] : undefined;
        const chosen = lines.filter((l) => picked.includes(l.index)).map((l) => l.index);
        const shown = open === id;
        const others = ids.filter((other) => other !== id);
        return (
          <div className="vts-character-card" key={id}>
            <div className="vts-character">
              <button
                type="button"
                aria-expanded={shown}
                aria-label={`${tr('Show lines')}: ${nameOf(id)}`}
                title={tr('Show lines')}
                onClick={() => {
                  setOpen(shown ? null : id);
                  setPicked([]);
                }}
              >
                {shown ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              </button>
              <b>{nameOf(id)}</b>
              <span>
                {lines.length} {tr('lines')}
                {profile?.character ? ` · ${profile.character.seconds}s` : ''}
              </span>
              {profile?.referenceAudioPath && (
                <>
                  <button type="button" title={tr('Play this voice')} aria-label={`${tr('Play this voice')}: ${nameOf(id)}`} onClick={() => play(profile.referenceAudioPath!)}>
                    <Play size={12} />
                  </button>
                  <button
                    type="button"
                    title={tr('Stop using this voice')}
                    aria-label={`${tr('Stop using this voice')}: ${nameOf(id)}`}
                    disabled={disabled}
                    onClick={() => useProjectStore.getState().setSpeakerVoiceProfile(id)}
                  >
                    <X size={12} />
                  </button>
                </>
              )}
            </div>
            {profile && voiceIsStale(profile, id, segments) && (
              <small className="vts-character-stale">{tr('Lines changed since this voice was made. Build again.')}</small>
            )}
            {shown && (
              <div className="vts-character-lines">
                {others.length > 0 && (
                  <select aria-label={tr('Merge into…')} value="" disabled={disabled} onChange={(e) => {
                    move(lines.map((l) => l.index), e.target.value);
                    setOpen(e.target.value);
                  }}>
                    <option value="" disabled>{tr('Merge into…')}</option>
                    {others.map((other) => <option key={other} value={other}>{nameOf(other)}</option>)}
                  </select>
                )}
                <select aria-label={tr('Move selected to…')} value="" disabled={disabled || !chosen.length} onChange={(e) => move(chosen, e.target.value)}>
                  <option value="" disabled>{tr('Move selected to…')} ({chosen.length})</option>
                  {others.map((other) => <option key={other} value={other}>{nameOf(other)}</option>)}
                  <option value={NEW}>+ {tr('New character')}</option>
                </select>
                {lines.map((l) => (
                  <label className="vts-character-line" key={l.index}>
                    <input
                      type="checkbox"
                      checked={picked.includes(l.index)}
                      disabled={disabled}
                      onChange={(e) => setPicked(e.target.checked ? [...picked, l.index] : picked.filter((i) => i !== l.index))}
                    />
                    <span>{l.originalText || l.khmerText || `#${l.index}`}</span>
                    <button
                      type="button"
                      className={l.singing ? 'on' : ''}
                      aria-pressed={Boolean(l.singing)}
                      title={tr('This line is a song')}
                      aria-label={`${tr('This line is a song')} ${l.index}`}
                      disabled={disabled}
                      onClick={(e) => {
                        e.preventDefault();
                        useTranslatorStore.setState((s) => ({ segments: s.segments.map((seg) => (seg.index === l.index ? { ...seg, singing: !l.singing } : seg)) }));
                      }}
                    >
                      ♪
                    </button>
                    <button
                      type="button"
                      title={tr('Play this line')}
                      aria-label={`${tr('Play this line')} ${l.index}`}
                      onClick={(e) => {
                        e.preventDefault();
                        if (video) play(video, l.startSec, l.endSec);
                      }}
                    >
                      <Play size={11} />
                    </button>
                  </label>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
