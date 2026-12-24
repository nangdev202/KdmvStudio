import { tr, trMessage } from '../../i18n';
import { Button } from '../ui/Button';
import type { CaptionQcIssue } from '../../utils/captionQc';

const SHOWN = 8;

/** The caption quality check (speed, duration, overlaps, Khmer syllables, low confidence, clipped words) and its one-click fix. */
export function QcCard({
  issues,
  onFix,
  summaryText,
}: {
  issues: CaptionQcIssue[];
  onFix?: () => void;
  summaryText?: string;
}) {
  const lowConfCount = issues.filter((i) => i.code === 'low-confidence').length;
  const clippedCount = issues.filter((i) => i.code === 'clipped-words').length;
  const fixableCount = issues.filter((i) => i.code !== 'low-confidence').length;

  return (
    <div className="studio-card qc-card">
      <div className="studio-card-head">
        <span>{tr('Caption QC')}</span>
        <span className="studio-pill">
          {issues.length ? trMessage(`${issues.length} issue${issues.length === 1 ? '' : 's'}`) : tr('All clear')}
        </span>
      </div>
      <p className="muted">
        {tr('Checks reading speed (20 CPS), 1–7 second duration, overlaps and Khmer-safe line breaks.')}
      </p>
      {summaryText && <p className="muted">{summaryText}</p>}
      {(lowConfCount > 0 || clippedCount > 0) && (
        <p className="muted">
          {lowConfCount > 0 && `${tr('Low confidence')}: ${lowConfCount}`}
          {lowConfCount > 0 && clippedCount > 0 ? ' · ' : ''}
          {clippedCount > 0 && `${tr('Clipped words')}: ${clippedCount}`}
        </p>
      )}
      {issues.slice(0, SHOWN).map((issue, i) => (
        <p key={`${issue.clipId}-${issue.code}-${i}`} className={issue.severity === 'error' ? 'studio-hint-warn' : 'muted'}>
          {trMessage(issue.message)}
        </p>
      ))}
      {issues.length > SHOWN && (
        <p className="muted">
          {tr('and')} {issues.length - SHOWN} more.
        </p>
      )}
      {onFix && fixableCount > 0 && (
        <Button
          onClick={onFix}
          title={tr('Rewraps lines, trims overlaps and lengthens captions into free time. No words or start times change.')}
        >
          {tr('Fix All Safe Issues')}
        </Button>
      )}
    </div>
  );
}
