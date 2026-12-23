import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:flutter/foundation.dart';

import 'engine.dart';
import 'filters.dart';
import 'models.dart';
import 'storage.dart';

enum Kind { clip, text, audio }

/// Editing state: the project, the selection, the playhead and undo history.
class EditorController extends ChangeNotifier {
  EditorController(this.project);

  Project project;
  Kind? selectedKind;
  String? selectedId;

  final position = ValueNotifier<int>(0);
  final playing = ValueNotifier<bool>(false);
  final exportProgress = ValueNotifier<double>(0);
  int? textureId;
  String? error;

  final _undo = <String>[];
  final _redo = <String>[];
  StreamSubscription? _events;
  Timer? _reloadTimer;

  bool get canUndo => _undo.isNotEmpty;
  bool get canRedo => _redo.isNotEmpty;

  Future<void> start() async {
    _events = Engine.events.listen((e) {
      switch (e['type']) {
        case 'position':
          position.value = e['ms'] as int;
          playing.value = e['playing'] as bool;
        case 'exportProgress':
          exportProgress.value = (e['value'] as num).toDouble();
        case 'error':
          error = e['message'] as String;
          notifyListeners();
      }
    });
    textureId = await Engine.createPreview();
    await reload();
    notifyListeners();
  }

  @override
  void dispose() {
    _reloadTimer?.cancel();
    _events?.cancel();
    Engine.disposePreview();
    super.dispose();
  }

  // --- preview -------------------------------------------------------------

  /// The description the native engine renders. Text is not included: the
  /// preview draws it in Flutter and export receives it as images.
  Map<String, dynamic> timeline(int shortSide) {
    final (w, h) = project.ratio.pixels(shortSide);
    return {
      'width': w,
      'height': h,
      'clips': [
        for (final (i, c) in project.clips.indexed)
          {
            ...c.toJson(),
            'overlapMs': project.overlapBefore(i),
            'path': Storage.mediaPath(c.file),
            'matrix': colorMatrix(
              c.filter,
              brightness: c.brightness,
              contrast: c.contrast,
              saturation: c.saturation,
              warmth: c.warmth,
            ),
          },
      ],
      'audio': [
        for (final a in project.audio)
          if (a.startMs < project.durationMs)
            {
              ...a.toJson(),
              'path': Storage.mediaPath(a.file),
              // Music never runs past the end of the video.
              'outMs': min(a.outMs, a.inMs + project.durationMs - a.startMs),
            },
      ],
    };
  }

  Future<void> reload() async {
    final at = min(position.value, project.durationMs);
    position.value = at;
    try {
      await Engine.load(timeline(720), at);
      error = null;
    } catch (e) {
      error = '$e';
      notifyListeners();
    }
  }

  void togglePlay() {
    if (project.clips.isEmpty) return;
    if (playing.value) {
      Engine.pause();
    } else {
      if (position.value >= project.durationMs - 50) seek(0);
      Engine.play();
    }
  }

  void seek(int ms) {
    final t = ms.clamp(0, project.durationMs);
    position.value = t;
    Engine.seek(t);
  }

  // --- history -------------------------------------------------------------

  String _snapshot() => jsonEncode(project.toJson());

  /// Call before changing the project (once at the start of a drag).
  void checkpoint() {
    _undo.add(_snapshot());
    if (_undo.length > 100) _undo.removeAt(0);
    _redo.clear();
  }

  /// Call after changing the project. [video] rebuilds the native preview.
  void commit({bool video = true}) {
    notifyListeners();
    Storage.save(project);
    if (video) {
      _reloadTimer?.cancel();
      _reloadTimer = Timer(const Duration(milliseconds: 150), reload);
    }
  }

  /// Redraws without saving, for live dragging.
  void touch() => notifyListeners();

  void edit(void Function() change, {bool video = true}) {
    Engine.pause();
    checkpoint();
    change();
    commit(video: video);
  }

  void undo() => _restore(_undo, _redo);
  void redo() => _restore(_redo, _undo);

  void _restore(List<String> from, List<String> to) {
    if (from.isEmpty) return;
    Engine.pause();
    to.add(_snapshot());
    project = Project.fromJson(jsonDecode(from.removeLast()));
    selectedKind = null;
    selectedId = null;
    commit();
  }

  // --- selection -----------------------------------------------------------

  void select(Kind? kind, [String? id]) {
    selectedKind = kind;
    selectedId = id;
    notifyListeners();
  }

  VideoClip? get clip => selectedKind == Kind.clip
      ? project.clips.where((c) => c.id == selectedId).firstOrNull
      : null;

  TextItem? get text => selectedKind == Kind.text
      ? project.texts.where((t) => t.id == selectedId).firstOrNull
      : null;

  AudioItem? get audio => selectedKind == Kind.audio
      ? project.audio.where((a) => a.id == selectedId).firstOrNull
      : null;

  // --- operations ----------------------------------------------------------

  static const _photoTypes = {'jpg', 'jpeg', 'png', 'heic', 'heif', 'webp'};

  /// Adds videos and photos. A photo becomes a still video, so every clip
  /// tool works on it.
  Future<void> addVideos(List<String> paths) async {
    if (paths.isEmpty) return;
    final added = <VideoClip>[];
    for (final path in paths) {
      final photo = _photoTypes.contains(path.split('.').last.toLowerCase());
      final source = photo ? await Engine.imageToVideo(path) : path;
      final file = await Storage.importMedia(source);
      final ms = await Engine.durationMs(Storage.mediaPath(file));
      if (ms >= minClipMs) {
        added.add(
          VideoClip(
            id: newId(),
            file: file,
            sourceMs: ms,
            outMs: photo ? min(3000, ms) : ms,
          ),
        );
      }
    }
    edit(() => project.clips.addAll(added));
  }

  Future<void> addAudio(String path, String name) async {
    final file = await Storage.importMedia(path);
    final ms = await Engine.durationMs(Storage.mediaPath(file));
    final item = AudioItem(
      id: newId(),
      file: file,
      name: name,
      sourceMs: ms,
      startMs: min(position.value, max(0, project.durationMs - minClipMs)),
    );
    edit(() => project.audio.add(item));
    select(Kind.audio, item.id);
  }

  void addText(String value) {
    final start = min(
      position.value,
      max(0, project.durationMs - minClipMs),
    ).toInt();
    final item = TextItem(
      id: newId(),
      text: value,
      startMs: start,
      endMs: max(start + minClipMs, min(start + 3000, project.durationMs)),
    );
    edit(() => project.texts.add(item), video: false);
    select(Kind.text, item.id);
  }

  /// Splits the selected item (or the clip under the playhead) at the playhead.
  bool split() {
    final at = position.value;
    final a = audio;
    if (a != null) {
      final offset = at - a.startMs;
      if (offset < minClipMs || a.durationMs - offset < minClipMs) return false;
      edit(() {
        project.audio.add(
          AudioItem.fromJson({
            ...a.toJson(),
            'id': newId(),
            'startMs': at,
            'inMs': a.inMs + offset,
            'fadeInMs': 0,
          }),
        );
        a.outMs = a.inMs + offset;
        a.fadeOutMs = 0;
      });
      return true;
    }
    for (var i = 0; i < project.clips.length; i++) {
      final c = project.clips[i];
      final start = project.startOf(c);
      final offset = at - start;
      if (offset >= minClipMs && c.durationMs - offset >= minClipMs) {
        final cut = c.inMs + (offset * c.speed).round();
        edit(() {
          final second = VideoClip.fromJson({
            ...c.toJson(),
            'id': newId(),
            'inMs': cut,
            'fadeInMs': 0,
            'transitionMs': 0,
          });
          c.outMs = cut;
          c.fadeOutMs = 0;
          project.clips.insert(i + 1, second);
        });
        return true;
      }
    }
    return false;
  }

  void deleteSelected() {
    final id = selectedId;
    if (id == null) return;
    final kind = selectedKind;
    edit(() {
      switch (kind) {
        case Kind.clip:
          project.clips.removeWhere((c) => c.id == id);
        case Kind.text:
          project.texts.removeWhere((t) => t.id == id);
        case Kind.audio:
          project.audio.removeWhere((a) => a.id == id);
        case null:
      }
      selectedKind = null;
      selectedId = null;
    }, video: kind != Kind.text);
  }

  void duplicateSelected() {
    final c = clip;
    final t = text;
    if (c != null) {
      edit(
        () => project.clips.insert(
          project.clips.indexOf(c) + 1,
          VideoClip.fromJson({...c.toJson(), 'id': newId()}),
        ),
      );
    } else if (t != null) {
      edit(
        () => project.texts.add(
          TextItem.fromJson({
            ...t.toJson(),
            'id': newId(),
            'y': (t.y - .1).clamp(0.05, 0.95),
          }),
        ),
        video: false,
      );
    }
  }

  /// Moves the selected clip one place left (-1) or right (+1).
  void moveClip(int by) {
    final c = clip;
    if (c == null) return;
    final i = project.clips.indexOf(c);
    final j = i + by;
    if (j < 0 || j >= project.clips.length) return;
    edit(() {
      project.clips.removeAt(i);
      project.clips.insert(j, c);
    });
  }

  /// Drags an edge of the selected item by [deltaMs] of timeline time.
  void trim(int deltaMs, {required bool start}) {
    final c = clip;
    final t = text;
    final a = audio;
    if (c != null) {
      final delta = (deltaMs * c.speed).round();
      final min_ = (minClipMs * c.speed).round();
      if (start) {
        c.inMs = (c.inMs + delta).clamp(0, max(0, c.outMs - min_));
      } else {
        c.outMs = (c.outMs + delta).clamp(
          min(c.sourceMs, c.inMs + min_),
          c.sourceMs,
        );
      }
    } else if (t != null) {
      if (start) {
        t.startMs = (t.startMs + deltaMs).clamp(0, t.endMs - minClipMs);
      } else {
        t.endMs = max(t.startMs + minClipMs, t.endMs + deltaMs);
      }
    } else if (a != null) {
      if (start) {
        final d = deltaMs
            .clamp(max(-a.inMs, -a.startMs), max(0, a.durationMs - minClipMs))
            .toInt();
        a.inMs += d;
        a.startMs += d;
      } else {
        a.outMs = (a.outMs + deltaMs).clamp(
          min(a.sourceMs, a.inMs + minClipMs),
          a.sourceMs,
        );
      }
    }
    touch();
  }

  /// Slides the selected text or audio along the timeline.
  void slide(int deltaMs) {
    final t = text;
    final a = audio;
    if (t != null) {
      final d = max(deltaMs, -t.startMs);
      t.startMs += d;
      t.endMs += d;
    } else if (a != null) {
      a.startMs = max(0, a.startMs + deltaMs);
    }
    touch();
  }
}
