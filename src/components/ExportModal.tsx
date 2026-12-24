import { tr, trMessage } from '../i18n';
import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Film, FolderOpen, Sparkles, TriangleAlert } from 'lucide-react';
import { useTimelineStore } from '../store/useTimelineStore';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { PanelSection } from './ui/PanelSection';
import { SliderInput } from './ui/SliderInput';
import { generateAssSubtitles } from '../utils/assSubtitles';
import { useSettingsStore } from '../store/useSettingsStore';
import type { AspectRatio } from '../types/editor';
import { getAudioRoleBadgeMeta } from '../utils/audioRoleBadge';
import { formatTime } from '../utils/formatTime';
import { generateSrtSubtitles } from '../utils/srtSubtitles';
import { lutsForExport } from '../utils/lutCache';
import { targetOf } from '../utils/loudness';
import { useMasteringStore } from '../store/useMasteringStore';
import { LoudnessPanel } from './LoudnessPanel';
import { RenderQueue, type QueueOutput } from './RenderQueue';
import type { RenderPresetId } from '../types/renderQueue';

interface ExportPreset {
  id: string;
  label: string;
  sub: string;
  resolution: '720p' | '1080p' | '4K';
  fps: 24 | 30 | 60;
  crf: number;
  preset: 'veryfast' | 'medium' | 'slow';
}

const EXPORT_PRESETS: ExportPreset[] = [
  { id: 'youtube', label: 'YouTube HD', sub: '1080p · 30fps', resolution: '1080p', fps: 30, crf: 20, preset: 'medium' },
  { id: 'social', label: 'TikTok / Reels', sub: '1080p · 60fps', resolution: '1080p', fps: 60, crf: 21, preset: 'medium' },
  { id: 'master4k', label: '4K Master', sub: '2160p · HQ', resolution: '4K', fps: 30, crf: 18, preset: 'slow' },
  { id: 'draft', label: 'Fast Draft', sub: '720p · Quick', resolution: '720p', fps: 30, crf: 26, preset: 'veryfast' },
];

export function ExportModal({ onClose, aspectRatio }: { onClose: () => void; aspectRatio: AspectRatio }) {
  const clips = useTimelineStore((s) => s.clips);
  const tracks = useTimelineStore((s) => s.tracks);
  const autoDucking = useTimelineStore((s) => s.autoDucking);
  const defaults = useSettingsStore.getState();

  const [activePreset, setActivePreset] = useState<string>('youtube');
  const [resolution, setResolution] = useState<string>(defaults.resolution);
  const [fps, setFps] = useState<number>(defaults.fps);
  const [crf, setCrf] = useState(defaults.crf);
  const [preset, setPreset] = useState<string>(defaults.preset);
  const [instrumentalOnly, setInstrumentalOnly] = useState(false);
  const [hwAccel, setHwAccel] = useState<boolean>(defaults.hardwareAcceleration);
  const [hwEncoderName, setHwEncoderName] = useState<string>('libx264');
  const [includeSubtitles, setIncludeSubtitles] = useState(clips.some((c) => c.type === 'text'));
  const [karaoke, setKaraoke] = useState(clips.some((c) => c.type === 'text'));
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [output, setOutput] = useState('');
  const [error, setError] = useState('');
  const [skipped, setSkipped] = useState<string[]>([]);
  const [ffmpegStatus, setFfmpegStatus] = useState<{ installed: boolean; version?: string; canDrawText?: boolean } | null>(null);

  const totalDuration = useMemo(
    () => Math.max(0, ...clips.map((c) => c.startTime + c.duration)),
    [clips]
  );

  const textClipsCount = useMemo(
    () => clips.filter((c) => c.type === 'text' && !tracks.find((t) => t.id === c.trackId)?.hidden).length,
    [clips, tracks]
  );

  const roles = useMemo(
    () =>
      clips
        .filter((c) => c.type === 'audio' || c.type === 'video')
        .reduce(
          (a, c) => {
            const t = tracks.find((x) => x.id === c.trackId);
            if (t) {
              const r = getAudioRoleBadgeMeta(t, c).role;
              a[r]++;
            }
            return a;
          },
          { dialogue: 0, music: 0, sfx: 0 }
        ),
    [clips, tracks]
  );

  useEffect(() => {
    window.kdmv
      ?.deviceProfile()
      .then((p) => {
        setHwEncoderName(p.hwEncoder);
        if (!p.hasHwEncoder) setHwAccel(false);
      })
      .catch(() => {});

    window.kdmv
      ?.ffmpegStatus()
      .then((res) => {
        setFfmpegStatus(res);
        if (res.installed && !res.canDrawText) {
          setIncludeSubtitles(false);
        }
      })
      .catch(() => setFfmpegStatus({ installed: false }));

    const a = window.kdmv?.onExportProgress((p) => setProgress(p.percent));
    const b = window.kdmv?.onExportComplete((r) => {
      setRunning(false);
      if (r.ok) {
        setOutput(r.output ?? '');
        setSkipped(r.skipped ?? []);
      } else if (!r.canceled) {
        setError(r.error ?? tr("Export failed"));
      }
    });
    return () => {
      a?.();
      b?.();
    };
  }, []);

  const applyPreset = (p: ExportPreset) => {
    setActivePreset(p.id);
    setResolution(p.resolution);
    setFps(p.fps);
    setCrf(p.crf);
    setPreset(p.preset);
  };

  const loudnessTarget = useMasteringStore((s) => s.target);

  const shownCaptions = () => clips.filter((c) => c.type === 'text' && !tracks.find((t) => t.id === c.trackId)?.hidden);
  const assText = (ratio: string = aspectRatio) => {
    const size =
      ratio === '9:16'
        ? { width: 1080, height: 1920 }
        : ratio === '1:1'
        ? { width: 1080, height: 1080 }
        : ratio === '4:3'
        ? { width: 1440, height: 1080 }
        : { width: 1920, height: 1080 };
    return generateAssSubtitles({ tracks, clips: shownCaptions(), resolution: size }, karaoke ? {} : { karaokeHighlight: false });
  };

  const start = async () => {
    setError('');
    setProgress(0);
    setRunning(true);
    try {
      await window.kdmv?.startFfmpegExport({
        project: { tracks, clips, autoDucking },
        options: { resolution, fps, crf, preset, aspectRatio, instrumentalOnly, hardwareAcceleration: hwAccel },
        duckMusicDb: autoDucking?.enabled ? autoDucking.duckDb : 0,
        duckAttackMs: autoDucking?.attackMs,
        duckReleaseMs: autoDucking?.releaseMs,
        preserveOriginalAudio: true,
        subtitles: includeSubtitles && shownCaptions().length ? assText() : undefined,
        luts: await lutsForExport(clips),
        loudness: targetOf(loudnessTarget),
      });
    } catch (e) {
      setRunning(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const noCaptions = textClipsCount ? undefined : tr('no captions on the timeline');
  const queueOutputs: QueueOutput[] = [
    { id: 'h264-master-1080p', label: tr("H.264 master (1080p, high quality)") },
    { id: 'h264-social-9x16', label: aspectRatio === '9:16' ? tr("Social 9:16 (H.264)") : tr("Social 9:16 (H.264, centre crop)") },
    { id: 'prores-4444-alpha', label: tr("ProRes 4444 with alpha (.mov)") },
    { id: 'vp9-webm-alpha', label: tr("VP9 with alpha (.webm)") },
    { id: 'sidecar-srt', label: tr("SRT sidecar"), unavailable: noCaptions },
    { id: 'sidecar-ass', label: tr("ASS sidecar (styled)"), unavailable: noCaptions },
  ];

  const addToQueue = async (ids: RenderPresetId[]) => {
    const burn = includeSubtitles && shownCaptions().length > 0;
    const subtitles = burn ? assText() : undefined;
    const base = { resolution, fps, aspectRatio, instrumentalOnly, hardwareAcceleration: hwAccel };
    const jobs = ids.map((id) => {
      const label = queueOutputs.find((o) => o.id === id)!.label;
      const preset = id;
      if (id === 'h264-master-1080p') return { preset, label, suffix: '', ext: 'mp4', subtitles, options: { ...base, resolution: '1080p', crf: 18, preset: 'slow' } };
      if (id === 'h264-social-9x16') {
        // A wider picture is drawn 1920 high and cut to the middle; its captions are laid out for the cut frame.
        const crop = aspectRatio === '9:16' ? {} : { resolution: '1920p', crop: '9:16' };
        return { preset, label, suffix: '-social', ext: 'mp4', subtitles: burn ? assText('9:16') : undefined, options: { ...base, resolution: '1080p', ...crop, crf: 21, preset: 'medium' } };
      }
      if (id === 'prores-4444-alpha') return { preset, label, suffix: '-alpha', ext: 'mov', subtitles, options: { ...base, alpha: 'prores' } };
      if (id === 'vp9-webm-alpha') return { preset, label, suffix: '-alpha', ext: 'webm', subtitles, options: { ...base, alpha: 'webm', crf: 28 } };
      const ext = id === 'sidecar-srt' ? 'srt' : 'ass';
      return { preset, label, suffix: '', ext, content: ext === 'srt' ? generateSrtSubtitles(shownCaptions()) : assText() };
    });
    await window.kdmv?.renderQueueEnqueue({
      jobs,
      project: { tracks, clips, autoDucking },
      luts: await lutsForExport(clips),
      loudness: targetOf(loudnessTarget),
    });
  };

  const missingLibass = Boolean(includeSubtitles && textClipsCount > 0 && ffmpegStatus?.installed && !ffmpegStatus.canDrawText);

  return (
    <Modal title={tr("Export Video")} onClose={onClose}>
      {/* Compact Timeline Summary Bar */}
      <div className="exp-summary-bar">
        <span>
          <Film size={13} /> {clips.length}{' '}{tr("clips ·")}{' '}{formatTime(totalDuration)}
        </span>
        <span>
          {resolution} · {fps}fps · {aspectRatio}
        </span>
      </div>

      {/* 1-Click Platform Presets */}
      <div className="exp-presets">
        {EXPORT_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`exp-preset-btn ${activePreset === p.id ? 'active' : ''}`}
            onClick={() => applyPreset(p)}
            disabled={running}
          >
            <b>{tr(p.label)}</b>
            <span>{tr(p.sub)}</span>
          </button>
        ))}
      </div>

      <PanelSection title={tr("Output Settings")}>
        <div className="vts-row-2">
          <label className="modal-field">
            {tr("Resolution")}
            <select
              className="design-select"
              value={resolution}
              onChange={(e) => {
                setActivePreset('custom');
                setResolution(e.target.value);
              }}
              disabled={running}
            >
              <option>720p</option>
              <option>1080p</option>
              <option>4K</option>
            </select>
          </label>
          <label className="modal-field">
            FPS
            <select
              className="design-select"
              value={fps}
              onChange={(e) => {
                setActivePreset('custom');
                setFps(Number(e.target.value));
              }}
              disabled={running}
            >
              <option value="24">24</option>
              <option value="30">30</option>
              <option value="60">60</option>
            </select>
          </label>
        </div>

        <SliderInput label={tr("Quality CRF")} value={crf} min={16} max={32} onChange={setCrf} />

        <label className="modal-field">
          {tr("Encoding Speed")}
          <select className="design-select" value={preset} onChange={(e) => setPreset(e.target.value)} disabled={running}>
            <option value="veryfast">{tr("veryfast (Quick)")}</option>
            <option value="medium">{tr("medium (Balanced)")}</option>
            <option value="slow">{tr("slow (Best Compression)")}</option>
          </select>
        </label>

        <label className="check">
          <input type="checkbox" checked={instrumentalOnly} disabled={running} onChange={e => setInstrumentalOnly(e.target.checked)} />
          Instrumental / Music + SFX Only
        </label>
        <small>Excludes VO. Demucs separates mixed video audio and may remove singing. Tag songs as Music.</small>
        {hwEncoderName !== 'libx264' && (
          <label className="check" style={{ marginBottom: 8 }}>
            <input type="checkbox" checked={hwAccel} onChange={(e) => setHwAccel(e.target.checked)} disabled={running} />
            <span>
              {tr("Hardware GPU Encoding (")}<code>{hwEncoderName}</code>{' '}{tr("— 5–10× faster)")}
            </span>
          </label>
        )}

        {textClipsCount > 0 && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
            <Button variant={includeSubtitles ? 'primary' : 'secondary'} onClick={() => setIncludeSubtitles(!includeSubtitles)}>
              {tr("Burn-in Subtitles (")}{textClipsCount})
            </Button>
            {includeSubtitles && (
              <Button variant={karaoke ? 'primary' : 'secondary'} onClick={() => setKaraoke(!karaoke)}>
                <Sparkles size={13} />{' '}{tr("Karaoke Highlight")}
              </Button>
            )}
          </div>
        )}

        <small className="muted tabular-nums">
          {tr("Audio: VO")}{' '}{roles.dialogue} · BGM {roles.music} · SFX {roles.sfx} ·{' '}
          {autoDucking?.enabled && roles.dialogue && roles.music ? tr("Auto-Ducking ON") : tr("Direct Mix")}
        </small>
      </PanelSection>

      <PanelSection title={tr("Mastering")}>
        <LoudnessPanel disabled={running} />
      </PanelSection>

      <RenderQueue outputs={queueOutputs} disabled={!clips.length || missingLibass} onAdd={addToQueue} />

      {missingLibass && (
        <div className="exp-warn-box">
          <TriangleAlert size={14} />
          <span>
            {tr("Installed FFmpeg (")}{ffmpegStatus?.version}{tr(") lacks")}{' '}<code>libass</code>{' '}{tr("for burned-in text. Turn off Burn-in Subtitles or install")}{' '}
            <code>ffmpeg-full</code>.
          </span>
        </div>
      )}

      {running && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="progress-track">
            <i style={{ width: `${progress}%` }} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="timecode">{Math.round(progress)}%</span>
            <Button onClick={() => window.kdmv?.cancelFfmpegExport()}>{tr("Cancel Export")}</Button>
          </div>
        </div>
      )}

      {error && <p className="proxy-error">{trMessage(error)}</p>}

      {output && !running && (
        <div className="modal-actions" style={{ flexWrap: 'wrap' }}>
          <span className="muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flex: 1 }}>
            <CheckCircle2 size={14} color="#34d399" />{' '}{tr("Saved to")}{' '}{output}
            {skipped.length > 0 && `. Skipped: ${skipped.join(', ')}.`}
          </span>
          <Button onClick={() => window.kdmv?.openExportFolder(output)}>
            <FolderOpen size={14} />{' '}{tr("Open Folder")}
          </Button>
          <Button variant="primary" onClick={onClose}>
            {tr("Done")}
          </Button>
        </div>
      )}

      {!window.kdmv && <p className="proxy-error">{tr("Export works only in the desktop app.")}</p>}

      {!running && !output && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
          <Button onClick={onClose}>{tr("Cancel")}</Button>
          <Button variant="primary" onClick={() => void start()} disabled={!clips.length || missingLibass}>
            {tr("Start Export MP4")}
          </Button>
        </div>
      )}
    </Modal>
  );
}
