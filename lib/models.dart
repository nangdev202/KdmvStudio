import 'dart:math';

/// Media files are stored by name inside the app's media folder, because the
/// absolute path of the app container changes between installs on iOS.
String newId() =>
    '${DateTime.now().microsecondsSinceEpoch.toRadixString(36)}'
    '${Random().nextInt(1 << 20).toRadixString(36)}';

const minClipMs = 200;

class VideoClip {
  VideoClip({
    required this.id,
    required this.file,
    required this.sourceMs,
    this.inMs = 0,
    int? outMs,
    this.speed = 1,
    this.volume = 1,
    this.filter = 'none',
    this.fadeInMs = 0,
    this.fadeOutMs = 0,
    this.brightness = 0,
    this.contrast = 0,
    this.saturation = 0,
    this.warmth = 0,
    this.turns = 0,
    this.mirror = false,
    this.zoom = 1,
    this.transitionMs = 0,
  }) : outMs = outMs ?? sourceMs;

  final String id;
  final String file;
  final int sourceMs;
  int inMs;
  int outMs;
  double speed;
  double volume;
  String filter;
  int fadeInMs;
  int fadeOutMs;

  /// Colour adjustments, each from -1 to 1.
  double brightness, contrast, saturation, warmth;

  /// Clockwise quarter turns, applied after mirroring.
  int turns;
  bool mirror;

  /// Centre crop: 2 shows the middle half of the picture.
  double zoom;

  /// Requested cross dissolve from the previous clip.
  int transitionMs;

  /// Length on the timeline, after trim and speed.
  int get durationMs => ((outMs - inMs) / speed).round();

  Map<String, dynamic> toJson() => {
    'id': id,
    'file': file,
    'sourceMs': sourceMs,
    'inMs': inMs,
    'outMs': outMs,
    'speed': speed,
    'volume': volume,
    'filter': filter,
    'fadeInMs': fadeInMs,
    'fadeOutMs': fadeOutMs,
    'brightness': brightness,
    'contrast': contrast,
    'saturation': saturation,
    'warmth': warmth,
    'turns': turns,
    'mirror': mirror,
    'zoom': zoom,
    'transitionMs': transitionMs,
  };

  factory VideoClip.fromJson(Map<String, dynamic> j) => VideoClip(
    id: j['id'],
    file: j['file'],
    sourceMs: j['sourceMs'],
    inMs: j['inMs'],
    outMs: j['outMs'],
    speed: (j['speed'] as num).toDouble(),
    volume: (j['volume'] as num).toDouble(),
    filter: j['filter'],
    fadeInMs: j['fadeInMs'],
    fadeOutMs: j['fadeOutMs'],
    // Projects saved before these existed do not have them.
    brightness: (j['brightness'] as num? ?? 0).toDouble(),
    contrast: (j['contrast'] as num? ?? 0).toDouble(),
    saturation: (j['saturation'] as num? ?? 0).toDouble(),
    warmth: (j['warmth'] as num? ?? 0).toDouble(),
    turns: j['turns'] ?? 0,
    mirror: j['mirror'] ?? false,
    zoom: (j['zoom'] as num? ?? 1).toDouble(),
    transitionMs: j['transitionMs'] ?? 0,
  );
}

class TextItem {
  TextItem({
    required this.id,
    required this.text,
    required this.startMs,
    required this.endMs,
    this.x = 0.5,
    this.y = 0.8,
    this.size = 0.07,
    this.color = 0xFFFFFFFF,
    this.background = false,
  });

  final String id;
  String text;
  int startMs;
  int endMs;

  /// Centre of the text as a fraction of the canvas.
  double x, y;

  /// Font size as a fraction of the canvas width.
  double size;
  int color;
  bool background;

  Map<String, dynamic> toJson() => {
    'id': id,
    'text': text,
    'startMs': startMs,
    'endMs': endMs,
    'x': x,
    'y': y,
    'size': size,
    'color': color,
    'background': background,
  };

  factory TextItem.fromJson(Map<String, dynamic> j) => TextItem(
    id: j['id'],
    text: j['text'],
    startMs: j['startMs'],
    endMs: j['endMs'],
    x: (j['x'] as num).toDouble(),
    y: (j['y'] as num).toDouble(),
    size: (j['size'] as num).toDouble(),
    color: j['color'],
    background: j['background'],
  );
}

class AudioItem {
  AudioItem({
    required this.id,
    required this.file,
    required this.name,
    required this.sourceMs,
    required this.startMs,
    this.inMs = 0,
    int? outMs,
    this.volume = 1,
    this.fadeInMs = 0,
    this.fadeOutMs = 0,
  }) : outMs = outMs ?? sourceMs;

  final String id;
  final String file;
  final String name;
  final int sourceMs;
  int startMs;
  int inMs;
  int outMs;
  double volume;
  int fadeInMs;
  int fadeOutMs;

  int get durationMs => outMs - inMs;

  Map<String, dynamic> toJson() => {
    'id': id,
    'file': file,
    'name': name,
    'sourceMs': sourceMs,
    'startMs': startMs,
    'inMs': inMs,
    'outMs': outMs,
    'volume': volume,
    'fadeInMs': fadeInMs,
    'fadeOutMs': fadeOutMs,
  };

  factory AudioItem.fromJson(Map<String, dynamic> j) => AudioItem(
    id: j['id'],
    file: j['file'],
    name: j['name'],
    sourceMs: j['sourceMs'],
    startMs: j['startMs'],
    inMs: j['inMs'],
    outMs: j['outMs'],
    volume: (j['volume'] as num).toDouble(),
    fadeInMs: j['fadeInMs'],
    fadeOutMs: j['fadeOutMs'],
  );
}

enum Ratio {
  portrait('9:16', 9, 16),
  landscape('16:9', 16, 9),
  square('1:1', 1, 1),
  social('4:5', 4, 5);

  const Ratio(this.label, this.w, this.h);
  final String label;
  final int w, h;
  double get value => w / h;

  /// Pixel size whose shorter side is [short], rounded to even numbers.
  (int, int) pixels(int short) {
    int even(double v) => (v / 2).round() * 2;
    return w <= h ? (short, even(short * h / w)) : (even(short * w / h), short);
  }
}

class Project {
  Project({
    required this.id,
    required this.name,
    this.ratio = Ratio.portrait,
    List<VideoClip>? clips,
    List<TextItem>? texts,
    List<AudioItem>? audio,
  }) : clips = clips ?? [],
       texts = texts ?? [],
       audio = audio ?? [];

  final String id;
  String name;
  Ratio ratio;
  final List<VideoClip> clips;
  final List<TextItem> texts;
  final List<AudioItem> audio;

  /// How long clip [i] overlaps the one before it. At most half of either clip,
  /// so two dissolves never run at once.
  int overlapBefore(int i) => i <= 0 || i >= clips.length
      ? 0
      : min(
          clips[i].transitionMs,
          min(clips[i - 1].durationMs, clips[i].durationMs) ~/ 2,
        );

  int get durationMs {
    var total = 0;
    for (var i = 0; i < clips.length; i++) {
      total += clips[i].durationMs - overlapBefore(i);
    }
    return total;
  }

  int startOf(VideoClip clip) {
    var t = 0;
    for (var i = 0; i < clips.length; i++) {
      t -= overlapBefore(i);
      if (identical(clips[i], clip)) break;
      t += clips[i].durationMs;
    }
    return t;
  }

  Map<String, dynamic> toJson() => {
    'id': id,
    'name': name,
    'ratio': ratio.name,
    'clips': [for (final c in clips) c.toJson()],
    'texts': [for (final t in texts) t.toJson()],
    'audio': [for (final a in audio) a.toJson()],
  };

  factory Project.fromJson(Map<String, dynamic> j) => Project(
    id: j['id'],
    name: j['name'],
    ratio: Ratio.values.byName(j['ratio']),
    clips: [for (final c in j['clips']) VideoClip.fromJson(c)],
    texts: [for (final t in j['texts']) TextItem.fromJson(t)],
    audio: [for (final a in j['audio']) AudioItem.fromJson(a)],
  );
}
