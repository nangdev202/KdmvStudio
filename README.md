# KdmvCut

A video editor for iPhone and Android. The interface is Flutter; video is
processed on the device by AVFoundation (iOS) and Media3 (Android).

## Features

- Import several videos and photos; trim, split, reorder, copy, delete
- Speed 0.25x to 4x, clip volume, fade through black
- Color filters; brightness, contrast, saturation, warmth
- Rotate, mirror, zoom
- Cross dissolve (iPhone; Android cuts for now)
- Voice recording
- Text with colors, size and background box, dragged on the preview
- Music with trim, split, volume and fades
- 9:16, 16:9, 1:1 and 4:5 canvas
- Export MP4 at 480p, 720p or 1080p to the gallery
- Undo and redo; projects save automatically

## Not built yet

Auto captions, background removal, overlay (picture in picture) tracks,
keyframes, other transitions, stickers, templates.

## Using the timeline

Scroll to move the playhead. Tap an item to select it, then drag its white
handles to trim. Long press and drag up or down to zoom.

## Run

```sh
export PATH="$HOME/development/flutter/bin:$PATH"
flutter run                 # on a connected phone or running simulator
flutter test                # editing logic
flutter test integration_test/engine_test.dart -d <device> \
  --dart-define=FIXTURES=<folder with red.mp4, blue.mp4, music.m4a>
```

## Layout

| Path | Contents |
| --- | --- |
| `lib/` | Interface, project model, editing logic |
| `ios/Runner/VideoEngine.swift` | iPhone preview and export |
| `android/app/src/main/kotlin/com/kdmv/kdmvcut/VideoEngine.kt` | Android preview and export |
