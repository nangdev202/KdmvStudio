import { tr, trMessage } from '../i18n';
import { Button } from './ui/Button';
import { useMasteringStore } from '../store/useMasteringStore';
import { useTimelineStore } from '../store/useTimelineStore';
import { judgeLoudness, LOUDNESS_TARGETS, targetOf, type LoudnessTargetId } from '../utils/loudness';

/** Loudness and true peak of the whole mix, and the target the export brings it to. */
export function LoudnessPanel({ disabled }: { disabled?: boolean }) {
  const { target, reading, measured, busy, message, setTarget, measure } = useMasteringStore();
  const clips = useTimelineStore((s) => s.clips);
  const wanted = targetOf(target);
  const judged = reading && wanted ? judgeLoudness(reading, wanted) : null;

  return (
    <>
      <label className="modal-field">
        {tr("Loudness target for export")}
        <select className="design-select" value={target} disabled={disabled} onChange={(e) => setTarget(e.target.value as LoudnessTargetId)}>
          <option value="off">{tr("Leave the mix as it is")}</option>
          {Object.entries(LOUDNESS_TARGETS).map(([id, t]) => (
            <option key={id} value={id}>
              {tr(t.label)}
            </option>
          ))}
        </select>
      </label>
      <div className="modal-actions">
        <Button onClick={() => void measure()} disabled={busy || disabled || !clips.length}>
          {busy ? tr("Measuring…") : tr("Measure mix")}
        </Button>
      </div>
      {reading && (
        <p className="muted tabular-nums" role="status">
          {reading.integrated.toFixed(1)} LUFS integrated · {reading.truePeak.toFixed(1)} dBTP true peak · LRA {reading.lra.toFixed(1)} LU
          {judged &&
            (judged.onTarget
              ? tr(". On target.")
              : `. Export changes it by ${judged.change > 0 ? '+' : ''}${judged.change} LU${judged.limited ? ', compressing the peaks' : ''}.`)}
          {measured !== clips && ' Edited since measuring.'}
        </p>
      )}
      {message && <p className="muted">{trMessage(message)}</p>}
    </>
  );
}
