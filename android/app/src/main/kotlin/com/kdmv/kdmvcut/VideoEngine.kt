@file:androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)

package com.kdmv.kdmvcut

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Size
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.AudioProcessor.AudioFormat
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.audio.SpeedProvider
import androidx.media3.common.Effect
import androidx.media3.effect.BitmapOverlay
import androidx.media3.effect.Crop
import androidx.media3.effect.DefaultVideoFrameProcessor
import androidx.media3.effect.OverlayEffect
import androidx.media3.effect.Presentation
import androidx.media3.effect.RgbMatrix
import androidx.media3.effect.ScaleAndRotateTransformation
import androidx.media3.effect.SingleInputVideoGraph
import androidx.media3.effect.StaticOverlaySettings
import androidx.media3.effect.TextureOverlay
import androidx.media3.transformer.Composition
import androidx.media3.transformer.CompositionPlayer
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.ProgressHolder
import androidx.media3.transformer.Transformer
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import io.flutter.view.TextureRegistry
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.util.UUID
import java.util.concurrent.Executors
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToLong

private typealias Json = Map<*, *>

private fun Json.long(key: String) = (this[key] as? Number)?.toLong() ?: 0L

private fun Json.float(key: String) = (this[key] as? Number)?.toFloat() ?: 0f

private fun Json.list(key: String) = (this[key] as? List<*>).orEmpty().map { it as Json }

/** Volume with fade in and out, measured from the start of one item's output. */
private class Gain(
    private val volume: Float,
    private val durationUs: Long,
    fadeInUs: Long,
    fadeOutUs: Long,
) : BaseAudioProcessor() {
    // Each fade gets at most half of the item, so they never overlap.
    private val fadeIn = min(fadeInUs, durationUs / 2)
    private val fadeOut = min(fadeOutUs, durationUs / 2)
    private var offsetUs = 0L
    private var frames = 0L

    override fun onConfigure(inputAudioFormat: AudioFormat): AudioFormat {
        if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT) {
            throw AudioProcessor.UnhandledAudioFormatException(inputAudioFormat)
        }
        return inputAudioFormat
    }

    override fun onFlush(streamMetadata: AudioProcessor.StreamMetadata) {
        offsetUs = max(0L, streamMetadata.positionOffsetUs)
        frames = 0
    }

    override fun queueInput(inputBuffer: ByteBuffer) {
        val channels = inputAudioFormat.channelCount
        val out = replaceOutputBuffer(inputBuffer.remaining())
        while (inputBuffer.remaining() >= channels * 2) {
            val at = offsetUs + frames * 1_000_000 / inputAudioFormat.sampleRate
            var level = volume
            if (fadeIn > 0 && at < fadeIn) level *= at.toFloat() / fadeIn
            val left = durationUs - at
            if (fadeOut > 0 && left < fadeOut) level *= max(0L, left).toFloat() / fadeOut
            repeat(channels) { out.putShort((inputBuffer.short * level).toInt().toShort()) }
            frames++
        }
        out.flip()
    }
}

/** A clip's colour filter and fade through black, as one 4x4 matrix per frame. */
private class ClipColor(
    private val filter: List<Float>?,
    private val startUs: Long,
    private val durationUs: Long,
    private val fadeInUs: Long,
    private val fadeOutUs: Long,
) : RgbMatrix {
    override fun getMatrix(presentationTimeUs: Long, useHdr: Boolean): FloatArray {
        val t = presentationTimeUs - startUs
        var level = 1f
        if (fadeInUs > 0) level = min(level, max(0f, t.toFloat() / fadeInUs))
        if (fadeOutUs > 0) level = min(level, max(0f, (durationUs - t).toFloat() / fadeOutUs))
        // OpenGL matrices are column major; the fourth column holds the offsets.
        val m = FloatArray(16)
        for (row in 0..2) {
            for (col in 0..2) {
                m[col * 4 + row] = (filter?.get(row * 5 + col) ?: if (row == col) 1f else 0f) * level
            }
            m[12 + row] = (filter?.get(row * 5 + 4) ?: 0f) / 255f * level
        }
        m[15] = 1f
        return m
    }
}

/** A full-canvas text image shown only between two times. */
private class TimedOverlay(
    private val image: Bitmap,
    private val startUs: Long,
    private val endUs: Long,
) : BitmapOverlay() {
    private val visible = StaticOverlaySettings.Builder().build()
    private val hidden = StaticOverlaySettings.Builder().setAlphaScale(0f).build()

    override fun getBitmap(presentationTimeUs: Long) = image

    override fun getOverlaySettings(presentationTimeUs: Long) =
        if (presentationTimeUs in startUs until endUs) visible else hidden
}

class VideoEngine(
    private val context: Context,
    messenger: BinaryMessenger,
    private val textures: TextureRegistry,
) : MethodChannel.MethodCallHandler, EventChannel.StreamHandler {
    private val main = Handler(Looper.getMainLooper())
    private val background = Executors.newSingleThreadExecutor()
    private var events: EventChannel.EventSink? = null

    private var surface: TextureRegistry.SurfaceProducer? = null
    private var player: CompositionPlayer? = null
    private var lastTimeline: Json? = null

    private var transformer: Transformer? = null
    private var exportResult: MethodChannel.Result? = null
    private var exportFile: File? = null

    init {
        MethodChannel(messenger, "kdmvcut/engine").setMethodCallHandler(this)
        EventChannel(messenger, "kdmvcut/events").setStreamHandler(this)
    }

    override fun onListen(arguments: Any?, sink: EventChannel.EventSink?) {
        events = sink
    }

    override fun onCancel(arguments: Any?) {
        events = null
    }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        try {
            when (call.method) {
                "createPreview" -> result.success(createPreview())
                "load" -> {
                    load(call.argument<Json>("timeline")!!, call.argument<Number>("positionMs")!!.toLong())
                    result.success(null)
                }
                "play" -> {
                    player?.play()
                    result.success(null)
                }
                "pause" -> {
                    player?.pause()
                    result.success(null)
                }
                "seek" -> {
                    player?.seekTo(call.argument<Number>("ms")!!.toLong())
                    result.success(null)
                }
                "dispose" -> {
                    disposePreview()
                    result.success(null)
                }
                "export" -> export(call.argument<Json>("timeline")!!, call.argument<List<Json>>("overlays")!!, result)
                "cancelExport" -> {
                    cancelExport()
                    result.success(null)
                }
                "durationMs" -> onBackground(result) { duration(call.argument<String>("path")!!) }
                "imageToVideo" -> imageToVideo(call.argument<String>("path")!!, result)
                "thumbnail" -> onBackground(result) {
                    thumbnail(call.argument<String>("path")!!, call.argument<Number>("ms")!!.toLong())
                }
                else -> result.notImplemented()
            }
        } catch (e: Exception) {
            result.error("engine", e.message, null)
        }
    }

    private fun onBackground(result: MethodChannel.Result, work: () -> Any?) {
        background.execute {
            try {
                val value = work()
                main.post { result.success(value) }
            } catch (e: Exception) {
                main.post { result.error("engine", e.message, null) }
            }
        }
    }

    // --- composition ---------------------------------------------------------

    // Filter maths runs on the stored values, matching iOS.
    private fun frameProcessors() = DefaultVideoFrameProcessor.Factory.Builder()
        .setSdrWorkingColorSpace(DefaultVideoFrameProcessor.WORKING_COLOR_SPACE_ORIGINAL)
        .build()

    private fun mediaItem(item: Json) = MediaItem.Builder()
        .setUri(Uri.fromFile(File(item["path"] as String)))
        .setClippingConfiguration(
            MediaItem.ClippingConfiguration.Builder()
                .setStartPositionMs(item.long("inMs"))
                .setEndPositionMs(item.long("outMs"))
                .build()
        )
        .build()

    /** Zoom crop, then mirror, then clockwise turns, in the same order as iOS. */
    private fun transforms(clip: Json): List<Effect> {
        val effects = mutableListOf<Effect>()
        val turns = clip.long("turns").toInt()
        val mirror = clip["mirror"] == true
        val zoom = clip.float("zoom")
        if (zoom > 1f) effects.add(Crop(-1 / zoom, 1 / zoom, -1 / zoom, 1 / zoom))
        if (mirror || turns != 0) {
            effects.add(
                ScaleAndRotateTransformation.Builder()
                    .setScale(if (mirror) -1f else 1f, 1f)
                    // Media3 turns counterclockwise.
                    .setRotationDegrees((360f - turns * 90f) % 360f)
                    .build()
            )
        }
        return effects
    }

    private fun composition(timeline: Json, overlays: List<Json>): Composition? {
        val width = timeline.long("width").toInt()
        val height = timeline.long("height").toInt()
        var cursorUs = 0L
        val clips = timeline.list("clips").map { clip ->
            val speed = clip.float("speed")
            // Dissolve is not supported here yet: cut the overlap off the incoming
            // clip so timing still matches the editor.
            val overlapMs = clip.long("overlapMs")
            val inMs = clip.long("inMs") + (overlapMs * speed).roundToLong()
            val durationUs =
                (((clip.long("outMs") - clip.long("inMs")) / speed).roundToLong() - overlapMs) * 1000
            val fadeIn = clip.long("fadeInMs") * 1000
            val fadeOut = clip.long("fadeOutMs") * 1000
            val color = ClipColor(
                (clip["matrix"] as? List<*>)?.map { (it as Number).toFloat() },
                cursorUs, durationUs, fadeIn, fadeOut,
            )
            val builder = EditedMediaItem.Builder(mediaItem(clip + ("inMs" to inMs)))
                .setDurationUs(clip.long("sourceMs") * 1000)
                .setEffects(
                    Effects(
                        listOf(Gain(clip.float("volume"), durationUs, fadeIn, fadeOut)),
                        listOf(color) + transforms(clip) +
                            Presentation.createForWidthAndHeight(width, height, Presentation.LAYOUT_SCALE_TO_FIT),
                    )
                )
            if (speed != 1f) {
                builder.setSpeed(object : SpeedProvider {
                    override fun getSpeed(timeUs: Long) = speed
                    override fun getNextSpeedChangeTimeUs(timeUs: Long) = C.TIME_UNSET
                })
            }
            cursorUs += durationUs
            builder.build()
        }
        if (clips.isEmpty()) return null

        val sequences = mutableListOf(EditedMediaItemSequence.withAudioAndVideoFrom(clips))
        for (audio in timeline.list("audio")) {
            val durationUs = (audio.long("outMs") - audio.long("inMs")) * 1000
            if (durationUs <= 0) continue
            val item = EditedMediaItem.Builder(mediaItem(audio))
                .setDurationUs(audio.long("sourceMs") * 1000)
                .setRemoveVideo(true)
                .setEffects(
                    Effects(
                        listOf(
                            Gain(
                                audio.float("volume"), durationUs,
                                audio.long("fadeInMs") * 1000, audio.long("fadeOutMs") * 1000,
                            )
                        ),
                        emptyList(),
                    )
                )
                .build()
            val sequence = EditedMediaItemSequence.Builder(setOf(C.TRACK_TYPE_AUDIO))
            val startUs = audio.long("startMs") * 1000
            if (startUs > 0) sequence.addGap(startUs)
            sequences.add(sequence.addItem(item).build())
        }

        val builder = Composition.Builder(sequences)
        if (overlays.isNotEmpty()) {
            val images: List<TextureOverlay> = overlays.map {
                TimedOverlay(
                    BitmapFactory.decodeFile(it["path"] as String),
                    it.long("startMs") * 1000, it.long("endMs") * 1000,
                )
            }
            builder.setEffects(Effects(emptyList(), listOf(OverlayEffect(images))))
        }
        return builder.build()
    }

    // --- preview -------------------------------------------------------------

    private fun createPreview(): Long {
        disposePreview()
        val producer = textures.createSurfaceProducer()
        producer.setCallback(object : TextureRegistry.SurfaceProducer.Callback {
            // Android drops the surface in the background; reattach on return.
            override fun onSurfaceAvailable() {
                lastTimeline?.let { load(it, player?.currentPosition ?: 0) }
            }

            override fun onSurfaceCleanup() {
                player?.clearVideoSurface()
            }
        })
        surface = producer
        return producer.id()
    }

    private val tick = object : Runnable {
        private var wasPlaying = false

        override fun run() {
            val p = player ?: return
            val playing = p.isPlaying
            // While paused Dart owns the position; only report playback and its end.
            if (playing || wasPlaying) {
                events?.success(mapOf("type" to "position", "ms" to p.currentPosition.toInt(), "playing" to playing))
            }
            wasPlaying = playing
            main.postDelayed(this, 33)
        }
    }

    private fun releasePlayer() {
        main.removeCallbacks(tick)
        player?.release()
        player = null
    }

    private fun load(timeline: Json, positionMs: Long) {
        releasePlayer()
        lastTimeline = timeline
        val producer = surface ?: return
        val composition = composition(timeline, emptyList()) ?: return
        val width = timeline.long("width").toInt()
        val height = timeline.long("height").toInt()
        producer.setSize(width, height)
        // A player accepts one composition, so each edit gets a new one.
        val next = CompositionPlayer.Builder(context)
            .setVideoGraphFactory(SingleInputVideoGraph.Factory(frameProcessors()))
            .build()
        next.addListener(object : Player.Listener {
            override fun onPlayerError(error: PlaybackException) {
                events?.success(mapOf("type" to "error", "message" to "Preview failed: ${error.message}"))
            }
        })
        next.setVideoSurface(producer.surface, Size(width, height))
        next.setComposition(composition, positionMs)
        next.prepare()
        player = next
        main.post(tick)
    }

    private fun disposePreview() {
        releasePlayer()
        lastTimeline = null
        surface?.release()
        surface = null
    }

    // --- export --------------------------------------------------------------

    private val progress = object : Runnable {
        override fun run() {
            val t = transformer ?: return
            val holder = ProgressHolder()
            if (t.getProgress(holder) == Transformer.PROGRESS_STATE_AVAILABLE) {
                events?.success(mapOf("type" to "exportProgress", "value" to holder.progress / 100.0))
            }
            main.postDelayed(this, 200)
        }
    }

    private fun export(timeline: Json, overlays: List<Json>, result: MethodChannel.Result) {
        player?.pause()
        val composition = composition(timeline, overlays) ?: throw IllegalStateException("Nothing to export")
        val file = File(context.cacheDir, "kdmvcut-${UUID.randomUUID()}.mp4")
        val next = Transformer.Builder(context)
            .setVideoFrameProcessorFactory(frameProcessors())
            .addListener(object : Transformer.Listener {
                override fun onCompleted(composition: Composition, exportResult: ExportResult) {
                    finishExport(null)
                }

                override fun onError(composition: Composition, exportResult: ExportResult, exception: ExportException) {
                    finishExport(exception)
                }
            })
            .build()
        transformer = next
        exportResult = result
        exportFile = file
        next.start(composition, file.absolutePath)
        main.post(progress)
    }

    private fun finishExport(error: Exception?) {
        main.removeCallbacks(progress)
        val result = exportResult ?: return
        val file = exportFile!!
        transformer = null
        exportResult = null
        if (error == null) {
            result.success(file.absolutePath)
        } else {
            file.delete()
            result.error("engine", error.message, null)
        }
    }

    private fun cancelExport() {
        transformer?.cancel()
        // Transformer sends no callback after a cancel.
        finishExport(IllegalStateException("Cancelled"))
    }

    // --- photos --------------------------------------------------------------

    /** Writes a ten second video showing a photo. */
    private fun imageToVideo(path: String, result: MethodChannel.Result) {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(path, bounds)
        val longest = max(bounds.outWidth, bounds.outHeight)
        check(longest > 0) { "Cannot read this photo" }
        val file = File(context.cacheDir, "photo-${UUID.randomUUID()}.mp4")
        val image = MediaItem.Builder().setUri(Uri.fromFile(File(path))).setImageDurationMs(10_000).build()
        val item = EditedMediaItem.Builder(image)
            .setFrameRate(30)
            .setEffects(
                Effects(
                    emptyList(),
                    // Keeps the shape, with the longer side at most 1920.
                    listOf(Presentation.createForHeight(
                        (bounds.outHeight * min(1f, 1920f / longest)).toInt() / 2 * 2)),
                )
            )
            .build()
        Transformer.Builder(context)
            .addListener(object : Transformer.Listener {
                override fun onCompleted(composition: Composition, exportResult: ExportResult) {
                    result.success(file.absolutePath)
                }

                override fun onError(composition: Composition, exportResult: ExportResult, exception: ExportException) {
                    result.error("engine", exception.message, null)
                }
            })
            .build()
            .start(item, file.absolutePath)
    }

    // --- media info ----------------------------------------------------------

    private fun <T> read(path: String, block: (MediaMetadataRetriever) -> T): T {
        val retriever = MediaMetadataRetriever()
        try {
            retriever.setDataSource(path)
            return block(retriever)
        } finally {
            retriever.release()
        }
    }

    private fun duration(path: String): Int = read(path) {
        it.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toInt()
            ?: throw IllegalStateException("Cannot read this file")
    }

    private fun thumbnail(path: String, ms: Long): ByteArray? = read(path) {
        val frame = it.getFrameAtTime(ms * 1000) ?: return@read null
        val scale = min(1f, 240f / max(frame.width, frame.height))
        val small = Bitmap.createScaledBitmap(
            frame, (frame.width * scale).toInt(), (frame.height * scale).toInt(), true,
        )
        ByteArrayOutputStream().also { out -> small.compress(Bitmap.CompressFormat.JPEG, 70, out) }.toByteArray()
    }
}
