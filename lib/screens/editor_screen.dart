import 'dart:io';

import 'package:file_picker/file_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:gal/gal.dart';
import 'package:image_picker/image_picker.dart';

import '../editor_controller.dart';
import '../engine.dart';
import '../models.dart';
import '../text_render.dart';
import '../widgets/preview.dart';
import '../widgets/record_sheet.dart';
import '../widgets/sheets.dart';
import '../widgets/timeline.dart';

class EditorScreen extends StatefulWidget {
  const EditorScreen(this.project, {super.key});
  final Project project;

  @override
  State<EditorScreen> createState() => _EditorScreenState();
}

class _EditorScreenState extends State<EditorScreen> {
  late final c = EditorController(widget.project);

  @override
  void initState() {
    super.initState();
    c.start();
  }

  @override
  void dispose() {
    c.dispose();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() action) async {
    try {
      await action();
    } catch (e) {
      _message('$e');
    }
  }

  void _message(String text) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
  }

  Future<void> _addVideos() => _run(() async {
    final picked = await ImagePicker().pickMultipleMedia();
    await c.addVideos([for (final f in picked) f.path]);
  });

  Future<void> _addAudio() => _run(() async {
    final file = await FilePicker.pickFile(type: FileType.audio);
    if (file?.path != null) await c.addAudio(file!.path!, file.name);
  });

  Future<void> _record() => _run(() async {
    Engine.pause();
    final path = await recordVoice(context);
    if (path != null) await c.addAudio(path, 'Voice');
  });

  Future<void> _addText() async {
    Engine.pause();
    final value = await askText(context);
    if (value != null) c.addText(value);
  }

  Future<void> _export() async {
    Engine.pause();
    final short = await pickResolution(context);
    if (short == null || !mounted) return;
    c.exportProgress.value = 0;
    var cancelled = false;
    showDialog(
      context: context,
      barrierDismissible: false,
      builder: (dialog) => PopScope(
        canPop: false,
        child: AlertDialog(
          title: const Text('Exporting'),
          content: ValueListenableBuilder(
            valueListenable: c.exportProgress,
            builder: (_, v, _) =>
                LinearProgressIndicator(value: v == 0 ? null : v),
          ),
          actions: [
            TextButton(
              onPressed: () {
                cancelled = true;
                Engine.cancelExport();
              },
              child: const Text('Cancel'),
            ),
          ],
        ),
      ),
    );
    final navigator = Navigator.of(context, rootNavigator: true);
    String result;
    try {
      final (w, h) = c.project.ratio.pixels(short);
      final overlays = await renderOverlays(c.project, w, h);
      final path = await Engine.export(c.timeline(short), overlays);
      await Gal.putVideo(path);
      await File(path).delete();
      result = 'Saved to your gallery';
    } catch (e) {
      result = cancelled ? 'Export cancelled' : 'Export failed: $e';
    }
    navigator.pop();
    _message(result);
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: c,
      builder: (context, _) => Scaffold(
        appBar: AppBar(
          title: Text(c.project.name),
          actions: [
            PopupMenuButton<Ratio>(
              onSelected: (r) => c.edit(() => c.project.ratio = r),
              itemBuilder: (_) => [
                for (final r in Ratio.values)
                  PopupMenuItem(value: r, child: Text(r.label)),
              ],
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Text(c.project.ratio.label),
              ),
            ),
            FilledButton(
              onPressed: c.project.clips.isEmpty ? null : _export,
              child: const Text('Export'),
            ),
            const SizedBox(width: 8),
          ],
        ),
        body: SafeArea(
          child: Column(
            children: [
              Expanded(child: Preview(c)),
              _transport(),
              SizedBox(
                height: 170,
                child: c.project.clips.isEmpty
                    ? Center(
                        child: FilledButton.icon(
                          onPressed: _addVideos,
                          icon: const Icon(Icons.add),
                          label: const Text('Add video or photo'),
                        ),
                      )
                    : Timeline(c),
              ),
              _toolbar(),
            ],
          ),
        ),
      ),
    );
  }

  Widget _transport() => Row(
    children: [
      const SizedBox(width: 12),
      SizedBox(
        width: 110,
        child: ValueListenableBuilder(
          valueListenable: c.position,
          builder: (_, at, _) => Text(
            '${_time(at)} / ${_time(c.project.durationMs)}',
            style: const TextStyle(fontSize: 12),
          ),
        ),
      ),
      const Spacer(),
      ValueListenableBuilder(
        valueListenable: c.playing,
        builder: (_, on, _) => IconButton(
          onPressed: c.togglePlay,
          icon: Icon(on ? Icons.pause : Icons.play_arrow),
        ),
      ),
      const Spacer(),
      IconButton(
        onPressed: c.canUndo ? c.undo : null,
        icon: const Icon(Icons.undo),
      ),
      IconButton(
        onPressed: c.canRedo ? c.redo : null,
        icon: const Icon(Icons.redo),
      ),
    ],
  );

  static String _time(int ms) =>
      '${ms ~/ 60000}:${(ms ~/ 1000 % 60).toString().padLeft(2, '0')}'
      '.${ms ~/ 100 % 10}';

  Widget _toolbar() {
    final clip = c.clip;
    final text = c.text;
    final audio = c.audio;
    final tools = <Widget>[
      if (c.selectedKind != null)
        _tool(Icons.keyboard_arrow_down, 'Done', () => c.select(null)),
      if (clip != null) ...[
        _tool(Icons.content_cut, 'Split', _split),
        _tool(Icons.speed, 'Speed', () => showSpeed(context, c, clip)),
        _tool(
          Icons.volume_up,
          'Volume',
          () => showClipVolume(context, c, clip),
        ),
        _tool(
          Icons.auto_awesome,
          'Filter',
          () => showFilters(context, c, clip),
        ),
        _tool(Icons.tune, 'Adjust', () => showAdjust(context, c, clip)),
        _tool(
          Icons.crop_rotate,
          'Transform',
          () => showTransform(context, c, clip),
        ),
        if (c.project.clips.indexOf(clip) > 0)
          _tool(
            Icons.compare,
            'Dissolve',
            () => showDissolve(context, c, clip),
          ),
        _tool(Icons.gradient, 'Fade', () => showClipFade(context, c, clip)),
        _tool(Icons.arrow_back, 'Move left', () => c.moveClip(-1)),
        _tool(Icons.arrow_forward, 'Move right', () => c.moveClip(1)),
        _tool(Icons.copy, 'Copy', c.duplicateSelected),
      ] else if (text != null) ...[
        _tool(Icons.edit, 'Edit', () async {
          final value = await askText(context, initial: text.text);
          if (value != null) {
            c.edit(() => text.text = value, video: false);
          }
        }),
        _tool(
          Icons.palette,
          'Style',
          () => showTextStyleSheet(context, c, text),
        ),
        _tool(Icons.copy, 'Copy', c.duplicateSelected),
      ] else if (audio != null) ...[
        _tool(Icons.content_cut, 'Split', _split),
        _tool(
          Icons.volume_up,
          'Volume',
          () => showAudioVolume(context, c, audio),
        ),
      ] else ...[
        _tool(Icons.add_box_outlined, 'Media', _addVideos),

        _tool(Icons.title, 'Text', c.project.clips.isEmpty ? null : _addText),
        _tool(
          Icons.music_note,
          'Music',
          c.project.clips.isEmpty ? null : _addAudio,
        ),
        _tool(Icons.content_cut, 'Split', _split),
        _tool(Icons.mic, 'Record', c.project.clips.isEmpty ? null : _record),
      ],
      if (c.selectedKind != null)
        _tool(Icons.delete_outline, 'Delete', c.deleteSelected),
    ];
    return SizedBox(
      height: 64,
      child: ListView(scrollDirection: Axis.horizontal, children: tools),
    );
  }

  void _split() {
    if (!c.split()) _message('Move the playhead inside an item to split it');
  }

  Widget _tool(IconData icon, String label, VoidCallback? onTap) => InkWell(
    onTap: onTap,
    child: SizedBox(
      width: 76,
      child: Opacity(
        opacity: onTap == null ? .35 : 1,
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(icon),
            const SizedBox(height: 4),
            Text(label, style: const TextStyle(fontSize: 11)),
          ],
        ),
      ),
    ),
  );
}
