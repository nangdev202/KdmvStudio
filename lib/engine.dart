import 'package:flutter/services.dart';

/// Bridge to the native video engine (AVFoundation on iOS, Media3 on Android).
/// The same timeline description drives both preview and export.
class Engine {
  static const _channel = MethodChannel('kdmvcut/engine');
  static const _events = EventChannel('kdmvcut/events');

  static final Stream<Map<dynamic, dynamic>> events = _events
      .receiveBroadcastStream()
      .map((e) => e as Map<dynamic, dynamic>);

  static Future<int> createPreview() async =>
      (await _channel.invokeMethod<int>('createPreview'))!;

  static Future<void> load(Map<String, dynamic> timeline, int positionMs) =>
      _channel.invokeMethod('load', {
        'timeline': timeline,
        'positionMs': positionMs,
      });

  static Future<void> play() => _channel.invokeMethod('play');
  static Future<void> pause() => _channel.invokeMethod('pause');
  static Future<void> seek(int ms) => _channel.invokeMethod('seek', {'ms': ms});
  static Future<void> disposePreview() => _channel.invokeMethod('dispose');

  /// Returns the path of the exported MP4.
  static Future<String> export(
    Map<String, dynamic> timeline,
    List<Map<String, dynamic>> overlays,
  ) async => (await _channel.invokeMethod<String>('export', {
    'timeline': timeline,
    'overlays': overlays,
  }))!;

  static Future<void> cancelExport() => _channel.invokeMethod('cancelExport');

  static Future<int> durationMs(String path) async =>
      (await _channel.invokeMethod<int>('durationMs', {'path': path}))!;

  /// Returns the path of a ten second still video made from a photo.
  static Future<String> imageToVideo(String path) async =>
      (await _channel.invokeMethod<String>('imageToVideo', {'path': path}))!;

  static Future<Uint8List?> thumbnail(String path, int ms) =>
      _channel.invokeMethod<Uint8List>('thumbnail', {'path': path, 'ms': ms});
}
