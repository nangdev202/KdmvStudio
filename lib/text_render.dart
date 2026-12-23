import 'dart:io';
import 'dart:ui' as ui;

import 'package:material_ui/material_ui.dart';
import 'package:path_provider/path_provider.dart';

import 'models.dart';

/// Lays out one text for a canvas of [width] pixels. The preview and the export
/// both paint through here, so they match, including Khmer and Chinese shaping.
TextPainter _layout(TextItem t, double width) => TextPainter(
  text: TextSpan(
    text: t.text,
    style: TextStyle(
      fontSize: t.size * width,
      fontWeight: FontWeight.w700,
      color: Color(t.color),
      height: 1.35,
      shadows: t.background
          ? null
          : [Shadow(color: Colors.black87, blurRadius: t.size * width * .15)],
    ),
  ),
  textAlign: TextAlign.center,
  textDirection: TextDirection.ltr,
)..layout(maxWidth: width * .92);

/// The box the text covers on a canvas of the given size.
Rect textRect(TextItem t, Size canvas) {
  final p = _layout(t, canvas.width);
  final pad = t.size * canvas.width * .25;
  return Rect.fromCenter(
    center: Offset(t.x * canvas.width, t.y * canvas.height),
    width: p.width + pad * 2,
    height: p.height + pad,
  );
}

void paintText(Canvas canvas, Size size, TextItem t) {
  final p = _layout(t, size.width);
  final rect = textRect(t, size);
  if (t.background) {
    final light = Color(t.color).computeLuminance() > .4;
    canvas.drawRRect(
      RRect.fromRectAndRadius(rect, Radius.circular(t.size * size.width * .2)),
      Paint()..color = light ? Colors.black87 : Colors.white,
    );
  }
  p.paint(canvas, rect.center - Offset(p.width / 2, p.height / 2));
}

/// Renders each text to a transparent full-canvas PNG for the export engine.
Future<List<Map<String, dynamic>>> renderOverlays(
  Project project,
  int width,
  int height,
) async {
  final dir = await getTemporaryDirectory();
  final overlays = <Map<String, dynamic>>[];
  for (final t in project.texts) {
    if (t.startMs >= project.durationMs) continue;
    final size = Size(width.toDouble(), height.toDouble());
    final recorder = ui.PictureRecorder();
    paintText(Canvas(recorder), size, t);
    final picture = recorder.endRecording();
    final image = await picture.toImage(width, height);
    final png = await image.toByteData(format: ui.ImageByteFormat.png);
    image.dispose();
    picture.dispose();
    final file = File('${dir.path}/overlay_${t.id}.png');
    await file.writeAsBytes(png!.buffer.asUint8List());
    overlays.add({
      'path': file.path,
      'startMs': t.startMs,
      'endMs': t.endMs.clamp(0, project.durationMs),
    });
  }
  return overlays;
}
