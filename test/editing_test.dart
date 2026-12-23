import 'package:flutter_test/flutter_test.dart';
import 'package:kdmvcut/editor_controller.dart';
import 'package:kdmvcut/filters.dart';
import 'package:kdmvcut/models.dart';

VideoClip clip(String id, {int sourceMs = 4000, double speed = 1}) =>
    VideoClip(id: id, file: '$id.mp4', sourceMs: sourceMs, speed: speed);

void main() {
  test('duration and start follow trim and speed', () {
    final p = Project(
      id: 'p',
      name: 'p',
      clips: [clip('a', speed: 2), clip('b')..inMs = 1000],
    );
    expect(p.durationMs, 2000 + 3000);
    expect(p.startOf(p.clips[1]), 2000);
  });

  test('a project survives JSON', () {
    final p = Project(
      id: 'p',
      name: 'ខ្មែរ',
      ratio: Ratio.square,
      clips: [clip('a')],
      texts: [TextItem(id: 't', text: '中文', startMs: 0, endMs: 1000)],
      audio: [
        AudioItem(
          id: 'm',
          file: 'm.mp3',
          name: 'm',
          sourceMs: 9000,
          startMs: 5,
        ),
      ],
    );
    expect(Project.fromJson(p.toJson()).toJson(), p.toJson());
  });

  test('export sizes are even and keep the ratio', () {
    expect(Ratio.portrait.pixels(1080), (1080, 1920));
    expect(Ratio.landscape.pixels(720), (1280, 720));
    expect(Ratio.social.pixels(480), (480, 600));
  });

  test('adjustments build one colour matrix', () {
    expect(colorMatrix('none'), isNull);
    final grey = colorMatrix('none', saturation: -1)!;
    expect(grey[0], closeTo(.2126, 1e-9));
    expect(grey[5], closeTo(.2126, 1e-9));
    // Brightness is added after the filter.
    expect(colorMatrix('fade', brightness: .5)![4], closeTo(70, 1e-9));
  });

  test('a clip saved by the first version still loads', () {
    final old = clip('a').toJson()
      ..removeWhere((key, _) => ['brightness', 'turns', 'zoom'].contains(key));
    expect(VideoClip.fromJson(old).zoom, 1);
  });

  test('a dissolve overlaps clips, at most half of each', () {
    final p = Project(
      id: 'p',
      name: 'p',
      clips: [
        clip('a'),
        clip('b', sourceMs: 1000)..transitionMs = 2000,
        clip('c')..transitionMs = 400,
      ],
    );
    expect(p.overlapBefore(1), 500);
    expect(p.startOf(p.clips[1]), 3500);
    expect(p.startOf(p.clips[2]), 4100);
    expect(p.durationMs, 8100);
  });

  test('trim stays inside the source', () {
    final c = EditorController(Project(id: 'p', name: 'p', clips: [clip('a')]))
      ..select(Kind.clip, 'a');
    c.trim(-500, start: true);
    expect(c.clip!.inMs, 0);
    c.trim(9000, start: false);
    expect(c.clip!.outMs, 4000);
    c.trim(9000, start: true);
    expect(c.clip!.durationMs, minClipMs);
  });

  test('trimming the start of audio keeps it on the timeline', () {
    final c = EditorController(
      Project(
        id: 'p',
        name: 'p',
        audio: [
          AudioItem(
            id: 'm',
            file: 'm',
            name: 'm',
            sourceMs: 5000,
            startMs: 1000,
          )..inMs = 2000,
        ],
      ),
    )..select(Kind.audio, 'm');
    c.trim(-3000, start: true);
    expect((c.audio!.startMs, c.audio!.inMs), (0, 1000));
  });
}
