import { useEffect, useRef, useState } from 'react';
import {
  Captions,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FilePlus2,
  Film,
  FolderOpen,
  HelpCircle,
  Home,
  Languages,
  Layers3,
  LayoutTemplate,
  Link2,
  Maximize2,
  Menu,
  Mic,
  Music2,
  Pause,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  Settings2,
  Sparkles,
  Sticker,
  Trash2,
  Type,
  Undo2,
  Unlink2,
  Volume2,
  VolumeX,
  ZoomIn,
} from 'lucide-react';
import { isDirty, useProjectStore } from '../store/useProjectStore';
import { VoiceRecorder } from './VoiceRecorder';
import { TimelineClip } from './TimelineClip';
import { MediaPanel } from './MediaPanel';
import { addMediaToTimeline, useMediaStore } from '../store/useMediaStore';
import { PreviewCanvas } from './PreviewCanvas';
import { Inspector } from './Inspector';
import { ExportModal } from './ExportModal';
import { TextTabPanel } from './TextTabPanel';
import { StickersPanel } from './StickersPanel';
import { EffectsTab } from './sidebar/EffectsTab';
import { presetById } from '../utils/effects';
import { TransitionPanel } from './TransitionPanel';
import { CaptionsModal } from './CaptionsModal';
import { AudioGenerateModal } from './AudioGenerateModal';
import { TranslatorSegmentsInspector, TranslatorSidebar } from './TranslatorPanel';
import { Button } from './ui/Button';
import { useEditorStore } from '../store/editorStore';
import { useTimelineStore } from '../store/useTimelineStore';
import type { AssetTab, TrackKind } from '../types/editor';
import type { AudioGenMode } from '../types/audioGen';
import { formatTime } from '../utils/formatTime';
import { readAudio } from '../utils/ai';
import { detectAudioBeats } from '../utils/beatDetection';
import { isLocalPath, mediaKind } from '../utils/media';
import { speedOf } from '../utils/trim';

const tabs: { label: AssetTab; icon: React.ElementType }[] = [
  { label: 'Media', icon: Film },
  { label: 'Audio', icon: Music2 },
  { label: 'Text', icon: Type },
  { label: 'Captions', icon: Captions },
  { label: 'Translate', icon: Languages },
  { label: 'Stickers', icon: Sticker },
  { label: 'Effects', icon: Sparkles },
  { label: 'Transitions', icon: Layers3 },
];

export function Editor() {
  const { state, setTab, togglePlay, setRatio, go } = useEditorStore();
  const { title, notice, setTitle, newProject, saveProject, openProject } = useProjectStore();
  const previewArea = useRef<HTMLDivElement>(null);
  const tracksScroll = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const timeline = useTimelineStore();
  const frame = useRef<number | undefined>(undefined);
  const total = Math.max(42, ...timeline.clips.map((c) => c.startTime + c.duration));
  const start = useRef(0);
  const origin = useRef(0);

  const [captionsModal, setCaptionsModal] = useState<{ open: boolean; tab?: 'generate' | 'edit' | 'timing' | 'style' | 'translate' | 'voiceover' }>({ open: false });
  const [audioGenModal, setAudioGenModal] = useState<{ open: boolean; mode?: AudioGenMode }>({ open: false });
  const [showExport, setShowExport] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(title);
  const [sidebar, setSidebar] = useState(312);
  const [inspector, setInspector] = useState(304);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [masterMuted, setMasterMuted] = useState(false);
  const [detectingBeats, setDetectingBeats] = useState(false);

  useEffect(() => {
    if (!menuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    window.addEventListener('mousedown', onOutside);
    return () => window.removeEventListener('mousedown', onOutside);
  }, [menuOpen]);

  useEffect(() => {
    const ignore = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    };
    window.addEventListener('dragover', ignore);
    window.addEventListener('drop', ignore);
    return () => {
      window.removeEventListener('dragover', ignore);
      window.removeEventListener('drop', ignore);
    };
  }, []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const target = e.target as HTMLElement;
      const typing = target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
      if (typing && !(mod && ['s', 'o'].includes(e.key.toLowerCase()))) return;
      if (target.closest('.ui-modal') && !(mod && ['s', 'o', 'z'].includes(e.key.toLowerCase()))) return;
      if (e.code === 'Space' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (e.key.toLowerCase() === 'm' && !mod) {
        e.preventDefault();
        timeline.toggleBeatMarker(timeline.playheadTime);
      } else if (e.key.toLowerCase() === 'j' && !mod) {
        timeline.setPlayhead(timeline.playheadTime - 1);
      } else if (e.key.toLowerCase() === 'l' && !mod) {
        timeline.setPlayhead(timeline.playheadTime + 1);
      } else if ((mod && e.key.toLowerCase() === 'b') || (!mod && e.key.toLowerCase() === 's')) {
        e.preventDefault();
        timeline.splitClipAtPlayhead();
      } else if (!mod && e.key === '[') {
        const clip = timeline.clips.find((c) => c.id === timeline.selectedClipId);
        if (clip && timeline.playheadTime > clip.startTime && timeline.playheadTime < clip.startTime + clip.duration - 0.1) {
          e.preventDefault();
          const delta = timeline.playheadTime - clip.startTime;
          timeline.editClips((list) =>
            list.map((c) =>
              c.id === clip.id
                ? {
                    ...c,
                    startTime: timeline.playheadTime,
                    inPoint: c.inPoint + delta * speedOf(c),
                    duration: Math.max(0.1, c.duration - delta),
                  }
                : c
            )
          );
        }
      } else if (!mod && e.key === ']') {
        const clip = timeline.clips.find((c) => c.id === timeline.selectedClipId);
        if (clip && timeline.playheadTime > clip.startTime + 0.1 && timeline.playheadTime < clip.startTime + clip.duration) {
          e.preventDefault();
          const nextDur = Math.max(0.1, timeline.playheadTime - clip.startTime);
          timeline.editClips((list) =>
            list.map((c) =>
              c.id === clip.id
                ? {
                    ...c,
                    duration: nextDur,
                    outPoint: c.inPoint + nextDur * speedOf(c),
                  }
                : c
            )
          );
        }
      } else if (!mod && e.key === '0') {
        e.preventDefault();
        zoomToFit();
      } else if (mod && e.key.toLowerCase() === 'c') {
        timeline.copySelected();
      } else if (mod && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        timeline.paste();
      } else if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        timeline.duplicateSelected();
      } else if (mod && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        timeline.toggleLinkClips();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (e.shiftKey) timeline.rippleDeleteSelected();
        else timeline.deleteSelected();
      } else if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        e.shiftKey ? timeline.redo() : timeline.undo();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        timeline.setPlayhead(timeline.playheadTime + (e.key === 'ArrowLeft' ? -1 : 1) / 30);
      } else if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveProject(e.shiftKey);
      } else if (mod && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        void openProject();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [state.isPlaying, timeline]);

  useEffect(() => {
    if (!state.isPlaying) {
      if (frame.current) cancelAnimationFrame(frame.current);
      return;
    }
    origin.current = timeline.playheadTime;
    start.current = performance.now();
    const tick = (now: number) => {
      const delta = ((now - start.current) / 1000) * playbackSpeed;
      const t = origin.current + delta;
      timeline.setPlayhead(Math.max(0, Math.min(total, t)));
      if (t < total) frame.current = requestAnimationFrame(tick);
      else togglePlay();
    };
    frame.current = requestAnimationFrame(tick);
    return () => {
      if (frame.current) cancelAnimationFrame(frame.current);
    };
  }, [state.isPlaying, playbackSpeed]);

  const px = (seconds: number) => seconds * timeline.zoom;

  const startScrubRuler = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const updateAt = (clientX: number) => {
      const box = el.getBoundingClientRect();
      timeline.setCurrentTime(Math.max(0, (clientX - box.left) / timeline.zoom));
    };
    updateAt(e.clientX);
    const move = (ev: PointerEvent) => updateAt(ev.clientX);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const runRealBeatDetection = async () => {
    const { clips, selectedClipId } = useTimelineStore.getState();
    const candidate =
      clips.find((c) => c.id === selectedClipId && isLocalPath(c.src) && mediaKind(c.src) !== 'image') ??
      clips.find((c) => c.type === 'audio' && isLocalPath(c.src)) ??
      clips.find((c) => c.type === 'video' && isLocalPath(c.src) && mediaKind(c.src) !== 'image');
    if (!candidate) return timeline.detectBeats();
    setDetectingBeats(true);
    try {
      const spd = speedOf(candidate);
      const pcm = await readAudio(candidate.src, candidate.inPoint, candidate.duration * spd);
      const beats = detectAudioBeats(pcm, 16000, candidate.startTime, { speed: spd });
      if (beats.length) timeline.setBeatMarkers(beats);
      else timeline.detectBeats();
    } catch {
      timeline.detectBeats();
    } finally {
      setDetectingBeats(false);
    }
  };

  const zoomToFit = () => {
    const width = tracksScroll.current?.clientWidth ?? 900;
    const contentEnd = Math.max(10, ...timeline.clips.map((c) => c.startTime + c.duration));
    timeline.setZoom(Math.max(8, Math.min(80, Math.floor((width - 40) / contentEnd))));
  };

  const handleDrop = (e: React.DragEvent, trackId: string) => {
    e.preventDefault();
    const effectId = e.dataTransfer.getData('effect');
    const preset = presetById(effectId) ?? timeline.customEffectPresets.find((p) => p.id === effectId);
    const effectTrack = timeline.tracks.find((t) => t.id === trackId)?.type === 'effect';
    if (preset) {
      const time = Math.max(0, (e.clientX - e.currentTarget.getBoundingClientRect().left) / timeline.zoom);
      const under = timeline.clips.find((c) => c.trackId === trackId && time >= c.startTime && time < c.startTime + c.duration);
      if (under) timeline.addClipEffect(under.id, preset);
      else if (effectTrack) timeline.addEffectClip(preset, timeline.snapTime(time));
      return;
    }
    if (effectTrack) return;
    const transition = e.dataTransfer.getData('transition');
    if (transition) {
      const meta = JSON.parse(transition);
      const clips = timeline.clips.filter((c) => c.trackId === trackId && c.type !== 'audio').sort((a, b) => a.startTime - b.startTime);
      const at = (e.clientX - e.currentTarget.getBoundingClientRect().left) / timeline.zoom;
      const pair = clips.reduce((best, c, i) => {
        const n = clips[i + 1];
        return n && Math.abs(c.startTime + c.duration - at) < (best.length ? Math.abs(best[0].startTime + best[0].duration - at) : Infinity) ? [c, n] : best;
      }, [] as any[]);
      if (pair.length === 2) timeline.addTransition({ ...meta, clipAId: pair[0].id, clipBId: pair[1].id });
      return;
    }
    const at = timeline.snapTime(Math.max(0, (e.clientX - e.currentTarget.getBoundingClientRect().left) / timeline.zoom));
    const item = useMediaStore.getState().items.find((i) => i.id === e.dataTransfer.getData('media'));
    timeline.setSnapGuide(null);
    if (item) {
      addMediaToTimeline(item, trackId, at);
      return;
    }
    if (e.dataTransfer.files.length) {
      void useMediaStore.getState().importFiles(e.dataTransfer.files);
      return;
    }
  };

  const selectedTrackId = timeline.clips.find((c) => c.id === timeline.selectedClipId)?.trackId ?? 'video-1';

  return (
    <main className="app">
      <header className="topbar ed-topbar">
        <div className="ed-topbar-left">
          <button className="brand brand-link" title="Home" onClick={() => go('home')}>
            <div className="brandmark">K</div>
            <span>
              Kdmv<b>Studio</b>
            </span>
          </button>

          <div className="ed-menu-wrap" ref={menuRef}>
            <button
              className={`ed-menu-trigger ${menuOpen ? 'open' : ''}`}
              onClick={() => setMenuOpen((o) => !o)}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
            >
              <Menu size={14} />
              <span>Menu</span>
              <ChevronDown size={12} />
            </button>

            {menuOpen && (
              <div className="ed-menu-pop" role="menu">
                <button
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    newProject();
                  }}
                >
                  <FilePlus2 size={14} /> <span>New Project</span>
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    void openProject();
                  }}
                >
                  <FolderOpen size={14} /> <span>Open Project…</span> <kbd>⌘O</kbd>
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    void saveProject();
                  }}
                >
                  <Save size={14} /> <span>Save</span> <kbd>⌘S</kbd>
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    void saveProject(true);
                  }}
                >
                  <Save size={14} /> <span>Save As…</span> <kbd>⇧⌘S</kbd>
                </button>
                <div className="ed-menu-divider" />
                <button
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    go('home');
                  }}
                >
                  <Home size={14} /> <span>Home / Projects</span>
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    go('templates');
                  }}
                >
                  <LayoutTemplate size={14} /> <span>Templates</span>
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    go('settings');
                  }}
                >
                  <Settings2 size={14} /> <span>Settings</span>
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    go('help');
                  }}
                >
                  <HelpCircle size={14} /> <span>Help &amp; Shortcuts</span>
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="ed-topbar-center">
          <div className="project-name">
            {editingTitle ? (
              <input
                className="ed-title-input"
                autoFocus
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={() => {
                  setTitle(titleDraft);
                  setEditingTitle(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    setTitle(titleDraft);
                    setEditingTitle(false);
                  } else if (e.key === 'Escape') {
                    setEditingTitle(false);
                  }
                }}
              />
            ) : (
              <button
                type="button"
                className="ed-title-btn"
                title="Click to rename project"
                onClick={() => {
                  setTitleDraft(title);
                  setEditingTitle(true);
                }}
              >
                {title}
              </button>
            )}
            {isDirty() && (
              <span className="unsaved" title="Unsaved changes">
                ●
              </span>
            )}
          </div>
          {notice && (
            <span className="proxy-error top-notice" title={notice}>
              {notice}
            </span>
          )}
        </div>

        <div className="top-actions">
          <button className="export" onClick={() => setShowExport(true)}>
            <Download size={15} /> Export
          </button>
        </div>
      </header>

      <section className="workspace" style={{ '--inspector-width': `${inspector}px` } as React.CSSProperties}>
        <aside className="sidebar ed-rail-shell" style={{ width: sidebar }}>
          {/* Vertical CapCut-style Tool Rail */}
          <nav className="ed-rail" aria-label="Editor tools">
            {tabs.map((t) => (
              <button
                key={t.label}
                className={state.activeTab === t.label ? 'ed-rail-btn active' : 'ed-rail-btn'}
                onClick={() => setTab(t.label)}
                title={t.label}
              >
                <t.icon size={18} />
                <span>{t.label}</span>
              </button>
            ))}
          </nav>

          {/* Active Tool Drawer */}
          <div className="ed-drawer">
            <div className="panel-title">
              <span>{state.activeTab.toUpperCase()}</span>
              {state.activeTab === 'Media' && (
                <button
                  className="icon-btn"
                  title="Import media"
                  onClick={() => void useMediaStore.getState().pickFiles()}
                >
                  <Plus size={16} />
                </button>
              )}
            </div>

            <div className="ed-drawer-body">
              {state.activeTab === 'Audio' ? (
                <>
                  <div className="sidebar-action sidebar-action-stack">
                    <Button variant="primary" onClick={() => setAudioGenModal({ open: true, mode: 'tts' })}>
                      AI Audio Generator
                    </Button>
                    <Button onClick={() => setAudioGenModal({ open: true, mode: 'subtitles' })}>
                      Subtitles → Audio
                    </Button>
                  </div>
                  <VoiceRecorder />
                  <MediaPanel />
                </>
              ) : state.activeTab === 'Text' ? (
                <TextTabPanel />
              ) : state.activeTab === 'Captions' ? (
                <div className="ed-tool-cards">
                  <button className="ed-tool-card primary" onClick={() => setCaptionsModal({ open: true, tab: 'generate' })}>
                    <div className="ed-tool-icon">
                      <Captions size={17} />
                    </div>
                    <div>
                      <b>Auto Khmer Captions</b>
                      <span>Transcribe timeline speech into timed Khmer subtitles</span>
                    </div>
                  </button>

                  <button className="ed-tool-card" onClick={() => setAudioGenModal({ open: true, mode: 'subtitles' })}>
                    <div className="ed-tool-icon">
                      <Mic size={17} />
                    </div>
                    <div>
                      <b>Subtitles → Audio Dub</b>
                      <span>Synthesize Khmer AI voiceover clips from subtitle cues</span>
                    </div>
                  </button>

                  <button className="ed-tool-card" onClick={() => setCaptionsModal({ open: true, tab: 'translate' })}>
                    <div className="ed-tool-icon">
                      <Languages size={17} />
                    </div>
                    <div>
                      <b>Translate Subtitles</b>
                      <span>Batch translate captions into natural bilingual Khmer</span>
                    </div>
                  </button>

                  <button className="ed-tool-card" onClick={() => setCaptionsModal({ open: true, tab: 'style' })}>
                    <div className="ed-tool-icon">
                      <Sparkles size={17} />
                    </div>
                    <div>
                      <b>Caption Styles &amp; Edit</b>
                      <span>Customize Khmer fonts, karaoke highlight, and stroke</span>
                    </div>
                  </button>

                  <div className="ed-tool-divider" />

                  <button className="ed-tool-card studio" onClick={() => setTab('Translate')}>
                    <div className="ed-tool-icon">
                      <Languages size={17} />
                    </div>
                    <div>
                      <b>AI Khmer Translator &amp; Dub</b>
                      <span>Whisper + Gemini + Khmer Voice right inside the Editor</span>
                    </div>
                  </button>
                </div>
              ) : state.activeTab === 'Translate' ? (
                <TranslatorSidebar />
              ) : state.activeTab === 'Stickers' ? (
                <StickersPanel />
              ) : state.activeTab === 'Effects' ? (
                <EffectsTab />
              ) : state.activeTab === 'Transitions' ? (
                <TransitionPanel />
              ) : (
                <MediaPanel />
              )}
            </div>
          </div>
        </aside>

        <div
          className="resize-handle"
          onMouseDown={() => {
            const move = (ev: MouseEvent) => setSidebar(Math.max(220, Math.min(380, ev.clientX)));
            const up = () => {
              window.removeEventListener('mousemove', move);
              window.removeEventListener('mouseup', up);
            };
            window.addEventListener('mousemove', move);
            window.addEventListener('mouseup', up);
          }}
        />

        <div className="center">
          <div className="preview-toolbar">
            <div>
              <span className="muted">Preview</span>
              <span className="dot" />
              <span className="muted">1080p</span>
            </div>
            <div className="ratio">
              <span className="muted">Aspect ratio</span>
              {(['16:9', '9:16', '1:1', '4:3'] as const).map((r) => (
                <button className={state.aspectRatio === r ? 'selected' : ''} onClick={() => setRatio(r)} key={r}>
                  {r}
                </button>
              ))}
            </div>
            <button className="icon-btn" title="Full screen preview" onClick={() => void previewArea.current?.requestFullscreen()}>
              <Maximize2 size={16} />
            </button>
          </div>
          <div className="preview-area" ref={previewArea}>
            <PreviewCanvas
              ratio={state.aspectRatio}
              currentTime={timeline.playheadTime}
              playing={state.isPlaying}
              masterMuted={masterMuted}
              playbackSpeed={playbackSpeed}
            />
          </div>
          <div className="player-controls">
            <span className="timecode">
              {formatTime(timeline.playheadTime)} <span className="muted">/ {formatTime(total)}</span>
            </span>
            <div className="control-center">
              <button className="icon-btn" title="Back to start" onClick={() => timeline.setCurrentTime(0)}>
                <RotateCcw size={15} />
              </button>
              <button className="icon-btn" title="Previous frame (←)" onClick={() => timeline.setPlayhead(timeline.playheadTime - 1 / 30)}>
                <ChevronLeft size={16} />
              </button>
              <button className="play" onClick={togglePlay}>
                {state.isPlaying ? <Pause size={18} /> : <Play size={18} />}
              </button>
              <button className="icon-btn" title="Next frame (→)" onClick={() => timeline.setPlayhead(timeline.playheadTime + 1 / 30)}>
                <ChevronRight size={16} />
              </button>
            </div>
            <div className="control-right">
              <select
                className="speed-pill"
                aria-label="Preview speed"
                value={playbackSpeed}
                onChange={(e) => setPlaybackSpeed(Number(e.target.value))}
              >
                <option value={0.5}>0.5x</option>
                <option value={1}>1x</option>
                <option value={1.5}>1.5x</option>
                <option value={2}>2x</option>
              </select>
              <button
                className={masterMuted ? 'icon-btn active-tool' : 'icon-btn'}
                title={masterMuted ? 'Unmute preview' : 'Mute preview'}
                onClick={() => setMasterMuted((m) => !m)}
              >
                {masterMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
              </button>
            </div>
          </div>
        </div>

        <div
          className="resize-handle"
          onMouseDown={() => {
            const move = (ev: MouseEvent) => setInspector(Math.max(260, Math.min(420, window.innerWidth - ev.clientX)));
            const up = () => {
              window.removeEventListener('mousemove', move);
              window.removeEventListener('mouseup', up);
            };
            window.addEventListener('mousemove', move);
            window.addEventListener('mouseup', up);
          }}
        />
        {state.activeTab === 'Translate' ? <TranslatorSegmentsInspector /> : <Inspector />}
      </section>

      {audioGenModal.open && <AudioGenerateModal initialMode={audioGenModal.mode} onClose={() => setAudioGenModal({ open: false })} />}
      {captionsModal.open && <CaptionsModal initialTab={captionsModal.tab} onClose={() => setCaptionsModal({ open: false })} />}
      {showExport && <ExportModal aspectRatio={state.aspectRatio} onClose={() => setShowExport(false)} />}

      <section className="timeline">
        <div className="timeline-toolbar">
          <div className="timeline-title">
            <button className="icon-btn" title="Undo (⌘Z)" onClick={timeline.undo} disabled={!timeline.canUndo()}>
              <Undo2 size={15} />
            </button>
            <button className="icon-btn" title="Redo (⇧⌘Z)" onClick={timeline.redo} disabled={!timeline.canRedo()}>
              <Redo2 size={15} />
            </button>
            <span className="timeline-sep" />
            <span className="muted timecode">{formatTime(total)}</span>
            <button className="tool-btn" title="Split at playhead (⌘B)" onClick={timeline.splitClipAtPlayhead}>
              Split
            </button>
            <button className="tool-btn" title="Duplicate selected clip (⌘D)" onClick={timeline.duplicateSelected}>
              Duplicate
            </button>
            <button className="tool-btn" title="Hold frame for 2s" onClick={() => timeline.freezeFrame()}>
              Freeze
            </button>
            <button className="tool-btn" title="Delete and close gap (⇧⌫)" onClick={timeline.rippleDeleteSelected}>
              Ripple Del
            </button>
            <button className="tool-btn" title="Close gaps on active track" onClick={() => timeline.closeTrackGaps(selectedTrackId)}>
              Close Gaps
            </button>
            <button className="tool-btn" title="Delete selected (⌫)" onClick={timeline.deleteSelected}>
              Delete
            </button>
          </div>

          <div className="timeline-tools">
            <select
              className="speed-pill"
              aria-label="Add track"
              defaultValue=""
              onChange={(e) => {
                const kind = e.target.value as TrackKind;
                if (kind) timeline.addTrack(kind);
                e.target.value = '';
              }}
            >
              <option value="">+ Track</option>
              <option value="video">+ Video</option>
              <option value="overlay">+ Overlay / PiP</option>
              <option value="audio">+ Audio</option>
              <option value="text">+ Text / Subtitles</option>
              <option value="effect">+ Effect</option>
            </select>
            <button
              className={timeline.linkClips ? 'tool-btn active-tool' : 'tool-btn'}
              title="Move linked clips together (⌘G)"
              onClick={timeline.toggleLinkClips}
            >
              {timeline.linkClips ? <Link2 size={14} /> : <Unlink2 size={14} />} Link
            </button>
            <button className={timeline.snapEnabled ? 'tool-btn active-tool' : 'tool-btn'} onClick={timeline.toggleSnap}>
              Snap
            </button>
            <button className="tool-btn" title="Toggle beat marker at playhead (M)" onClick={() => timeline.toggleBeatMarker(timeline.playheadTime)}>
              Beat
            </button>
            <Button disabled={detectingBeats} onClick={() => void runRealBeatDetection()}>
              {detectingBeats ? 'Analyzing…' : 'Detect Beats'}
            </Button>
            <button className="tool-btn" title="Zoom to fit timeline" onClick={zoomToFit}>
              Fit
            </button>
            <button className="icon-btn" title="Timeline zoom" onClick={zoomToFit}>
              <ZoomIn size={16} />
            </button>
            <input type="range" min="8" max="80" value={timeline.zoom} onChange={(e) => timeline.setZoom(Number(e.target.value))} />
          </div>
        </div>

        <div className="timeline-body">
          <div className="track-labels">
            {timeline.tracks.map((t) => (
              <div className="track-label" key={t.id}>
                <span title={t.name}>{t.name.toUpperCase()}</span>
                <button title="Mute" className={t.muted ? 'active-tool' : ''} aria-pressed={!!t.muted} onClick={() => timeline.toggleTrack(t.id, 'muted')}>
                  M
                </button>
                <button title="Hide" className={t.hidden ? 'active-tool' : ''} aria-pressed={!!t.hidden} onClick={() => timeline.toggleTrack(t.id, 'hidden')}>
                  ◉
                </button>
                <button title="Lock" className={t.locked ? 'active-tool' : ''} aria-pressed={!!t.locked} onClick={() => timeline.toggleTrack(t.id, 'locked')}>
                  ⌑
                </button>
                {timeline.tracks.length > 1 && (
                  <button title="Remove track" onClick={() => timeline.removeTrack(t.id)}>
                    <Trash2 size={11} />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="tracks" ref={tracksScroll}>
            <div className="ruler" style={{ width: px(total) }} onPointerDown={startScrubRuler}>
              {Array.from({ length: Math.ceil(total / 5) }, (_, i) => i * 5).map((x) => (
                <span style={{ left: px(x) }} key={x}>
                  {formatTime(x)}
                </span>
              ))}
            </div>
            {timeline.tracks.map((track) => (
              <div
                className="track"
                style={{ width: px(total) }}
                key={track.id}
                onDragOver={(e) => {
                  e.preventDefault();
                  const box = e.currentTarget.getBoundingClientRect();
                  timeline.setSnapGuide(timeline.snapTime((e.clientX - box.left) / timeline.zoom));
                }}
                onDrop={(e) => handleDrop(e, track.id)}
              >
                {timeline.clips
                  .filter((c) => c.trackId === track.id)
                  .map((c) => (
                    <TimelineClip
                      clip={c}
                      key={c.id}
                      onVoiceoverFromSubtitle={() => setCaptionsModal({ open: true, tab: 'voiceover' })}
                    />
                  ))}
              </div>
            ))}
            <div className="beat-markers">
              {timeline.beatMarkers.map((b) => (
                <i key={b} style={{ left: px(b) }} />
              ))}
            </div>
            <div className="snap-guide" style={{ left: timeline.snapGuide === null ? -10 : px(timeline.snapGuide) }} />
            <div className="playhead" style={{ left: px(timeline.playheadTime) }}>
              <span />
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
