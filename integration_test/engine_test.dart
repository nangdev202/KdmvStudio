import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:kdmvcut/editor_controller.dart';
import 'package:kdmvcut/engine.dart';
import 'package:kdmvcut/models.dart';
import 'package:kdmvcut/screens/editor_screen.dart';
import 'package:kdmvcut/storage.dart';
import 'package:kdmvcut/text_render.dart';
import 'package:kdmvcut/widgets/timeline.dart';
import 'package:material_ui/material_ui.dart';

/// Folder with red.mp4 (3 s), blue.mp4 (2 s) and music.m4a, passed with
/// --dart-define=FIXTURES=... (the iOS simulator can read host paths).
const fixtures = String.fromEnvironment('FIXTURES');

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  setUpAll(Storage.init);

  testWidgets('a photo becomes a ten second clip', (tester) async {
    final video = await Engine.imageToVideo('$fixtures/photo.png');
    expect(await Engine.durationMs(video), closeTo(10000, 100));
    await File(video).copy('$fixtures/photo.mp4');
  });

  testWidgets('preview and export on a device', (tester) async {
    final red = await Storage.importMedia('$fixtures/red.mp4');
    final blue = await Storage.importMedia('$fixtures/blue.mp4');
    final music = await Storage.importMedia('$fixtures/music.m4a');

    expect(await Engine.durationMs(Storage.mediaPath(red)), closeTo(3000, 100));
    expect(await Engine.thumbnail(Storage.mediaPath(red), 0), isNotNull);

    final project = Project(
      id: 'test',
      name: 'Test',
      clips: [
        VideoClip(id: 'a', file: red, sourceMs: 3000, speed: 2, fadeInMs: 500),
        VideoClip(
          id: 'b',
          file: blue,
          sourceMs: 2000,
          filter: 'mono',
          turns: 1,
          zoom: 1.2,
          mirror: true,
          transitionMs: 600,
        ),
      ],
      texts: [
        TextItem(
          id: 't',
          text: 'សួស្តី 你好',
          startMs: 500,
          endMs: 2700,
          background: true,
        ),
      ],
      audio: [
        AudioItem(
          id: 'm',
          file: music,
          name: 'music',
          sourceMs: 10000,
          startMs: 1000,
          fadeOutMs: 500,
        ),
      ],
    );
    expect(project.durationMs, 2900);

    // Preview: the player must reach the end by itself.
    final c = EditorController(project);
    await c.start();
    expect(c.error, isNull);
    await Future.delayed(const Duration(seconds: 1));
    Engine.play();
    await Future.delayed(const Duration(seconds: 2));
    expect(c.position.value, greaterThan(1000));
    await Future.delayed(const Duration(seconds: 3));
    expect(c.position.value, closeTo(2900, 100));
    expect(c.playing.value, isFalse);

    // Export.
    final overlays = await renderOverlays(project, 720, 1280);
    final path = await Engine.export(c.timeline(720), overlays);
    expect(await File(path).length(), greaterThan(1000));
    expect(await Engine.durationMs(path), closeTo(2900, 100));
    debugPrint('EXPORTED $path');
    await File(path).copy('$fixtures/export.mp4');
    c.dispose();

    // The editor screen itself, held long enough for a screenshot.
    await tester.pumpWidget(
      MaterialApp(theme: ThemeData.dark(), home: EditorScreen(project)),
    );
    for (var i = 0; i < 30; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    // Drag the timeline as a user would, which moves the app's playhead too.
    await tester.drag(find.byType(Timeline), const Offset(-110, 0));
    for (var i = 0; i < 10; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    debugPrint('SCREENSHOT');
    await Future.delayed(const Duration(seconds: 12));
    expect(tester.takeException(), isNull);
  });
}
