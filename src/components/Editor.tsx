import { useEffect, useRef, useState } from 'react';
import {
  Captions,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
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
  Rows3,
  ZoomIn,
  ZoomOut,
  Copy,
  Eye,
  EyeOff,
  FoldHorizontal,
  Layers,
  Keyboard,
  ListX,
  Lock,
  LockOpen,
  Scissors,
  Snowflake,
} from 'lucide-react';
import { isDirty, useProjectStore } from '../store/useProjectStore';
import { VoiceRecorder } from './VoiceRecorder';
import { TimelineClip } from './TimelineClip';
import { CompoundBlocks, TimelineExtraTools, TimelineMarkerFlags } from './timeline/TimelineExtras';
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
import { sliderToZoom, zoomForSpan, zoomToSlider } from '../utils/timelineZoom';
import { clipsInView, tracksToShow, viewPage } from '../utils/timelineView';
import { TimelineOverview } from './timeline/TimelineOverview';
import { LineVoiceSelect } from './LineVoiceSelect';
import { TranslatorSegmentsInspector, TranslatorSidebar } from './TranslatorPanel';
import { Button } from './ui/Button';
import { useEditorStore } from '../store/editorStore';
import { useTimelineStore } from '../store/useTimelineStore';
import { captionTracksOf, setSubtitlesShown } from '../store/subtitleVisibility';
import type { AssetTab, TrackKind } from '../types/editor';
import type { AudioGenMode } from '../types/audioGen';
import { formatTime } from '../utils/formatTime';
import { readAudio } from '../utils/ai';
import { detectAudioBeats } from '../utils/beatDetection';
import { isLocalPath, mediaKind } from '../utils/media';
import { speedOf, type Edge } from '../utils/trim';
import { editPoints, jumpPoint, nudge, trimToPlayhead } from '../utils/timelineNav';
import { ShortcutsModal } from './timeline/ShortcutsModal';
import { LanguageSwitch } from './LanguageSwitch';
import { useT } from '../i18n';
import { RelinkMissingMediaModal } from './RelinkMissingMediaModal';
import { CrashRecoveryModal } from './CrashRecoveryModal';

/** Height of one track row; styles.css draws .track and .track-label at the same height. */
const TRACK_HEIGHT = 52;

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
  const { title, notice, setTitle, newProject, saveProject, openProject, collectProject } = useProjectStore();
  const previewArea = useRef<HTMLDivElement>(null);
  const tracksScroll = useRef<HTMLDivElement>(null);
  const marqueeStart = useRef<{ x: number; y: number; additive: boolean } | null>(null);
  const [marquee, setMarquee] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const fileMenuRef = useRef<HTMLDivElement>(null);
  const timeline = useTimelineStore();
  const frame = useRef<number | undefined>(undefined);
  const total = Math.max(42, ...timeline.clips.map((c) => c.startTime + c.duration));
  const start = useRef(0);
  const origin = useRef(0);

  const [captionsModal, setCaptionsModal] = useState<{ open: boolean; tab?: 'generate' | 'edit' | 'timing' | 'style' | 'translate' | 'voiceover' }>({ open: false });
  const [audioGenModal, setAudioGenModal] = useState<{ open: boolean; mode?: AudioGenMode }>({ open: false });
  const [showExport, setShowExport] = useState(false);
  const tr = useT();
  const textSelected = timeline.clips.find((c) => c.id === timeline.selectedClipId)?.type === 'text';
  const captionTracks = captionTracksOf(timeline.tracks, timeline.clips);
  const subtitlesShown = captionTracks.some((t) => !t.hidden);
  const request = useEditorStore((s) => s.request);
  const [menuOpen, setMenuOpen] = useState(false);
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(title);
  const [sidebar, setSidebar] = useState(312);
  const [inspector, setInspector] = useState(304);
  // the Translate page's line list has its own, wider size, kept between sessions
  const [segmentsWidth, setSegmentsWidth] = useState(() => Number(localStorage.getItem('kdmv-segments-width')) || 460);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [masterMuted, setMasterMuted] = useState(false);
  const [detectingBeats, setDetectingBeats] = useState(false);
  const [timelineHeight, setTimelineHeight] = useState(340);
  const trackLabels = useRef<HTMLDivElement>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);

  // a tool chosen on another page opens once the editor is up
  useEffect(() => {
    if (!request) return;
    if ('captions' in request) setCaptionsModal({ open: true, tab: request.captions });
    else if ('audio' in request) setAudioGenModal({ open: true, mode: request.audio });
    else if ('exportVideo' in request) setShowExport(true);
    else if ('shortcuts' in request) setShowShortcuts(true);
    useEditorStore.getState().clearRequest();
  }, [request]);

  useEffect(() => {
    if (!menuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
      if (fileMenuRef.current && !fileMenuRef.current.contains(e.target as Node)) setFileMenuOpen(false);
    };
    window.addEventListener('mousedown', onOutside);
    return () => window.removeEventListener('mousedown', onOutside);
  }, [menuOpen, fileMenuOpen]);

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
      // Keep native keyboard behavior when focus moves to controls during playback.
      // In particular, Space should activate the focused button instead of toggling
      // playback globally, and arrow keys should remain available to focused controls.
      const focusedControl = target.closest('button, a[href], [role="button"], [role="textbox"], [contenteditable="true"], [tabindex]:not([tabindex="-1"])');
      if (focusedControl && !(mod && ['s', 'o', 'z'].includes(e.key.toLowerCase()))) return;
      if (e.code === 'Space' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (e.key.toLowerCase() === 'm' && e.shiftKey && !mod) {
        timeline.addMarker();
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
      } else if (!mod && (e.key === '[' || e.key === ']')) {
        e.preventDefault();
        trimAtPlayhead(e.key === '[' ? 'start' : 'end', false);
      } else if (!mod && ['q', 'w'].includes(e.key.toLowerCase())) {
        e.preventDefault();
        trimAtPlayhead(e.key.toLowerCase() === 'q' ? 'start' : 'end', true);
      } else if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        nudgeSelected(((e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 10 : 1)) / 30);
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const points = editPoints(timeline.clips, (timeline.markers ?? []).map((m) => m.time));
        timeline.setCurrentTime(jumpPoint(points, timeline.playheadTime, e.key === 'ArrowUp' ? -1 : 1));
      } else if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        timeline.setCurrentTime(e.key === 'Home' ? 0 : Math.max(0, ...timeline.clips.map((c) => c.startTime + c.duration)));
      } else if (!mod && ['+', '=', '-'].includes(e.key)) {
        e.preventDefault();
        timeline.setZoom(timeline.zoom * (e.key === '-' ? 1 / 1.25 : 1.25));
      } else if (e.key === '?') {
        e.preventDefault();
        setShowShortcuts(true);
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
  // ruler labels stay far enough apart to read at any zoom
  const tickStep = [1, 2, 5, 10, 15, 30, 60, 120, 300].find((s) => px(s) >= 70) ?? 600;
  const [hideEmpty, setHideEmpty] = useState(() => localStorage.getItem('kdmv-hide-empty-tracks') === '1');
  const tracksShown = tracksToShow(timeline.tracks, timeline.clips, hideEmpty);
  const rowsHeight = tracksShown.length * TRACK_HEIGHT;

  // a long video has hundreds of clips: only those around the view are drawn
  const [view, setView] = useState({ page: 0, width: 1600 });
  useEffect(() => {
    const el = tracksScroll.current;
    if (!el) return;
    const read = () => {
      const next = { page: viewPage(el.scrollLeft, el.clientWidth), width: el.clientWidth || 1600 };
      setView((old) => (old.page === next.page && old.width === next.width ? old : next));
    };
    read();
    el.addEventListener('scroll', read);
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => {
      el.removeEventListener('scroll', read);
      watch.disconnect();
    };
  }, [timeline.zoom]);
  const kept = new Set([...timeline.selection, ...(timeline.selectedClipId ? [timeline.selectedClipId] : [])]);
  const drawn = clipsInView(timeline.clips.filter((c) => !c.compound), view.page, view.width, timeline.zoom, kept);

  // Ctrl+wheel zooms around the pointer; a native listener, because React's cannot prevent the page zoom
  useEffect(() => {
    const el = tracksScroll.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const { zoom, setZoom } = useTimelineStore.getState();
      const x = e.clientX - el.getBoundingClientRect().left;
      const at = (el.scrollLeft + x) / zoom;
      setZoom(zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
      requestAnimationFrame(() => { el.scrollLeft = at * useTimelineStore.getState().zoom - x; });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // keep the playhead in view while playing
  useEffect(() => {
    const el = tracksScroll.current;
    if (!el || !state.isPlaying) return;
    const x = timeline.playheadTime * timeline.zoom;
    if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - 40) el.scrollLeft = Math.max(0, x - 40);
  }, [state.isPlaying, timeline.playheadTime, timeline.zoom]);

  const lockedTrack = (trackId: string) => !!timeline.tracks.find((t) => t.id === trackId)?.locked;

  /** Trims the selected clip at the playhead, or the video under the playhead when the selection is elsewhere. */
  const trimAtPlayhead = (edge: Edge, ripple: boolean) => {
    const time = timeline.playheadTime;
    const under = timeline.clips.filter((c) => !c.compound && !lockedTrack(c.trackId) && time > c.startTime && time < c.startTime + c.duration);
    const clip = under.find((c) => c.id === timeline.selectedClipId) ?? under.find((c) => c.type === 'video');
    if (!clip) return;
    const allTracks = ripple && timeline.syncRipple && timeline.tracks.find((t) => t.id === clip.trackId)?.type === 'video';
    if (allTracks) timeline.rippleCut(edge === 'start' ? clip.startTime : time, edge === 'start' ? time : clip.startTime + clip.duration);
    else timeline.editClips((list) => trimToPlayhead(list, clip.id, edge, time, ripple));
    // after a ripple trim of the start, the cut now sits where the clip begins
    if (ripple && edge === 'start') timeline.setCurrentTime(clip.startTime);
  };

  const nudgeSelected = (delta: number) => {
    const clip = timeline.clips.find((c) => c.id === timeline.selectedClipId);
    if (!clip || clip.compound || lockedTrack(clip.trackId)) return;
    const linked = timeline.linkClips && clip.groupId ? timeline.clips.filter((c) => c.groupId === clip.groupId && !lockedTrack(c.trackId)) : [clip];
    timeline.editClips((list) => nudge(list, new Set(linked.map((c) => c.id)), delta));
  };

  const rightWidth = state.activeTab === 'Translate' ? segmentsWidth : inspector;
  const resizeRight = (width: number) => {
    if (state.activeTab !== 'Translate') return setInspector(Math.max(260, Math.min(420, width)));
    // the preview keeps at least 400px
    const next = Math.max(320, Math.min(760, window.innerWidth - sidebar - 420, width));
    localStorage.setItem('kdmv-segments-width', String(next));
    setSegmentsWidth(next);
  };

  const startResizeTimeline = () => {
    const move = (ev: MouseEvent) => setTimelineHeight(Math.max(200, Math.min(window.innerHeight * 0.65, window.innerHeight - ev.clientY)));
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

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
    timeline.setZoom(zoomForSpan(width, contentEnd));
    if (tracksScroll.current) tracksScroll.current.scrollLeft = 0;
  };

  /** Zooms keeping the playhead where it is on screen, or the middle of the view when it is off screen. */
  const zoomAround = (next: number) => {
    const el = tracksScroll.current;
    const zoom = useTimelineStore.getState().zoom;
    if (!el) return timeline.setZoom(next);
    let x = timeline.playheadTime * zoom - el.scrollLeft;
    if (x < 0 || x > el.clientWidth) x = el.clientWidth / 2;
    const at = (el.scrollLeft + x) / zoom;
    timeline.setZoom(next);
    requestAnimationFrame(() => { el.scrollLeft = at * useTimelineStore.getState().zoom - x; });
  };

  /** Shows this many seconds around the playhead. */
  const showSpan = (seconds: number) => zoomAround(zoomForSpan(tracksScroll.current?.clientWidth ?? 900, seconds));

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
              Kdmv <b>Studio</b>
            </span>
          </button>

          <div className="ed-menu-wrap" ref={fileMenuRef}>
            <button
              className={`ed-menu-trigger ${fileMenuOpen ? 'open' : ''}`}
              onClick={() => { setMenuOpen(false); setFileMenuOpen((open) => !open); }}
              aria-expanded={fileMenuOpen}
              aria-haspopup="menu"
              aria-label="File menu"
            >
              <FileText size={14} />
              <span>File</span>
              <ChevronDown size={12} />
            </button>
            {fileMenuOpen && (
              <div className="ed-menu-pop" role="menu" aria-label="File">
                <button role="menuitem" onClick={() => { setFileMenuOpen(false); newProject(); }}>
                  <FilePlus2 size={14} /><span>New Project</span>
                </button>
                <button role="menuitem" onClick={() => { setFileMenuOpen(false); void openProject(); }}>
                  <FolderOpen size={14} /><span>Open Project…</span><kbd>Ctrl+O</kbd>
                </button>
                <button role="menuitem" onClick={() => { setFileMenuOpen(false); void saveProject(); }}>
                  <Save size={14} /><span>Save Project</span><kbd>Ctrl+S</kbd>
                </button>
                <button role="menuitem" onClick={() => { setFileMenuOpen(false); void saveProject(true); }}>
                  <Save size={14} /><span>Save Project As…</span><kbd>Ctrl+Shift+S</kbd>
                </button>
                <button role="menuitem" onClick={() => { setFileMenuOpen(false); void collectProject(); }}>
                  <FolderOpen size={14} /><span>Collect &amp; Package…</span>
                </button>
              </div>
            )}
          </div>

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
          <LanguageSwitch />
          <button className="export" onClick={() => setShowExport(true)}>
            <Download size={15} /> {tr('Export')}
          </button>
        </div>
      </header>

      <section className="workspace" style={{ '--inspector-width': `${rightWidth}px` } as React.CSSProperties}>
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
                <span>{tr(t.label)}</span>
              </button>
            ))}
          </nav>

          {/* Active Tool Drawer */}
          <div className="ed-drawer">
            <div className="panel-title">
              <span>{tr(state.activeTab).toUpperCase()}</span>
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
              {captionTracks.length > 0 && (
                <button
                  className={subtitlesShown ? 'selected' : ''}
                  aria-pressed={subtitlesShown}
                  title={tr("Show or hide subtitles in the preview and in Export")}
                  onClick={() => setSubtitlesShown(!subtitlesShown)}
                >
                  {subtitlesShown ? <Eye size={13} /> : <EyeOff size={13} />}{' '}{tr("Subtitles")}
                </button>
              )}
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
            const move = (ev: MouseEvent) => resizeRight(window.innerWidth - ev.clientX);
            const up = () => {
              window.removeEventListener('mousemove', move);
              window.removeEventListener('mouseup', up);
            };
            window.addEventListener('mousemove', move);
            window.addEventListener('mouseup', up);
          }}
        />
        {state.activeTab !== 'Translate' ? (
          <Inspector />
        ) : textSelected ? (
          // a clicked subtitle is edited here; going back returns to the line list
          <div className="ed-tr-subedit">
            <button type="button" className="vts-btn-secondary" onClick={() => useTimelineStore.getState().selectClip(null)}>
              ← {tr("Khmer Segments")}
            </button>
            {timeline.selectedClipId?.startsWith('vts-sub-') && <LineVoiceSelect index={Number(timeline.selectedClipId.slice('vts-sub-'.length))} />}
            <Inspector />
          </div>
        ) : (
          <TranslatorSegmentsInspector />
        )}
      </section>

      {audioGenModal.open && <AudioGenerateModal initialMode={audioGenModal.mode} onClose={() => setAudioGenModal({ open: false })} />}
      {captionsModal.open && <CaptionsModal initialTab={captionsModal.tab} onClose={() => setCaptionsModal({ open: false })} />}
      {showShortcuts && <ShortcutsModal onClose={() => setShowShortcuts(false)} />}
      {showExport && <ExportModal aspectRatio={state.aspectRatio} onClose={() => setShowExport(false)} />}
      <RelinkMissingMediaModal />
      <CrashRecoveryModal />

      <section className="timeline" style={{ height: timelineHeight }}>
        <div className="timeline-resize" role="separator" aria-orientation="horizontal" aria-label="Resize timeline" title="Drag to resize the timeline" onMouseDown={startResizeTimeline} />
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
            <button className="tool-btn" title="Split at playhead (⌘B)" aria-label="Split" onClick={timeline.splitClipAtPlayhead}>
              <Scissors size={14} /> <span className="tool-label">{tr('Split')}</span>
            </button>
            <button className="tool-btn" title="Duplicate selected clip (⌘D)" aria-label="Duplicate" onClick={timeline.duplicateSelected}>
              <Copy size={14} /> <span className="tool-label">{tr('Duplicate')}</span>
            </button>
            <button className="tool-btn" title="Hold frame for 2s" aria-label="Freeze" onClick={() => timeline.freezeFrame()}>
              <Snowflake size={14} /> <span className="tool-label">{tr('Freeze')}</span>
            </button>
            <button className="tool-btn" title="Delete and close gap (⇧⌫)" aria-label="Ripple Del" onClick={timeline.rippleDeleteSelected}>
              <ListX size={14} /> <span className="tool-label">{tr('Ripple Del')}</span>
            </button>
            <button className="tool-btn" title="Close gaps on active track" aria-label="Close Gaps" onClick={() => timeline.closeTrackGaps(selectedTrackId)}>
              <FoldHorizontal size={14} /> <span className="tool-label">{tr('Close Gaps')}</span>
            </button>
            <button className="tool-btn" title="Delete selected (⌫)" aria-label="Delete" onClick={timeline.deleteSelected}>
              <Trash2 size={14} /> <span className="tool-label">{tr('Delete')}</span>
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
              {timeline.linkClips ? <Link2 size={14} /> : <Unlink2 size={14} />} {tr('Link')}
            </button>
            <button
              className={timeline.syncRipple ? 'tool-btn active-tool' : 'tool-btn'}
              aria-pressed={timeline.syncRipple}
              title="Ripple all tracks: cutting video also cuts and moves captions, voiceover and music"
              onClick={timeline.toggleSyncRipple}
            >
              <Layers size={14} /> {tr('Sync')}
            </button>
            <button className={timeline.snapEnabled ? 'tool-btn active-tool' : 'tool-btn'} onClick={timeline.toggleSnap}>
              {tr('Snap')}
            </button>
            <span className="timeline-sep" />
            <TimelineExtraTools />
            <span className="timeline-sep" />
            <button className="tool-btn" title="Toggle beat marker at playhead (M)" onClick={() => timeline.toggleBeatMarker(timeline.playheadTime)}>
              {tr('Beat')}
            </button>
            <button className="tool-btn" disabled={detectingBeats} onClick={() => void runRealBeatDetection()}>
              {tr(detectingBeats ? 'Analyzing…' : 'Detect Beats')}
            </button>
            <button className="tool-btn" title="Keep the detected beats as timeline markers" disabled={!timeline.beatMarkers.length} onClick={() => timeline.markBeats()}>
              {tr('Mark Beats')}
            </button>
            <button className="tool-btn" title="Cut the selected clip on each beat (undo with Ctrl+Z)" disabled={!timeline.beatMarkers.length || !timeline.selectedClipId} onClick={() => timeline.cutToBeats()}>
              {tr('Cut to Beats')}
            </button>
            <span className="timeline-sep" />
            <button className="tool-btn" title="Zoom to fit timeline" onClick={zoomToFit}>
              {tr('Fit')}
            </button>
            <button className="icon-btn" title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts" onClick={() => setShowShortcuts(true)}>
              <Keyboard size={16} />
            </button>
            <span className="zoom-group">
              <select className="zoom-span" title={tr('Timeline zoom')} aria-label={tr('Timeline zoom')} value="" onChange={(e) => showSpan(Number(e.target.value))}>
              <option value="" disabled>{tr('View')}</option>
              <option value="10">10s</option>
              <option value="30">30s</option>
              <option value="60">1m</option>
              <option value="300">5m</option>
              <option value="900">15m</option>
            </select>
            <button className="icon-btn" title="Zoom out (-)" aria-label="Zoom out" onClick={() => zoomAround(timeline.zoom / 1.5)}>
              <ZoomOut size={16} />
            </button>
            <input type="range" min="0" max="1000" aria-label={tr('Timeline zoom')} value={zoomToSlider(timeline.zoom)} onChange={(e) => zoomAround(sliderToZoom(Number(e.target.value)))} />
            <button className="icon-btn" title="Zoom in (+)" aria-label="Zoom in" onClick={() => zoomAround(timeline.zoom * 1.5)}>
              <ZoomIn size={16} />
            </button>
            </span>
          </div>
        </div>

        <TimelineOverview scroller={tracksScroll} total={total} />
        <div className="timeline-body">
          <div className="track-labels" ref={trackLabels} onWheel={(e) => tracksScroll.current?.scrollBy({ top: e.deltaY })}>
            <div className="track-labels-head">
              {tr('Tracks')}
              <button
                className={hideEmpty ? 'active-tool' : ''}
                title={hideEmpty ? 'Show empty tracks' : 'Hide empty tracks'}
                aria-pressed={hideEmpty}
                onClick={() => {
                  localStorage.setItem('kdmv-hide-empty-tracks', hideEmpty ? '0' : '1');
                  setHideEmpty(!hideEmpty);
                }}
              >
                <Rows3 size={13} />
              </button>
            </div>
            {tracksShown.map((t) => (
              <div className={`track-label kind-${t.type}`} key={t.id}>
                <span title={t.name}>{t.name}</span>
                <button title={t.muted ? 'Unmute' : 'Mute'} className={t.muted ? 'active-tool' : ''} aria-pressed={!!t.muted} onClick={() => timeline.toggleTrack(t.id, 'muted')}>
                  {t.muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                </button>
                <button title={t.hidden ? 'Show' : 'Hide'} className={t.hidden ? 'active-tool' : ''} aria-pressed={!!t.hidden} onClick={() => timeline.toggleTrack(t.id, 'hidden')}>
                  {t.hidden ? <EyeOff size={13} /> : <Eye size={13} />}
                </button>
                <button title={t.locked ? 'Unlock' : 'Lock'} className={t.locked ? 'active-tool' : ''} aria-pressed={!!t.locked} onClick={() => timeline.toggleTrack(t.id, 'locked')}>
                  {t.locked ? <Lock size={13} /> : <LockOpen size={13} />}
                </button>
                {timeline.tracks.length > 1 && (
                  <button className="track-remove" title="Remove track" onClick={() => timeline.removeTrack(t.id)}>
                    <Trash2 size={12} />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div
            className="tracks"
            ref={tracksScroll}
            style={{ '--tick': `${px(tickStep)}px` } as React.CSSProperties}
            onScroll={(e) => { if (trackLabels.current) trackLabels.current.scrollTop = e.currentTarget.scrollTop; }}
            onPointerDown={(e) => {
              if (e.button !== 0 || !(e.target as HTMLElement).closest('.track') || (e.target as HTMLElement).closest('.clip,button')) return;
              const box = e.currentTarget.getBoundingClientRect();
              marqueeStart.current = { x: e.clientX - box.left + e.currentTarget.scrollLeft, y: e.clientY - box.top + e.currentTarget.scrollTop, additive: e.shiftKey || e.ctrlKey || e.metaKey };
              if (!marqueeStart.current.additive) useTimelineStore.setState({ selection: [], selectedClipId: null });
              e.currentTarget.setPointerCapture(e.pointerId);
              setMarquee({ left: marqueeStart.current.x, top: marqueeStart.current.y, width: 0, height: 0 });
            }}
            onPointerMove={(e) => {
              const start = marqueeStart.current;
              if (!start) return;
              const box = e.currentTarget.getBoundingClientRect();
              const x = e.clientX - box.left + e.currentTarget.scrollLeft;
              const y = e.clientY - box.top + e.currentTarget.scrollTop;
              const rect = { left: Math.min(start.x, x), top: Math.min(start.y, y), width: Math.abs(x - start.x), height: Math.abs(y - start.y) };
              setMarquee(rect);
              if (rect.width < 3 && rect.height < 3) return;
              const screenRect = { left: box.left + rect.left - e.currentTarget.scrollLeft, top: box.top + rect.top - e.currentTarget.scrollTop, right: box.left + rect.left - e.currentTarget.scrollLeft + rect.width, bottom: box.top + rect.top - e.currentTarget.scrollTop + rect.height };
              const hits = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('.track .clip')).filter((el) => {
                const r = el.getBoundingClientRect();
                return r.left < screenRect.right && r.right > screenRect.left && r.top < screenRect.bottom && r.bottom > screenRect.top;
              }).map((el) => (el as HTMLElement).dataset.clipId).filter((id): id is string => !!id);
              const ids = [...new Set([...(start.additive ? useTimelineStore.getState().selection : []), ...hits])];
              useTimelineStore.setState({ selection: ids, selectedClipId: ids.at(-1) ?? null });
            }}
            onPointerUp={(e) => { if (!marqueeStart.current) return; marqueeStart.current = null; setMarquee(null); if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); }}
            onPointerCancel={() => { marqueeStart.current = null; setMarquee(null); }}
          >
            <div className="ruler" style={{ width: px(total) }} onPointerDown={startScrubRuler}>
              <TimelineMarkerFlags px={px} />
              {Array.from({ length: Math.ceil(total / tickStep) }, (_, i) => i * tickStep).map((x) => (
                <span style={{ left: px(x) }} key={x}>
                  {formatTime(x)}
                </span>
              ))}
            </div>
            {tracksShown.map((track) => (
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
                {drawn
                  .filter((c) => c.trackId === track.id)
                  .map((c) => (
                    <TimelineClip
                      clip={c}
                      key={c.id}
                      onVoiceoverFromSubtitle={() => setCaptionsModal({ open: true, tab: 'voiceover' })}
                    />
                  ))}
                <CompoundBlocks clips={timeline.clips.filter((c) => c.trackId === track.id)} />
              </div>
            ))}
            {marquee && <div className="timeline-marquee" style={marquee} />}
            <div className="beat-markers" style={{ height: rowsHeight }}>
              {timeline.beatMarkers.map((b) => (
                <i key={b} style={{ left: px(b) }} />
              ))}
            </div>
            <div className="snap-guide" style={{ left: timeline.snapGuide === null ? -10 : px(timeline.snapGuide), height: rowsHeight }} />
            <div className="playhead" style={{ left: px(timeline.playheadTime), height: rowsHeight }}>
              <span />
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
