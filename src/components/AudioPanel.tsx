import { useScrub } from '../hooks/useScrub';
import { PanelSection } from './ui/PanelSection';
import { SliderInput } from './ui/SliderInput';
import { Button } from './ui/Button';
import { LoudnessPanel } from './LoudnessPanel';
import { AudioCleanupSection } from './AudioCleanupSection';
import { classifyAudioRole } from '../utils/audioRoleBadge';
import { useTimelineStore } from '../store/useTimelineStore';
import type { VoiceEffectPreset } from '../types/editor';

const VOICE_EFFECTS: Array<[VoiceEffectPreset, string]> = [
  ['none', 'Normal'],
  ['studio', 'Studio Podcast'],
  ['deep', 'Deep Voice'],
  ['chipmunk', 'Chipmunk'],
  ['robot', 'Robot'],
  ['echo', 'Echo / Hall'],
  ['megaphone', 'Megaphone'],
];

export function AudioPanel({ clipId }: { clipId: string }) {
  const c = useTimelineStore((s) => s.clips.find((x) => x.id === clipId))!;
  const update = useTimelineStore((s) => s.updateProperties);
  const preview = useTimelineStore((s) => s.previewProperties);
  const setRole = useTimelineStore((s) => s.setClipAudioRole);
  const track = useTimelineStore((s) => s.tracks.find((t) => t.id === c.trackId));
  const role = track && classifyAudioRole(track, c as unknown as Parameters<typeof classifyAudioRole>[1]);
  const { scrub, commit } = useScrub();

  return (
    <>
      <PanelSection title="Audio">
        <SliderInput label="Volume" value={(c.volume ?? 1) * 100} min={0} max={200} suffix="%" onCommit={commit} onChange={(v) => scrub(() => preview(clipId, { volume: v / 100 }))} />
        <SliderInput label="Fade In" value={c.fadeIn ?? 0} max={10} step={0.1} suffix="s" onCommit={commit} onChange={(v) => scrub(() => preview(clipId, { fadeIn: v }))} />
        <SliderInput label="Fade Out" value={c.fadeOut ?? 0} max={10} step={0.1} suffix="s" onCommit={commit} onChange={(v) => scrub(() => preview(clipId, { fadeOut: v }))} />
        <SliderInput label="Pitch" value={c.pitch ?? 0} min={-12} max={12} suffix=" st" onCommit={commit} onChange={(v) => scrub(() => preview(clipId, { pitch: v }))} />
        <div className="modal-actions">
          <Button variant={c.denoise ? 'primary' : 'secondary'} onClick={() => update(clipId, { denoise: !c.denoise })}>
            {c.denoise ? 'Denoise On' : 'Reduce Noise'}
          </Button>
          <Button variant={c.normalizeAudio ? 'primary' : 'secondary'} onClick={() => update(clipId, { normalizeAudio: !c.normalizeAudio })}>
            {c.normalizeAudio ? 'Loudness On' : 'Normalize'}
          </Button>
        </div>
        <AudioCleanupSection clipId={clipId} />
      </PanelSection>

      <PanelSection title="Mastering (whole timeline)">
        <LoudnessPanel />
      </PanelSection>

      <PanelSection title="Voice Effects">
        <div className="mask-shapes">
          {VOICE_EFFECTS.map(([id, label]) => (
            <Button
              key={id}
              variant={(c.voiceEffect ?? 'none') === id ? 'primary' : 'secondary'}
              onClick={() => update(clipId, { voiceEffect: id })}
            >
              {label}
            </Button>
          ))}
        </div>
      </PanelSection>

      <PanelSection title="Auto Ducking">
        <SliderInput label="Duck Amount %" value={c.duckAmount ?? 60} min={0} max={100} onCommit={commit} onChange={(v) => scrub(() => preview(clipId, { duckAmount: v }))} />
        <SliderInput label="Attack ms" value={c.duckAttackMs ?? 20} min={1} max={500} onCommit={commit} onChange={(v) => scrub(() => preview(clipId, { duckAttackMs: v }))} />
        <SliderInput label="Release ms" value={c.duckReleaseMs ?? 300} min={10} max={2000} onCommit={commit} onChange={(v) => scrub(() => preview(clipId, { duckReleaseMs: v }))} />
        <div className="modal-actions" role="group" aria-label="Audio bus">
          {([['dialogue', 'VO'], ['music', 'BGM (ducked)'], ['sfx', 'SFX']] as const).map(([id, label]) => (
            <Button key={id} variant={role === id ? 'primary' : 'secondary'} onClick={() => setRole(clipId, id)}>
              {label}
            </Button>
          ))}
        </div>
      </PanelSection>
    </>
  );
}
