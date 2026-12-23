import 'dart:math';

import 'package:material_ui/material_ui.dart';

import '../editor_controller.dart';
import '../engine.dart';
import '../models.dart';
import '../storage.dart';

const _handle = 16.0;

/// A scrolling timeline with the playhead fixed in the middle: scrolling seeks,
/// and playback scrolls.
class Timeline extends StatefulWidget {
  const Timeline(this.c, {super.key});
  final EditorController c;

  @override
  State<Timeline> createState() => _TimelineState();
}

class _TimelineState extends State<Timeline> {
  final _scroll = ScrollController();
  double _pps = 60; // pixels per second
  double _pinchStart = 60;
  bool _userScrolling = false;

  EditorController get c => widget.c;
  double px(int ms) => ms * _pps / 1000;
  int ms(double px) => (px * 1000 / _pps).round();

  @override
  void initState() {
    super.initState();
    c.position.addListener(_follow);
  }

  @override
  void dispose() {
    c.position.removeListener(_follow);
    _scroll.dispose();
    super.dispose();
  }

  void _follow() {
    if (_userScrolling || !_scroll.hasClients) return;
    _scroll.jumpTo(px(c.position.value));
  }

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, box) {
        final half = box.maxWidth / 2;
        final total = px(c.project.durationMs);
        return Stack(
          children: [
            GestureDetector(
              behavior: HitTestBehavior.translucent,
              onTap: () => c.select(null),
              onLongPressStart: (_) => _pinchStart = _pps,
              // Drag up or down after a long press to zoom.
              onLongPressMoveUpdate: (d) {
                setState(
                  () =>
                      _pps = (_pinchStart * pow(2, -d.offsetFromOrigin.dy / 80))
                          .clamp(10.0, 240.0)
                          .toDouble(),
                );
                WidgetsBinding.instance.addPostFrameCallback((_) => _follow());
              },
              child: NotificationListener<ScrollNotification>(
                onNotification: (n) {
                  if (n is ScrollStartNotification && n.dragDetails != null) {
                    _userScrolling = true;
                    Engine.pause();
                  } else if (n is ScrollUpdateNotification && _userScrolling) {
                    c.seek(ms(n.metrics.pixels));
                  } else if (n is ScrollEndNotification) {
                    _userScrolling = false;
                  }
                  return false;
                },
                child: SingleChildScrollView(
                  controller: _scroll,
                  scrollDirection: Axis.horizontal,
                  physics: const ClampingScrollPhysics(),
                  child: SizedBox(
                    width: total + box.maxWidth,
                    height: box.maxHeight,
                    child: SingleChildScrollView(
                      child: SizedBox(
                        height: max(box.maxHeight, _height()),
                        child: Stack(children: _items(half)),
                      ),
                    ),
                  ),
                ),
              ),
            ),
            Positioned(
              left: half - 1,
              top: 0,
              bottom: 0,
              child: const IgnorePointer(
                child: SizedBox(
                  width: 2,
                  child: ColoredBox(color: Colors.white),
                ),
              ),
            ),
          ],
        );
      },
    );
  }

  double _height() =>
      90 + (c.project.texts.length + c.project.audio.length) * 34.0;

  List<Widget> _items(double left) {
    final items = <Widget>[];
    for (final (i, clip) in c.project.clips.indexed) {
      final start = c.project.startOf(clip);
      items.add(
        _block(
          key: clip.id,
          kind: Kind.clip,
          left: left + px(start),
          // The overlapped part is drawn as the next clip.
          width: px(clip.durationMs - c.project.overlapBefore(i + 1)),
          top: 14,
          height: 60,
          color: const Color(0xFF333333),
          child: Stack(
            fit: StackFit.expand,
            children: [
              _Thumb(clip),
              Padding(
                padding: const EdgeInsets.all(3),
                child: Text(
                  '${(clip.durationMs / 1000).toStringAsFixed(1)}s'
                  '${clip.speed == 1 ? '' : '  ${clip.speed}x'}',
                  style: const TextStyle(
                    fontSize: 10,
                    shadows: [Shadow(blurRadius: 3)],
                  ),
                ),
              ),
            ],
          ),
        ),
      );
    }
    var top = 82.0;
    for (final a in c.project.audio) {
      items.add(
        _block(
          key: a.id,
          kind: Kind.audio,
          left: left + px(a.startMs),
          width: px(a.durationMs),
          top: top,
          height: 28,
          color: const Color(0xFF1E6E55),
          child: _label('♪ ${a.name}'),
        ),
      );
      top += 34;
    }
    for (final t in c.project.texts) {
      items.add(
        _block(
          key: t.id,
          kind: Kind.text,
          left: left + px(t.startMs),
          width: px(t.endMs - t.startMs),
          top: top,
          height: 28,
          color: const Color(0xFF8A5A19),
          child: _label(t.text),
        ),
      );
      top += 34;
    }
    return items;
  }

  Widget _label(String s) => Padding(
    padding: const EdgeInsets.symmetric(horizontal: 6),
    child: Align(
      alignment: Alignment.centerLeft,
      child: Text(
        s,
        maxLines: 1,
        overflow: TextOverflow.clip,
        style: const TextStyle(fontSize: 12),
      ),
    ),
  );

  Widget _block({
    required String key,
    required Kind kind,
    required double left,
    required double width,
    required double top,
    required double height,
    required Color color,
    required Widget child,
  }) {
    final selected = c.selectedId == key;
    final extra = selected ? _handle : 0.0;
    final movable = selected && kind != Kind.clip;
    return Positioned(
      key: ValueKey(key),
      left: left - extra,
      top: top,
      width: width + extra * 2,
      height: height,
      child: Row(
        children: [
          if (selected) _trimHandle(start: true),
          Expanded(
            child: GestureDetector(
              onTap: () => c.select(kind, key),
              onHorizontalDragStart: movable ? (_) => c.checkpoint() : null,
              onHorizontalDragUpdate: movable
                  ? (d) => c.slide(ms(d.delta.dx))
                  : null,
              onHorizontalDragEnd: movable
                  ? (_) => c.commit(video: kind == Kind.audio)
                  : null,
              child: Container(
                margin: const EdgeInsets.symmetric(horizontal: .5),
                clipBehavior: Clip.hardEdge,
                decoration: BoxDecoration(
                  color: color,
                  borderRadius: BorderRadius.circular(4),
                ),
                foregroundDecoration: selected
                    ? BoxDecoration(
                        border: Border.all(color: Colors.white, width: 2),
                      )
                    : null,
                child: child,
              ),
            ),
          ),
          if (selected) _trimHandle(start: false),
        ],
      ),
    );
  }

  Widget _trimHandle({required bool start}) => GestureDetector(
    behavior: HitTestBehavior.opaque,
    onHorizontalDragStart: (_) {
      Engine.pause();
      c.checkpoint();
    },
    onHorizontalDragUpdate: (d) => c.trim(ms(d.delta.dx), start: start),
    onHorizontalDragEnd: (_) => c.commit(video: c.selectedKind != Kind.text),
    child: Container(
      width: _handle,
      color: Colors.white,
      child: Icon(
        start ? Icons.chevron_left : Icons.chevron_right,
        size: 14,
        color: Colors.black,
      ),
    ),
  );
}

/// First frame of a clip, repeated along its block.
class _Thumb extends StatefulWidget {
  const _Thumb(this.clip);
  final VideoClip clip;

  @override
  State<_Thumb> createState() => _ThumbState();
}

class _ThumbState extends State<_Thumb> {
  static final _cache = <String, Future<dynamic>>{};

  @override
  Widget build(BuildContext context) {
    // Rounded to a second so dragging a trim handle does not decode every frame.
    final at = widget.clip.inMs ~/ 1000 * 1000;
    final future = _cache.putIfAbsent(
      '${widget.clip.file}@$at',
      () => Engine.thumbnail(Storage.mediaPath(widget.clip.file), at),
    );
    return FutureBuilder(
      future: future,
      builder: (_, snap) => snap.data == null
          ? const SizedBox()
          : Image.memory(
              snap.data!,
              repeat: ImageRepeat.repeatX,
              alignment: Alignment.centerLeft,
              fit: BoxFit.fitHeight,
              gaplessPlayback: true,
            ),
    );
  }
}
