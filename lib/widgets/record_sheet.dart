import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:path_provider/path_provider.dart';
import 'package:record/record.dart';

/// Records a voiceover and returns the file, or null if nothing was kept.
Future<String?> recordVoice(BuildContext context) =>
    showModalBottomSheet<String>(
      context: context,
      builder: (_) => const _RecordSheet(),
    );

class _RecordSheet extends StatefulWidget {
  const _RecordSheet();

  @override
  State<_RecordSheet> createState() => _RecordSheetState();
}

class _RecordSheetState extends State<_RecordSheet> {
  final _recorder = AudioRecorder();
  final _elapsed = Stopwatch();
  Timer? _timer;
  bool _recording = false;
  String? _problem;

  @override
  void dispose() {
    _timer?.cancel();
    // Also stops a recording that is abandoned by closing the sheet.
    _recorder.dispose();
    super.dispose();
  }

  Future<void> _toggle() async {
    try {
      if (_recording) {
        final path = await _recorder.stop();
        if (mounted) Navigator.pop(context, path);
        return;
      }
      if (!await _recorder.hasPermission()) {
        setState(() => _problem = 'Allow the microphone in Settings to record');
        return;
      }
      final dir = await getTemporaryDirectory();
      await _recorder.start(
        const RecordConfig(),
        path: '${dir.path}/voice-${DateTime.now().millisecondsSinceEpoch}.m4a',
      );
      _elapsed.start();
      _timer = Timer.periodic(
        const Duration(milliseconds: 200),
        (_) => setState(() {}),
      );
      setState(() => _recording = true);
    } catch (e) {
      setState(() => _problem = '$e');
    }
  }

  @override
  Widget build(BuildContext context) => SafeArea(
    child: Padding(
      padding: const EdgeInsets.all(24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            _problem ??
                (_recording
                    ? '${(_elapsed.elapsedMilliseconds / 1000).toStringAsFixed(1)}s'
                    : 'Voice is added at the playhead'),
          ),
          const SizedBox(height: 16),
          IconButton.filled(
            iconSize: 40,
            onPressed: _toggle,
            icon: Icon(_recording ? Icons.stop : Icons.mic),
          ),
        ],
      ),
    ),
  );
}
