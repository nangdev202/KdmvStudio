import { tr } from '../../i18n';
/** One button from speech to dubbed Khmer timeline, with pause, cancel, per-line status and retry. */
import { useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { Button } from '../ui/Button';
import { useAutoPipeline } from '../../hooks/useAutoPipeline';

const LABEL = { pending: 'Heard', translated: 'Translated', voiced: 'Voiced', inserted: 'On timeline', failed: 'Failed' } as const;

export function AutoPipelineButton() {
  const { running, paused, stage, message, cues, failedCount, start, retryFailed, pause, resume, cancel } = useAutoPipeline();
  const [qcAutoFix, setQcAutoFix] = useState(true);

  return (
    <div className="studio-card auto-pipeline">
      <div className="studio-card-head">
        <span>{tr("One-click Khmer dub")}</span>
        {stage !== 'idle' && <span className="studio-pill">{paused ? tr("paused") : stage}</span>}
      </div>
      <p className="muted">
        {tr("Transcribes (or uses the captions already there), translates to Khmer, voices each line and adds everything to the timeline as one undo step.")}
      </p>
      <label className="check">
        <input type="checkbox" checked={qcAutoFix} disabled={running} onChange={(e) => setQcAutoFix(e.target.checked)} />
        {tr("Fix safe caption issues before voicing")}
      </label>
      <div className="studio-primary-bar">
        <Button variant="primary" className="studio-cta" disabled={running} onClick={() => window.confirm(tr('Run Auto Caption & Dub? It transcribes, translates and voices the video again and can take hours. Voices you already have stay until new ones are made.')) && start({ qcAutoFix })}>
          {running ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
          {running ? tr("Working…") : tr("Auto Caption & Dub")}
        </Button>
        {running && <Button onClick={paused ? resume : pause}>{paused ? tr("Resume") : tr("Pause")}</Button>}
        {running && <Button onClick={cancel}>{tr("Cancel")}</Button>}
        {!running && failedCount > 0 && <Button onClick={() => retryFailed({ qcAutoFix })}>{tr("Retry Failed (")}{failedCount})</Button>}
      </div>
      {message && (
        <p className="muted" role="status">
          {paused ? tr("Paused after the current step.") : message}
        </p>
      )}
      {cues.length > 0 && (
        <ul className="pipeline-cues">
          {cues.map((cue) => (
            <li key={cue.cueId}>
              <span className={`pipeline-status ${cue.status}`}>{LABEL[cue.status]}</span>
              <span>{cue.khmerText || cue.sourceText}</span>
              {cue.error && <small>{cue.error}</small>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
