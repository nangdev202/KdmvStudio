import 'package:material_ui/material_ui.dart';

import '../editor_controller.dart';
import '../filters.dart';
import '../models.dart';

Future<String?> askText(BuildContext context, {String initial = ''}) async {
  var value = initial;
  final result = await showDialog<String>(
    context: context,
    builder: (dialog) => AlertDialog(
      title: const Text('Text'),
      content: TextFormField(
        initialValue: initial,
        autofocus: true,
        minLines: 1,
        maxLines: 4,
        onChanged: (v) => value = v,
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(dialog),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: () => Navigator.pop(dialog, value.trim()),
          child: const Text('OK'),
        ),
      ],
    ),
  );
  return result == null || result.isEmpty ? null : result;
}

Future<int?> pickResolution(BuildContext context) => showModalBottomSheet<int>(
  context: context,
  builder: (sheet) => SafeArea(
    child: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        for (final (short, label) in const [
          (480, '480p, small file'),
          (720, '720p HD'),
          (1080, '1080p Full HD'),
        ])
          ListTile(
            title: Text(label),
            onTap: () => Navigator.pop(sheet, short),
          ),
      ],
    ),
  ),
);

Future<void> _sheet(
  BuildContext context,
  List<Widget> Function(StateSetter update) children,
) => showModalBottomSheet(
  context: context,
  barrierColor: Colors.transparent,
  builder: (_) => StatefulBuilder(
    builder: (_, update) => SafeArea(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: children(update),
        ),
      ),
    ),
  ),
);

/// A slider that records one undo step per drag and applies on release.
Widget _slider(
  EditorController c,
  StateSetter update, {
  required String label,
  required double value,
  required double min,
  required double max,
  required String Function(double) show,
  required void Function(double) set,
  bool video = true,
}) => Row(
  children: [
    SizedBox(width: 70, child: Text(label)),
    Expanded(
      child: Slider(
        value: value.clamp(min, max),
        min: min,
        max: max,
        onChangeStart: (_) => c.checkpoint(),
        onChanged: (v) {
          update(() => set(v));
          c.touch();
        },
        onChangeEnd: (_) => c.commit(video: video),
      ),
    ),
    SizedBox(width: 52, child: Text(show(value))),
  ],
);

String _percent(double v) => '${(v * 100).round()}%';
String _seconds(double ms) => '${(ms / 1000).toStringAsFixed(1)}s';

Future<void> showSpeed(
  BuildContext context,
  EditorController c,
  VideoClip clip,
) => _sheet(
  context,
  (update) => [
    Wrap(
      spacing: 8,
      children: [
        for (final s in const [0.25, 0.5, 1.0, 1.5, 2.0, 4.0])
          ChoiceChip(
            label: Text('${s}x'),
            selected: clip.speed == s,
            onSelected: (_) => update(() => c.edit(() => clip.speed = s)),
          ),
      ],
    ),
  ],
);

Future<void> showClipVolume(
  BuildContext context,
  EditorController c,
  VideoClip clip,
) => _sheet(
  context,
  (update) => [
    _slider(
      c,
      update,
      label: 'Volume',
      value: clip.volume,
      min: 0,
      max: 1,
      show: _percent,
      set: (v) => clip.volume = v,
    ),
  ],
);

Future<void> showClipFade(
  BuildContext context,
  EditorController c,
  VideoClip clip,
) => _sheet(
  context,
  (update) => [
    const Text('Fade through black'),
    _slider(
      c,
      update,
      label: 'Fade in',
      value: clip.fadeInMs.toDouble(),
      min: 0,
      max: 2000,
      show: _seconds,
      set: (v) => clip.fadeInMs = v.round(),
    ),
    _slider(
      c,
      update,
      label: 'Fade out',
      value: clip.fadeOutMs.toDouble(),
      min: 0,
      max: 2000,
      show: _seconds,
      set: (v) => clip.fadeOutMs = v.round(),
    ),
  ],
);

Future<void> showAudioVolume(
  BuildContext context,
  EditorController c,
  AudioItem a,
) => _sheet(
  context,
  (update) => [
    _slider(
      c,
      update,
      label: 'Volume',
      value: a.volume,
      min: 0,
      max: 1,
      show: _percent,
      set: (v) => a.volume = v,
    ),
    _slider(
      c,
      update,
      label: 'Fade in',
      value: a.fadeInMs.toDouble(),
      min: 0,
      max: 5000,
      show: _seconds,
      set: (v) => a.fadeInMs = v.round(),
    ),
    _slider(
      c,
      update,
      label: 'Fade out',
      value: a.fadeOutMs.toDouble(),
      min: 0,
      max: 5000,
      show: _seconds,
      set: (v) => a.fadeOutMs = v.round(),
    ),
  ],
);

Future<void> showFilters(
  BuildContext context,
  EditorController c,
  VideoClip clip,
) => _sheet(
  context,
  (update) => [
    Wrap(
      spacing: 8,
      runSpacing: 8,
      children: [
        for (final f in filters.entries)
          ChoiceChip(
            label: Text(f.value.label),
            selected: clip.filter == f.key,
            onSelected: (_) => update(() => c.edit(() => clip.filter = f.key)),
          ),
      ],
    ),
    TextButton(
      onPressed: () => c.edit(() {
        for (final other in c.project.clips) {
          other.filter = clip.filter;
        }
      }),
      child: const Text('Apply to all clips'),
    ),
  ],
);

Future<void> showTextStyleSheet(
  BuildContext context,
  EditorController c,
  TextItem t,
) => _sheet(
  context,
  (update) => [
    _slider(
      c,
      update,
      label: 'Size',
      value: t.size,
      min: .03,
      max: .18,
      show: (v) => '${(v * 1000).round()}',
      set: (v) => t.size = v,
      video: false,
    ),
    Wrap(
      spacing: 10,
      children: [
        for (final color in const [
          0xFFFFFFFF,
          0xFF000000,
          0xFFFFD600,
          0xFFFF5252,
          0xFF40C4FF,
          0xFF69F0AE,
          0xFFFF80AB,
        ])
          GestureDetector(
            onTap: () =>
                update(() => c.edit(() => t.color = color, video: false)),
            child: CircleAvatar(
              radius: 16,
              backgroundColor: Color(color),
              child: t.color == color
                  ? const Icon(Icons.check, size: 18, color: Colors.grey)
                  : null,
            ),
          ),
      ],
    ),
    SwitchListTile(
      title: const Text('Background box'),
      value: t.background,
      onChanged: (v) =>
          update(() => c.edit(() => t.background = v, video: false)),
    ),
  ],
);

Future<void> showAdjust(
  BuildContext context,
  EditorController c,
  VideoClip clip,
) => _sheet(
  context,
  (update) => [
    for (final (label, value, set) in <(String, double, void Function(double))>[
      ('Bright', clip.brightness, (v) => clip.brightness = v),
      ('Contrast', clip.contrast, (v) => clip.contrast = v),
      ('Saturation', clip.saturation, (v) => clip.saturation = v),
      ('Warmth', clip.warmth, (v) => clip.warmth = v),
    ])
      _slider(
        c,
        update,
        label: label,
        value: value,
        min: -1,
        max: 1,
        show: (v) => '${(v * 100).round()}',
        set: set,
      ),
    TextButton(
      onPressed: () => update(
        () => c.edit(() {
          clip.brightness = 0;
          clip.contrast = 0;
          clip.saturation = 0;
          clip.warmth = 0;
        }),
      ),
      child: const Text('Reset'),
    ),
  ],
);

Future<void> showTransform(
  BuildContext context,
  EditorController c,
  VideoClip clip,
) => _sheet(
  context,
  (update) => [
    Row(
      mainAxisAlignment: MainAxisAlignment.spaceEvenly,
      children: [
        TextButton.icon(
          onPressed: () =>
              update(() => c.edit(() => clip.turns = (clip.turns + 1) % 4)),
          icon: const Icon(Icons.rotate_90_degrees_cw),
          label: const Text('Rotate'),
        ),
        TextButton.icon(
          onPressed: () =>
              update(() => c.edit(() => clip.mirror = !clip.mirror)),
          icon: const Icon(Icons.flip),
          label: const Text('Mirror'),
        ),
      ],
    ),
    _slider(
      c,
      update,
      label: 'Zoom',
      value: clip.zoom,
      min: 1,
      max: 3,
      show: (v) => '${v.toStringAsFixed(1)}x',
      set: (v) => clip.zoom = v,
    ),
  ],
);

Future<void> showDissolve(
  BuildContext context,
  EditorController c,
  VideoClip clip,
) => _sheet(
  context,
  (update) => [
    const Text('Cross dissolve from the previous clip'),
    _slider(
      c,
      update,
      label: 'Length',
      value: clip.transitionMs.toDouble(),
      min: 0,
      max: 2000,
      show: _seconds,
      set: (v) => clip.transitionMs = v.round(),
    ),
  ],
);
