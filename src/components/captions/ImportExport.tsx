import { tr } from '../../i18n';
import { useRef, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { Button } from '../ui/Button';
import { projectKey } from '../../hooks/useDubSync';
import { useDubStore } from '../../store/useDubStore';
import { useProjectStore } from '../../store/useProjectStore';
import { useTimelineStore } from '../../store/useTimelineStore';
import { decodeSrt, generateSrtSubtitles, parseSrt } from '../../utils/srtSubtitles';
import { generateAssSubtitles } from '../../utils/assSubtitles';
import { hasKhmer, isCaption, splitCaption } from '../../utils/captionEdit';
import { applyPreset } from '../../utils/captionPresets';
import type { CaptionLayout, CaptionPreset } from '../../types/timeline';
import type { TimelineClipState } from '../../types/editor';

export function ImportExport({
  layout,
  preset,
  onStatus,
}: {
  layout: CaptionLayout;
  preset: CaptionPreset;
  onStatus: (text: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const hasText = useTimelineStore((s) => s.clips.some((c) => c.type === 'text'));
  const [highlightMode, setHighlightMode] = useState<'none' | 'word' | 'phrase' | 'segment'>('word');
  const [highlightColor, setHighlightColor] = useState('#00C4CC');

  const load = async (file: File) => {
    let content: string;
    try {
      content = decodeSrt(await file.arrayBuffer());
    } catch {
      return onStatus('That file is not UTF-8. Save it as UTF-8 and import it again.');
    }
    const parsedCues = parseSrt(content);
    const made = parsedCues.map((cue) => {
      const duration = cue.end - cue.start;
      const clip: TimelineClipState = {
        id: crypto.randomUUID(),
        trackId: 'text-1',
        type: 'text',
        src: '',
        name: cue.text,
        secondaryText: cue.secondaryText,
        speakerId: cue.speakerId,
        detectedGender: cue.gender,
        startTime: cue.start,
        duration,
        inPoint: 0,
        outPoint: duration,
        color: '#B85D19',
        captionLanguage: hasKhmer(cue.text) ? 'km' : 'en',
        transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
      };
      return applyPreset(clip, preset);
    });
    if (!made.length) return onStatus('No subtitles were found in that file.');
    const importedSpeakers = [
      ...new Map(
        parsedCues
          .filter((c) => c.speakerId)
          .map((c) => [
            c.speakerId!,
            { speakerId: c.speakerId!, gender: c.gender ?? 'unknown', confidence: c.gender ? 0.9 : 0 },
          ])
      ).values(),
    ];
    if (importedSpeakers.length > 0) {
      useDubStore.getState().applyDetectedSpeakers(projectKey(useProjectStore.getState()), importedSpeakers);
    }
    const from = Math.min(...made.map((c) => c.startTime));
    const to = Math.max(...made.map((c) => c.startTime + c.duration));
    const replaced = useTimelineStore
      .getState()
      .clips.filter((c) => isCaption(c) && c.startTime >= from - 0.001 && c.startTime < to).length;
    useTimelineStore.getState().addCaptions(made, from, to);
    const long = made.filter((c) => splitCaption(c, layout).length > 1).length;
    onStatus(
      `Imported ${made.length} captions${replaced ? `, replacing ${replaced}` : ''}.${
        long ? ` ${long} exceed your line limit; auto-split them in Timing.` : ''
      }`
    );
  };

  const save = async (format: 'srt' | 'ass') => {
    const text = useTimelineStore.getState().clips.filter((c) => c.type === 'text');
    const content =
      format === 'srt'
        ? generateSrtSubtitles(text)
        : generateAssSubtitles({ clips: text, resolution: { width: 1920, height: 1080 } }, { highlightMode, highlightColor });
    if (!window.kdmv) return onStatus('Saving works only in the desktop app.');
    const result = await window.kdmv.exportCaptions({ content, format });
    if (result.ok) onStatus(`Saved to ${result.filePath}`);
  };

  return (
    <div className="modal-actions">
      <input
        ref={input}
        type="file"
        accept=".srt"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void load(file);
        }}
      />
      <Button onClick={() => input.current?.click()}>
        <Upload size={13} /> {tr('Import .srt')}
      </Button>
      {hasText && (
        <>
          <select
            className="design-select"
            aria-label={tr('ASS highlight export mode')}
            value={highlightMode}
            onChange={(e) => setHighlightMode(e.target.value as 'none' | 'word' | 'phrase' | 'segment')}
          >
            <option value="none">{tr('No highlight')}</option>
            <option value="word">{tr('Word highlight')}</option>
            <option value="phrase">{tr('Phrase highlight')}</option>
            <option value="segment">{tr('Segment highlight')}</option>
          </select>
          {highlightMode !== 'none' && (
            <input
              type="color"
              aria-label={tr('ASS highlight color')}
              title={tr('Highlight color')}
              value={highlightColor}
              onChange={(e) => setHighlightColor(e.target.value)}
            />
          )}
          <Button onClick={() => void save('srt')}>
            <Download size={13} /> {tr('Save .srt')}
          </Button>
          <Button onClick={() => void save('ass')}>
            <Download size={13} /> {tr('Save .ass')}
          </Button>
        </>
      )}
    </div>
  );
}
