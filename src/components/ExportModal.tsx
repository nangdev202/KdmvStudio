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
        setError(r.error ?? 'Export failed');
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

  const start = () => {
    setError('');
    setProgress(0);
    setRunning(true);
    const size =
      aspectRatio === '9:16'
        ? { width: 1080, height: 1920 }
        : aspectRatio === '1:1'
        ? { width: 1080, height: 1080 }
        : aspectRatio === '4:3'
        ? { width: 1440, height: 1080 }
        : { width: 1920, height: 1080 };
    const shown = clips.filter((c) => c.type === 'text' && !tracks.find((t) => t.id === c.trackId)?.hidden);
    const subtitles =
      includeSubtitles && shown.length
        ? generateAssSubtitles({ tracks, clips: shown, resolution: size }, karaoke ? {} : { karaokeHighlight: false })
        : undefined;
    window.kdmv
      ?.startFfmpegExport({
        project: { tracks, clips, autoDucking },
        options: { resolution, fps, crf, preset, aspectRatio, hardwareAcceleration: hwAccel },
        duckMusicDb: autoDucking?.enabled ? autoDucking.duckDb : 0,
        duckAttackMs: autoDucking?.attackMs,
        duckReleaseMs: autoDucking?.releaseMs,
        preserveOriginalAudio: true,
        subtitles,
      })
      .catch((e) => {
        setRunning(false);
        setError(String(e));
      });
  };

  const missingLibass = Boolean(includeSubtitles && textClipsCount > 0 && ffmpegStatus?.installed && !ffmpegStatus.canDrawText);

  return (
    <Modal title="Export Video" onClose={onClose}>
      {/* Compact Timeline Summary Bar */}
      <div className="exp-summary-bar">
        <span>
          <Film size={13} /> {clips.length} clips · {formatTime(totalDuration)}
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
            <b>{p.label}</b>
            <span>{p.sub}</span>
          </button>
        ))}
      </div>

      <PanelSection title="Output Settings">
        <div className="vts-row-2">
          <label className="modal-field">
            Resolution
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

        <SliderInput label="Quality CRF" value={crf} min={16} max={32} onChange={setCrf} />

        <label className="modal-field">
          Encoding Speed
          <select className="design-select" value={preset} onChange={(e) => setPreset(e.target.value)} disabled={running}>
            <option value="veryfast">veryfast (Quick)</option>
            <option value="medium">medium (Balanced)</option>
            <option value="slow">slow (Best Compression)</option>
          </select>
        </label>

        {hwEncoderName !== 'libx264' && (
          <label className="check" style={{ marginBottom: 8 }}>
            <input type="checkbox" checked={hwAccel} onChange={(e) => setHwAccel(e.target.checked)} disabled={running} />
            <span>
              Hardware GPU Encoding (<code>{hwEncoderName}</code> — 5–10× faster)
            </span>
          </label>
        )}

        {textClipsCount > 0 && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
            <Button variant={includeSubtitles ? 'primary' : 'secondary'} onClick={() => setIncludeSubtitles(!includeSubtitles)}>
              Burn-in Subtitles ({textClipsCount})
            </Button>
            {includeSubtitles && (
              <Button variant={karaoke ? 'primary' : 'secondary'} onClick={() => setKaraoke(!karaoke)}>
                <Sparkles size={13} /> Karaoke Highlight
              </Button>
            )}
          </div>
        )}

        <small className="muted tabular-nums">
          Audio: VO {roles.dialogue} · BGM {roles.music} · SFX {roles.sfx} ·{' '}
          {autoDucking?.enabled && roles.dialogue && roles.music ? 'Auto-Ducking ON' : 'Direct Mix'}
        </small>
      </PanelSection>

      {missingLibass && (
        <div className="exp-warn-box">
          <TriangleAlert size={14} />
          <span>
            Installed FFmpeg ({ffmpegStatus?.version}) lacks <code>libass</code> for burned-in text. Turn off Burn-in Subtitles or install{' '}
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
            <Button onClick={() => window.kdmv?.cancelFfmpegExport()}>Cancel Export</Button>
          </div>
        </div>
      )}

      {error && <p className="proxy-error">{error}</p>}

      {output && !running && (
        <div className="modal-actions" style={{ flexWrap: 'wrap' }}>
          <span className="muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flex: 1 }}>
            <CheckCircle2 size={14} color="#34d399" /> Saved to {output}
            {skipped.length > 0 && `. Skipped: ${skipped.join(', ')}.`}
          </span>
          <Button onClick={() => window.kdmv?.openExportFolder(output)}>
            <FolderOpen size={14} /> Open Folder
          </Button>
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </div>
      )}

      {!window.kdmv && <p className="proxy-error">Export works only in the desktop app.</p>}

      {!running && !output && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={start} disabled={!clips.length || missingLibass}>
            Start Export MP4
          </Button>
        </div>
      )}
    </Modal>
  );
}
