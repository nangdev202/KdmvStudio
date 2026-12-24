import { tr } from '../../i18n';
/** One button from speech to dubbed Khmer timeline, with full-coverage STT, speaker/voice enrichment, QC diagnostics, pause, cancel, and retry. */
import { useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { Button } from '../ui/Button';
import { useAutoPipeline } from '../../hooks/useAutoPipeline';
import { useTimelineStore } from '../../store/useTimelineStore';
import { TTS_VOICES } from '../../types/audioGen';
import { isCaption } from '../../utils/captionEdit';
import { fixCaptionQc } from '../../utils/captionQc';
import { QcCard } from './QcCard';

const LABEL = {
  pending: 'Heard',
  translated: 'Translated',
  voiced: 'Voiced',
  inserted: 'On timeline',
  failed: 'Failed',
} as const;

const shortVoiceLabel = (voiceId?: string) => {
  if (!voiceId) return '';
  const found = TTS_VOICES.find((v) => v.id === voiceId);
  return found ? found.label.split(' ')[0] : voiceId;
};

export function AutoPipelineButton() {
  const { running, paused, stage, message, cues, enrichment, failedCount, start, retryFailed, pause, resume, cancel } =
    useAutoPipeline();
  const [qcAutoFix, setQcAutoFix] = useState(true);
  const [highRecall, setHighRecall] = useState(true);

  const handleFixTimelineQc = () => {
    const { clips, editClips } = useTimelineStore.getState();
    const { patches } = fixCaptionQc(clips.filter(isCaption));
    if (patches.size > 0) {
      editClips((list) => list.map((c) => (patches.has(c.id) ? { ...c, ...patches.get(c.id) } : c)));
    }
  };

  const summaryText =
    enrichment && enrichment.totalCues > 0
      ? `${tr('Speaking rate')}: ${enrichment.averageCps} CPS · ${enrichment.averageWpm} WPM · ${tr('Avg pause')}: ${enrichment.averagePauseSec}s`
      : undefined;

  return (
    <div className="studio-card auto-pipeline">
      <div className="studio-card-head">
        <span>{tr('One-click Khmer dub')}</span>
        {stage !== 'idle' && <span className="studio-pill">{paused ? tr('paused') : stage}</span>}
      </div>
      <p className="muted">
        {tr(
          'Transcribes (or uses the captions already there), translates to Khmer, voices each line and adds everything to the timeline as one undo step.'
        )}
      </p>
      <label className="check">
        <input type="checkbox" checked={highRecall} disabled={running} onChange={(e) => setHighRecall(e.target.checked)} />
        {tr('Zero-Skip / High-Recall Mode')}
      </label>
      <label className="check">
        <input type="checkbox" checked={qcAutoFix} disabled={running} onChange={(e) => setQcAutoFix(e.target.checked)} />
        {tr('Fix safe caption issues before voicing')}
      </label>
      <div className="studio-primary-bar">
        <Button
          variant="primary"
          className="studio-cta"
          disabled={running}
          onClick={() =>
            window.confirm(
              tr(
                'Run Auto Caption & Dub? It transcribes, translates and voices the video again and can take hours. Voices you already have stay until new ones are made.'
              )
            ) && start({ qcAutoFix, highRecall })
          }
        >
          {running ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
          {running ? tr('Working…') : tr('Auto Caption & Dub')}
        </Button>
        {running && <Button onClick={paused ? resume : pause}>{paused ? tr('Resume') : tr('Pause')}</Button>}
        {running && <Button onClick={cancel}>{tr('Cancel')}</Button>}
        {!running && failedCount > 0 && (
          <Button onClick={() => retryFailed({ qcAutoFix, highRecall })}>
            {tr('Retry Failed (')}
            {failedCount})
          </Button>
        )}
      </div>
      {message && (
        <p className="muted" role="status">
          {paused ? tr('Paused after the current step.') : message}
        </p>
      )}
      {enrichment && enrichment.characters.length > 0 && (
        <div className="pipeline-enrichment-bar">
          <small className="muted">
            {tr('Detected characters')}:{' '}
            {enrichment.characters
              .map((ch) => {
                const voice = shortVoiceLabel(enrichment.speakerVoices[ch.speakerId]);
                const conf = ch.confidence > 0 ? ` ${Math.round(ch.confidence * 100)}%` : '';
                return `${ch.speakerId} (${tr(ch.gender[0].toUpperCase() + ch.gender.slice(1))}${conf}${voice ? ` → ${voice}` : ''})`;
              })
              .join(' · ')}
          </small>
        </div>
      )}
      {enrichment && (enrichment.qcIssues.length > 0 || summaryText) && (
        <QcCard
          issues={enrichment.qcIssues}
          summaryText={summaryText}
          onFix={!running && enrichment.qcIssues.length > 0 ? handleFixTimelineQc : undefined}
        />
      )}
      {cues.length > 0 && (
        <ul className="pipeline-cues">
          {cues.map((cue) => {
            const voiceName = shortVoiceLabel(cue.assignedVoiceId);
            return (
              <li key={cue.cueId}>
                <span className={`pipeline-status ${cue.status}`}>{LABEL[cue.status]}</span>
                {cue.speakerId && (
                  <small className="studio-pill">
                    {cue.speakerId}
                    {cue.gender && cue.gender !== 'unknown' ? ` · ${tr(cue.gender[0].toUpperCase() + cue.gender.slice(1))}` : ''}
                    {voiceName ? ` → ${voiceName}` : ''}
                  </small>
                )}
                <span>{cue.khmerText || cue.sourceText}</span>
                {typeof cue.speakingRateCps === 'number' && (
                  <small className="muted">
                    {cue.speakingRateCps} CPS
                    {typeof cue.pauseAfterSec === 'number' ? ` · +${cue.pauseAfterSec}s` : ''}
                  </small>
                )}
                {cue.lowConfidence && <small className="studio-hint-warn">{tr('Low confidence')}</small>}
                {cue.clippedWords && <small className="studio-hint-warn">{tr('Clipped words')}</small>}
                {cue.error && <small>{cue.error}</small>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
