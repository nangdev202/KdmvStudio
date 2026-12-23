import AVFoundation
import CoreImage
import Flutter
import UIKit

// MARK: - Timeline description sent from Dart

private func ms(_ value: Int) -> CMTime { CMTime(value: CMTimeValue(value), timescale: 1000) }

private func int(_ value: Any?) -> Int { (value as? NSNumber)?.intValue ?? 0 }
private func double(_ value: Any?) -> Double { (value as? NSNumber)?.doubleValue ?? 0 }

private struct Overlay {
  let image: CIImage
  let start: Double
  let end: Double
}

private struct Built {
  let composition: AVMutableComposition
  let video: AVMutableVideoComposition
  let audio: AVMutableAudioMix
}

private struct EngineError: LocalizedError {
  let errorDescription: String?
  init(_ message: String) { errorDescription = message }
}

// MARK: - Compositor

/// How to draw one clip.
private struct Layer {
  let trackID: CMPersistentTrackID
  let timeRange: CMTimeRange
  let orientation: CGImagePropertyOrientation
  let matrix: [Double]?
  let turns: Int
  let mirror: Bool
  let zoom: Double
  let fadeIn: Double
  let fadeOut: Double
}

/// A stretch of the timeline showing one clip, or a dissolve between two.
private final class ClipInstruction: NSObject, AVVideoCompositionInstructionProtocol {
  let timeRange: CMTimeRange
  let enablePostProcessing = false
  let containsTweening = true
  let requiredSourceTrackIDs: [NSValue]?
  let passthroughTrackID = kCMPersistentTrackID_Invalid

  let layers: [Layer]
  let overlays: [Overlay]

  init(timeRange: CMTimeRange, layers: [Layer], overlays: [Overlay]) {
    self.timeRange = timeRange
    self.layers = layers
    self.requiredSourceTrackIDs = layers.map { NSNumber(value: $0.trackID) }
    self.overlays = overlays
  }
}

private final class Compositor: NSObject, AVVideoCompositing {
  // No colour management: filter maths runs on the stored values, matching Android.
  private let context = CIContext(options: [.workingColorSpace: NSNull()])

  let sourcePixelBufferAttributes: [String: Any]? = [
    kCVPixelBufferPixelFormatTypeKey as String: [kCVPixelFormatType_32BGRA]
  ]
  let requiredPixelBufferAttributesForRenderContext: [String: Any] = [
    kCVPixelBufferPixelFormatTypeKey as String: [kCVPixelFormatType_32BGRA]
  ]

  func renderContextChanged(_ newRenderContext: AVVideoCompositionRenderContext) {}

  private func draw(
    _ clip: Layer, _ request: AVAsynchronousVideoCompositionRequest, _ canvas: CGRect
  ) -> CIImage {
    let size = canvas.size
    var frame = CIImage(color: .black).cropped(to: canvas)
      if let source = request.sourceFrame(byTrackID: clip.trackID) {
        var image = CIImage(cvPixelBuffer: source).oriented(clip.orientation)
        if clip.mirror { image = image.oriented(.upMirrored) }
        let turns: [CGImagePropertyOrientation] = [.up, .right, .down, .left]
        image = image.oriented(turns[clip.turns % 4])
        if clip.zoom > 1 {
          let crop = image.extent.insetBy(
            dx: image.extent.width * (1 - 1 / clip.zoom) / 2,
            dy: image.extent.height * (1 - 1 / clip.zoom) / 2)
          image = image.cropped(to: crop)
        }
        image = image.transformed(
          by: CGAffineTransform(translationX: -image.extent.minX, y: -image.extent.minY))
        let scale = min(size.width / image.extent.width, size.height / image.extent.height)
        image = image.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        image = image.transformed(
          by: CGAffineTransform(
            translationX: (size.width - image.extent.width) / 2,
            y: (size.height - image.extent.height) / 2))
        if let m = clip.matrix {
          image = image.applyingFilter(
            "CIColorMatrix",
            parameters: [
              "inputRVector": CIVector(x: m[0], y: m[1], z: m[2], w: m[3]),
              "inputGVector": CIVector(x: m[5], y: m[6], z: m[7], w: m[8]),
              "inputBVector": CIVector(x: m[10], y: m[11], z: m[12], w: m[13]),
              "inputBiasVector": CIVector(x: m[4] / 255, y: m[9] / 255, z: m[14] / 255, w: 0),
            ]
          ).applyingFilter("CIColorClamp")
        }
        let t = request.compositionTime.seconds - clip.timeRange.start.seconds
        let left = clip.timeRange.duration.seconds - t
        var level = 1.0
        if clip.fadeIn > 0 { level = min(level, max(0, t / clip.fadeIn)) }
        if clip.fadeOut > 0 { level = min(level, max(0, left / clip.fadeOut)) }
        if level < 1 {
          image = image.applyingFilter(
            "CIColorMatrix",
            parameters: [
              "inputRVector": CIVector(x: level, y: 0, z: 0, w: 0),
              "inputGVector": CIVector(x: 0, y: level, z: 0, w: 0),
              "inputBVector": CIVector(x: 0, y: 0, z: level, w: 0),
            ])
        }
        frame = image.composited(over: frame)
      }
    return frame.cropped(to: canvas)
  }

  func startRequest(_ request: AVAsynchronousVideoCompositionRequest) {
    autoreleasepool {
      guard let clip = request.videoCompositionInstruction as? ClipInstruction,
        let output = request.renderContext.newPixelBuffer()
      else {
        request.finish(with: EngineError("Could not render a frame"))
        return
      }
      let size = request.renderContext.size
      let canvas = CGRect(origin: .zero, size: size)
      var frame = CIImage(color: .black).cropped(to: canvas)

      if let first = clip.layers.first {
        frame = draw(first, request, canvas)
      }
      if clip.layers.count == 2 {
        let t = request.compositionTime.seconds - clip.timeRange.start.seconds
        frame = frame.applyingFilter(
          "CIDissolveTransition",
          parameters: [
            "inputTargetImage": draw(clip.layers[1], request, canvas),
            "inputTime": min(1, max(0, t / clip.timeRange.duration.seconds)),
          ])
      }

      let now = request.compositionTime.seconds
      for overlay in clip.overlays where now >= overlay.start && now < overlay.end {
        frame = overlay.image.composited(over: frame)
      }

      context.render(frame.cropped(to: canvas), to: output, bounds: canvas, colorSpace: nil)
      request.finish(withComposedVideoFrame: output)
    }
  }
}

// MARK: - Building the composition

private func orientation(of t: CGAffineTransform) -> CGImagePropertyOrientation {
  if t.a == 0 && t.b > 0 { return .right }
  if t.a == 0 && t.b < 0 { return .left }
  if t.a < 0 { return .down }
  return .up
}

private func addRamps(
  _ parameters: AVMutableAudioMixInputParameters, volume: Float,
  start: Int, duration: Int, fadeIn: Int, fadeOut: Int
) {
  // Ramps must not overlap, so each fade gets at most half of the item.
  let fadeIn = min(fadeIn, duration / 2)
  let fadeOut = min(fadeOut, duration / 2)
  parameters.setVolume(volume, at: ms(start))
  if fadeIn > 0 {
    parameters.setVolumeRamp(
      fromStartVolume: 0, toEndVolume: volume,
      timeRange: CMTimeRange(start: ms(start), duration: ms(fadeIn)))
  }
  if fadeOut > 0 {
    parameters.setVolumeRamp(
      fromStartVolume: volume, toEndVolume: 0,
      timeRange: CMTimeRange(start: ms(start + duration - fadeOut), duration: ms(fadeOut)))
  }
}

private func build(_ timeline: [String: Any], overlays: [Overlay]) async throws -> Built? {
  let clips = timeline["clips"] as? [[String: Any]] ?? []
  if clips.isEmpty { return nil }

  let composition = AVMutableComposition()
  // Clips alternate between two tracks so that neighbours can overlap.
  var videoTracks: [AVMutableCompositionTrack?] = [nil, nil]
  var audioTracks: [AVMutableCompositionTrack?] = [nil, nil]
  var clipMixes: [AVMutableAudioMixInputParameters?] = [nil, nil]
  var mixes: [AVMutableAudioMixInputParameters] = []
  var layers: [Layer] = []
  var overlaps: [Int] = []
  var cursor = 0

  for (index, clip) in clips.enumerated() {
    let lane = index % 2
    let asset = AVURLAsset(url: URL(fileURLWithPath: clip["path"] as! String))
    guard let source = try await asset.loadTracks(withMediaType: .video).first else {
      throw EngineError("A clip has no video")
    }
    let (available, transform) = try await source.load(.timeRange, .preferredTransform)
    let inMs = int(clip["inMs"])
    let outMs = int(clip["outMs"])
    let speed = double(clip["speed"])
    let duration = Int((Double(outMs - inMs) / speed).rounded())
    let overlap = int(clip["overlapMs"])
    let nextOverlap = index + 1 < clips.count ? int(clips[index + 1]["overlapMs"]) : 0
    let start = cursor - overlap
    let wanted = CMTimeRange(start: ms(inMs), end: ms(outMs))
    let range = CMTimeRangeGetIntersection(wanted, otherRange: available)

    if videoTracks[lane] == nil {
      videoTracks[lane] = composition.addMutableTrack(
        withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)
    }
    guard let videoTrack = videoTracks[lane] else {
      throw EngineError("Could not create a video track")
    }
    try videoTrack.insertTimeRange(range, of: source, at: ms(start))
    videoTrack.scaleTimeRange(
      CMTimeRange(start: ms(start), duration: range.duration), toDuration: ms(duration))

    if let sound = try await asset.loadTracks(withMediaType: .audio).first {
      let soundRange = CMTimeRangeGetIntersection(
        wanted, otherRange: try await sound.load(.timeRange))
      if soundRange.duration > .zero {
        if audioTracks[lane] == nil {
          audioTracks[lane] = composition.addMutableTrack(
            withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)
          let mix = AVMutableAudioMixInputParameters(track: audioTracks[lane])
          clipMixes[lane] = mix
          mixes.append(mix)
        }
        try audioTracks[lane]!.insertTimeRange(soundRange, of: sound, at: ms(start))
        audioTracks[lane]!.scaleTimeRange(
          CMTimeRange(start: ms(start), duration: soundRange.duration),
          toDuration: CMTimeMultiplyByFloat64(soundRange.duration, multiplier: 1 / speed))
        // A dissolve also crossfades the sound.
        addRamps(
          clipMixes[lane]!, volume: Float(double(clip["volume"])), start: start,
          duration: duration, fadeIn: max(int(clip["fadeInMs"]), overlap),
          fadeOut: max(int(clip["fadeOutMs"]), nextOverlap))
      }
    }

    layers.append(
      Layer(
        trackID: videoTrack.trackID,
        timeRange: CMTimeRange(start: ms(start), duration: ms(duration)),
        orientation: orientation(of: transform),
        matrix: (clip["matrix"] as? [NSNumber])?.map { $0.doubleValue },
        turns: int(clip["turns"]),
        mirror: clip["mirror"] as? Bool ?? false,
        zoom: max(1, double(clip["zoom"])),
        fadeIn: Double(int(clip["fadeInMs"])) / 1000,
        fadeOut: Double(int(clip["fadeOutMs"])) / 1000))
    overlaps.append(overlap)
    cursor = start + duration
  }

  var instructions: [ClipInstruction] = []
  for (index, layer) in layers.enumerated() {
    var from = layer.timeRange.start
    var to = layer.timeRange.end
    if overlaps[index] > 0 {
      let dissolve = CMTimeRange(start: from, duration: ms(overlaps[index]))
      instructions.append(
        ClipInstruction(
          timeRange: dissolve, layers: [layers[index - 1], layer], overlays: overlays))
      from = dissolve.end
    }
    if index + 1 < layers.count && overlaps[index + 1] > 0 {
      to = layers[index + 1].timeRange.start
    }
    if to > from {
      instructions.append(
        ClipInstruction(
          timeRange: CMTimeRange(start: from, end: to), layers: [layer], overlays: overlays))
    }
  }

  for item in timeline["audio"] as? [[String: Any]] ?? [] {
    let asset = AVURLAsset(url: URL(fileURLWithPath: item["path"] as! String))
    guard let sound = try await asset.loadTracks(withMediaType: .audio).first,
      let track = composition.addMutableTrack(
        withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)
    else { continue }
    let start = int(item["startMs"])
    let range = CMTimeRangeGetIntersection(
      CMTimeRange(start: ms(int(item["inMs"])), end: ms(int(item["outMs"]))),
      otherRange: try await sound.load(.timeRange))
    if range.duration <= .zero { continue }
    try track.insertTimeRange(range, of: sound, at: ms(start))
    let mix = AVMutableAudioMixInputParameters(track: track)
    addRamps(
      mix, volume: Float(double(item["volume"])), start: start,
      duration: Int(range.duration.seconds * 1000),
      fadeIn: int(item["fadeInMs"]), fadeOut: int(item["fadeOutMs"]))
    mixes.append(mix)
  }

  let video = AVMutableVideoComposition()
  video.customVideoCompositorClass = Compositor.self
  video.renderSize = CGSize(width: int(timeline["width"]), height: int(timeline["height"]))
  video.frameDuration = CMTime(value: 1, timescale: 30)
  video.instructions = instructions
  // Converts HDR footage to standard range.
  video.colorPrimaries = AVVideoColorPrimaries_ITU_R_709_2
  video.colorTransferFunction = AVVideoTransferFunction_ITU_R_709_2
  video.colorYCbCrMatrix = AVVideoYCbCrMatrix_ITU_R_709_2

  let audio = AVMutableAudioMix()
  audio.inputParameters = mixes
  return Built(composition: composition, video: video, audio: audio)
}

// MARK: - Photos

/// Writes a ten second, one frame per second video showing a photo.
private func stillVideo(from path: String) async throws -> URL {
  guard let photo = UIImage(contentsOfFile: path) else {
    throw EngineError("Cannot read this photo")
  }
  let pixels = CGSize(width: photo.size.width * photo.scale, height: photo.size.height * photo.scale)
  let scale = min(1, 1920 / max(pixels.width, pixels.height))
  let width = max(2, Int(pixels.width * scale) / 2 * 2)
  let height = max(2, Int(pixels.height * scale) / 2 * 2)
  let format = UIGraphicsImageRendererFormat()
  format.scale = 1
  format.opaque = true
  format.preferredRange = .standard
  // Drawing applies the photo's orientation.
  let picture = UIGraphicsImageRenderer(size: CGSize(width: width, height: height), format: format)
    .image { _ in photo.draw(in: CGRect(x: 0, y: 0, width: width, height: height)) }

  let url = FileManager.default.temporaryDirectory
    .appendingPathComponent("photo-\(UUID().uuidString).mp4")
  let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
  let input = AVAssetWriterInput(
    mediaType: .video,
    outputSettings: [
      AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: width, AVVideoHeightKey: height,
    ])
  let adaptor = AVAssetWriterInputPixelBufferAdaptor(
    assetWriterInput: input,
    sourcePixelBufferAttributes: [
      kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
      kCVPixelBufferWidthKey as String: width,
      kCVPixelBufferHeightKey as String: height,
    ])
  writer.add(input)
  guard writer.startWriting() else { throw writer.error ?? EngineError("Cannot write video") }
  writer.startSession(atSourceTime: .zero)
  var buffer: CVPixelBuffer?
  CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &buffer)
  guard let frame = buffer, let image = CIImage(image: picture) else {
    throw EngineError("Cannot write video")
  }
  CIContext().render(image, to: frame)
  for second in 0...10 {
    while !input.isReadyForMoreMediaData { try await Task.sleep(nanoseconds: 2_000_000) }
    // The last frame sits just before ten seconds so the video ends there.
    let time = second == 10 ? ms(9967) : ms(second * 1000)
    adaptor.append(frame, withPresentationTime: time)
  }
  input.markAsFinished()
  writer.endSession(atSourceTime: ms(10000))
  await writer.finishWriting()
  if writer.status != .completed { throw writer.error ?? EngineError("Cannot write video") }
  return url
}

// MARK: - Preview

private final class Preview: NSObject, FlutterTexture {
  let player = AVPlayer()
  private var output: AVPlayerItemVideoOutput?
  private var latest: CVPixelBuffer?
  private var link: CADisplayLink?
  private var seeking = false
  private var pendingSeek: CMTime?
  private var lastSent: (Int, Bool) = (-1, false)
  var textureId: Int64 = 0
  var onFrame: () -> Void = {}
  var onPosition: (Int, Bool) -> Void = { _, _ in }

  func start() {
    let link = CADisplayLink(target: self, selector: #selector(tick))
    link.add(to: .main, forMode: .common)
    self.link = link
  }

  func stop() {
    link?.invalidate()
    link = nil
    player.pause()
    player.replaceCurrentItem(with: nil)
  }

  func show(_ built: Built?, at position: Int) {
    player.pause()
    pendingSeek = nil
    seeking = false
    guard let built = built else {
      output = nil
      latest = nil
      player.replaceCurrentItem(with: nil)
      onFrame()
      return
    }
    let item = AVPlayerItem(asset: built.composition)
    item.videoComposition = built.video
    item.audioMix = built.audio
    item.audioTimePitchAlgorithm = .spectral
    let output = AVPlayerItemVideoOutput(pixelBufferAttributes: [
      kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
      kCVPixelBufferMetalCompatibilityKey as String: true,
    ])
    item.add(output)
    self.output = output
    player.replaceCurrentItem(with: item)
    seek(to: ms(position))
  }

  /// Seeks one at a time, always finishing on the newest request.
  func seek(to time: CMTime) {
    pendingSeek = time
    if !seeking { nextSeek() }
  }

  private func nextSeek() {
    guard let time = pendingSeek, let item = player.currentItem else { return }
    pendingSeek = nil
    seeking = true
    player.seek(to: time, toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] _ in
      DispatchQueue.main.async {
        guard let self = self, self.player.currentItem === item else { return }
        self.seeking = false
        self.nextSeek()
      }
    }
  }

  @objc private func tick() {
    guard let output = output, player.currentItem != nil else { return }
    let time = player.currentTime()
    if output.hasNewPixelBuffer(forItemTime: time),
      let buffer = output.copyPixelBuffer(forItemTime: time, itemTimeForDisplay: nil)
    {
      latest = buffer
      onFrame()
    }
    if seeking { return }
    let state = (Int((time.seconds * 1000).rounded()), player.rate != 0)
    if state != lastSent {
      // While paused Dart owns the position; only report playback and its end.
      if state.1 || lastSent.1 { onPosition(state.0, state.1) }
      lastSent = state
    }
  }

  func copyPixelBuffer() -> Unmanaged<CVPixelBuffer>? {
    latest.map { Unmanaged.passRetained($0) }
  }
}

// MARK: - Channel

final class VideoEngine: NSObject, FlutterStreamHandler {
  private static var shared: VideoEngine?

  private let textures: FlutterTextureRegistry
  private var preview: Preview?
  private var events: FlutterEventSink?
  private var loadNumber = 0
  private var export: AVAssetExportSession?
  private var progressTimer: Timer?

  static func register(messenger: FlutterBinaryMessenger, textures: FlutterTextureRegistry) {
    let engine = VideoEngine(textures: textures)
    shared = engine
    FlutterMethodChannel(name: "kdmvcut/engine", binaryMessenger: messenger)
      .setMethodCallHandler { call, result in engine.handle(call, result) }
    FlutterEventChannel(name: "kdmvcut/events", binaryMessenger: messenger)
      .setStreamHandler(engine)
  }

  private init(textures: FlutterTextureRegistry) {
    self.textures = textures
  }

  func onListen(withArguments arguments: Any?, eventSink: @escaping FlutterEventSink)
    -> FlutterError?
  {
    events = eventSink
    return nil
  }

  func onCancel(withArguments arguments: Any?) -> FlutterError? {
    events = nil
    return nil
  }

  private func handle(_ call: FlutterMethodCall, _ result: @escaping FlutterResult) {
    let args = call.arguments as? [String: Any] ?? [:]
    switch call.method {
    case "createPreview": result(createPreview())
    case "load": load(args, result)
    case "play":
      try? AVAudioSession.sharedInstance().setCategory(.playback)
      try? AVAudioSession.sharedInstance().setActive(true)
      preview?.player.play()
      result(nil)
    case "pause":
      preview?.player.pause()
      result(nil)
    case "seek":
      preview?.seek(to: ms(int(args["ms"])))
      result(nil)
    case "dispose":
      disposePreview()
      result(nil)
    case "export": startExport(args, result)
    case "cancelExport":
      export?.cancelExport()
      result(nil)
    case "durationMs": duration(args, result)
    case "imageToVideo": imageToVideo(args, result)
    case "thumbnail": thumbnail(args, result)
    default: result(FlutterMethodNotImplemented)
    }
  }

  private func createPreview() -> Int64 {
    disposePreview()
    let preview = Preview()
    let id = textures.register(preview)
    preview.textureId = id
    preview.onFrame = { [weak self] in self?.textures.textureFrameAvailable(id) }
    preview.onPosition = { [weak self] position, playing in
      self?.events?(["type": "position", "ms": position, "playing": playing])
    }
    preview.start()
    self.preview = preview
    return id
  }

  private func disposePreview() {
    loadNumber += 1
    guard let preview = preview else { return }
    preview.stop()
    textures.unregisterTexture(preview.textureId)
    self.preview = nil
  }

  private func fail(_ result: @escaping FlutterResult, _ error: Error) {
    result(FlutterError(code: "engine", message: error.localizedDescription, details: nil))
  }

  private func load(_ args: [String: Any], _ result: @escaping FlutterResult) {
    let timeline = args["timeline"] as? [String: Any] ?? [:]
    loadNumber += 1
    let number = loadNumber
    Task { @MainActor in
      do {
        let built = try await build(timeline, overlays: [])
        // A newer load may have started while this one was reading files.
        if number == self.loadNumber { self.preview?.show(built, at: int(args["positionMs"])) }
        result(nil)
      } catch {
        self.fail(result, error)
      }
    }
  }

  private func startExport(_ args: [String: Any], _ result: @escaping FlutterResult) {
    let timeline = args["timeline"] as? [String: Any] ?? [:]
    let overlays: [Overlay] = (args["overlays"] as? [[String: Any]] ?? []).compactMap { o in
      guard let path = o["path"] as? String,
        let image = CIImage(contentsOf: URL(fileURLWithPath: path))
      else { return nil }
      return Overlay(
        image: image, start: Double(int(o["startMs"])) / 1000, end: Double(int(o["endMs"])) / 1000)
    }
    preview?.player.pause()
    Task { @MainActor in
      do {
        guard let built = try await build(timeline, overlays: overlays),
          let session = AVAssetExportSession(
            asset: built.composition, presetName: AVAssetExportPresetHighestQuality)
        else { throw EngineError("Nothing to export") }
        let url = FileManager.default.temporaryDirectory
          .appendingPathComponent("kdmvcut-\(UUID().uuidString).mp4")
        session.outputURL = url
        session.outputFileType = .mp4
        session.videoComposition = built.video
        session.audioMix = built.audio
        session.audioTimePitchAlgorithm = .spectral
        self.export = session
        self.progressTimer = Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) {
          [weak self] _ in
          self?.events?(["type": "exportProgress", "value": Double(session.progress)])
        }
        await session.export()
        self.progressTimer?.invalidate()
        self.export = nil
        if session.status != .completed {
          try? FileManager.default.removeItem(at: url)
          throw session.error ?? EngineError("Export did not finish")
        }
        result(url.path)
      } catch {
        self.fail(result, error)
      }
    }
  }

  private func duration(_ args: [String: Any], _ result: @escaping FlutterResult) {
    let asset = AVURLAsset(url: URL(fileURLWithPath: args["path"] as! String))
    Task { @MainActor in
      do {
        let time = try await asset.load(.duration)
        result(Int(time.seconds * 1000))
      } catch {
        self.fail(result, error)
      }
    }
  }

  private func imageToVideo(_ args: [String: Any], _ result: @escaping FlutterResult) {
    let path = args["path"] as! String
    Task.detached {
      do {
        let url = try await stillVideo(from: path)
        await MainActor.run { result(url.path) }
      } catch {
        await MainActor.run { self.fail(result, error) }
      }
    }
  }

  private func thumbnail(_ args: [String: Any], _ result: @escaping FlutterResult) {
    let asset = AVURLAsset(url: URL(fileURLWithPath: args["path"] as! String))
    let generator = AVAssetImageGenerator(asset: asset)
    generator.appliesPreferredTrackTransform = true
    generator.maximumSize = CGSize(width: 240, height: 240)
    let time = NSValue(time: ms(int(args["ms"])))
    generator.generateCGImagesAsynchronously(forTimes: [time]) { _, image, _, _, _ in
      // Keeps the generator alive until it has answered.
      _ = generator
      let data = image.flatMap { UIImage(cgImage: $0).jpegData(compressionQuality: 0.7) }
      DispatchQueue.main.async { result(data.map { FlutterStandardTypedData(bytes: $0) }) }
    }
  }
}
