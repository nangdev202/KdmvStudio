import { useEffect, useState } from 'react';
import { Button } from '../ui/Button';
import { getAudioRoleBadgeMeta, type AudioRole } from '../../utils/audioRoleBadge';
import { useTimelineStore, type TimelineTrack } from '../../store/useTimelineStore';
import { mediaKind } from '../../utils/media';
import type { TimelineClipState } from '../../types/editor';

interface Props {
  clip: TimelineClipState;
  track: TimelineTrack;
  x: number;
  y: number;
  onClose: () => void;
  onVoiceoverFromSubtitle?: () => void;
}

export function ClipContextMenu({ clip, track, x, y, onClose, onVoiceoverFromSubtitle }: Props) {
  const [pos] = useState(() => ({
    left: Math.min(x, window.innerWidth - 210),
    top: Math.min(y, window.innerHeight - 320),
  }));
  const isMediaAudioCapable = clip.type === 'audio' || (clip.type === 'video' && mediaKind(clip.src) !== 'image');
  const currentRole = isMediaAudioCapable ? getAudioRoleBadgeMeta(track, clip).role : null;

  useEffect(() => {
    const close = (e: Event) => {
      if (e.type === 'keydown' && (e as KeyboardEvent).key !== 'Escape') return;
      onClose();
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [onClose]);

  const act = (fn: () => void) => {
    useTimelineStore.getState().selectClip(clip.id);
    fn();
    onClose();
  };

  const chooseRole = (role: AudioRole) => {
    if (role !== currentRole) useTimelineStore.getState().setClipAudioRole(clip.id, role);
    onClose();
  };

  return (
    <div
      className="clip-context-menu"
      style={{ position: 'fixed', left: pos.left, top: pos.top, zIndex: 50 }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="context-menu-title">Clip Actions</div>
      <Button variant="ghost" onClick={() => act(() => useTimelineStore.getState().splitClipAtPlayhead())}>
        Split at Playhead
      </Button>
      <Button variant="ghost" onClick={() => act(() => useTimelineStore.getState().duplicateSelected())}>
        Duplicate
      </Button>
      {(clip.type === 'video' || clip.type === 'overlay') && mediaKind(clip.src) !== 'image' && (
        <Button variant="ghost" onClick={() => act(() => useTimelineStore.getState().extractAudioFromClip(clip.id))}>
          Extract Audio
        </Button>
      )}
      {(clip.type === 'video' || clip.type === 'overlay') && !clip.freeze && (
        <Button variant="ghost" onClick={() => act(() => useTimelineStore.getState().freezeFrame())}>
          Freeze Frame (2s)
        </Button>
      )}
      {clip.type !== 'audio' && clip.type !== 'effect' && (
        <Button variant="ghost" onClick={() => act(() => useTimelineStore.getState().resetTransform(clip.id))}>
          Reset Transform
        </Button>
      )}
      {clip.type === 'text' && onVoiceoverFromSubtitle && (
        <Button
          variant="ghost"
          onClick={() => {
            useTimelineStore.getState().selectClip(clip.id);
            onClose();
            onVoiceoverFromSubtitle();
          }}
        >
          Generate Audio from Subtitle…
        </Button>
      )}
      {clip.groupId && (
        <Button variant="ghost" onClick={() => act(() => useTimelineStore.getState().unlinkClipGroup(clip.id))}>
          Unlink from Group
        </Button>
      )}
      <Button variant="ghost" onClick={() => act(() => useTimelineStore.getState().rippleDeleteSelected())}>
        Ripple Delete
      </Button>
      <Button variant="ghost" onClick={() => act(() => useTimelineStore.getState().deleteSelected())}>
        Delete
      </Button>

      {isMediaAudioCapable && (
        <>
          <div className="context-menu-title context-menu-sep">Audio Role</div>
          {(['dialogue', 'music', 'sfx'] as AudioRole[]).map((role) => (
            <Button key={role} variant="ghost" onClick={() => chooseRole(role)}>
              <span className={`role-dot role-${role}`} />
              {role === 'dialogue' ? 'Dialogue' : role === 'music' ? 'Music' : 'SFX'}
              {role === currentRole && <span className="role-check">✓</span>}
            </Button>
          ))}
        </>
      )}
    </div>
  );
}
