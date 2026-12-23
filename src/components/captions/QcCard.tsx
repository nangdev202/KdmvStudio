import { tr, trMessage } from '../../i18n';
import { Button } from '../ui/Button';
import type { CaptionQcIssue } from '../../utils/khmerCaptions';

const SHOWN = 8;

/** The caption quality check and its one-click fix. */
export function QcCard({ issues, onFix }: { issues: CaptionQcIssue[]; onFix: () => void }) {
  return (
    <div className="studio-card qc-card">
      <div className="studio-card-head">
        <span>{tr("Caption QC")}</span>
        <span className="studio-pill">{issues.length ? trMessage(`${issues.length} issue${issues.length === 1 ? '' : 's'}`) : tr("All clear")}</span>
      </div>
      <p className="muted">{tr("Checks reading speed (20 CPS), 1–7 second duration, overlaps and Khmer-safe line breaks.")}</p>
      {issues.slice(0, SHOWN).map((issue, i) => (
        <p key={`${issue.clipId}-${issue.code}-${i}`} className={issue.severity === 'error' ? 'studio-hint-warn' : 'muted'}>
          {trMessage(issue.message)}
        </p>
      ))}
      {issues.length > SHOWN && <p className="muted">{tr("and")}{' '}{issues.length - SHOWN} more.</p>}
      {issues.length > 0 && (
        <Button onClick={onFix} title={tr("Rewraps lines, trims overlaps and lengthens captions into free time. No words or start times change.")}>
          {tr("Fix All Safe Issues")}
        </Button>
      )}
    </div>
  );
}
