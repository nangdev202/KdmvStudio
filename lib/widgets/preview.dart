import 'package:material_ui/material_ui.dart';

import '../editor_controller.dart';
import '../models.dart';
import '../text_render.dart';

/// The native video texture with the text layer drawn on top.
class Preview extends StatelessWidget {
  const Preview(this.c, {super.key});
  final EditorController c;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: AspectRatio(
        aspectRatio: c.project.ratio.value,
        child: LayoutBuilder(
          builder: (context, box) {
            final size = box.biggest;
            return GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTapUp: (d) {
                final hit = _textAt(d.localPosition, size);
                if (hit != null) {
                  c.select(Kind.text, hit.id);
                } else {
                  c.togglePlay();
                }
              },
              onPanStart: (d) {
                final hit = _textAt(d.localPosition, size);
                if (hit == null) return;
                c.select(Kind.text, hit.id);
                c.checkpoint();
              },
              onPanUpdate: (d) {
                final t = c.text;
                if (t == null) return;
                t.x = (t.x + d.delta.dx / size.width).clamp(0.0, 1.0);
                t.y = (t.y + d.delta.dy / size.height).clamp(0.0, 1.0);
                c.touch();
              },
              onPanEnd: (_) {
                if (c.text != null) c.commit(video: false);
              },
              child: ClipRect(
                child: ColoredBox(
                  color: Colors.black,
                  child: Stack(
                    fit: StackFit.expand,
                    children: [
                      if (c.textureId != null && c.project.clips.isNotEmpty)
                        Texture(textureId: c.textureId!),
                      ValueListenableBuilder(
                        valueListenable: c.position,
                        builder: (_, at, _) => CustomPaint(
                          painter: _TextPainter(c, at, c.selectedId),
                        ),
                      ),
                      if (c.error != null)
                        Center(
                          child: Padding(
                            padding: const EdgeInsets.all(12),
                            child: Text(
                              c.error!,
                              style: const TextStyle(color: Colors.redAccent),
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
              ),
            );
          },
        ),
      ),
    );
  }

  TextItem? _textAt(Offset point, Size size) {
    final at = c.position.value;
    for (final t in c.project.texts.reversed) {
      if (at >= t.startMs &&
          at <= t.endMs &&
          textRect(t, size).contains(point)) {
        return t;
      }
    }
    return null;
  }
}

class _TextPainter extends CustomPainter {
  _TextPainter(this.c, this.at, this.selected);
  final EditorController c;
  final int at;
  final String? selected;

  @override
  void paint(Canvas canvas, Size size) {
    for (final t in c.project.texts) {
      if (at < t.startMs || at > t.endMs) continue;
      paintText(canvas, size, t);
      if (t.id == selected) {
        canvas.drawRect(
          textRect(t, size),
          Paint()
            ..style = PaintingStyle.stroke
            ..strokeWidth = 1.5
            ..color = Colors.white,
        );
      }
    }
  }

  @override
  bool shouldRepaint(_TextPainter old) => true;
}
