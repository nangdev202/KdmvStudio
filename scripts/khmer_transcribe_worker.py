#!/usr/bin/env python3
"""CLI worker for transcribeKhmerKeepMix: optional vocal/BGM separation + Zero-Skip/High-Recall Khmer/Multilingual ASR."""

from __future__ import annotations

import argparse
import json
import math
import os
import subprocess
import sys
import uuid
import wave
from pathlib import Path
from typing import Any

from speech_timing import SAMPLE_RATE, build_qc_report, detect_bgm_or_sfx, khmer_tokens
from translator_worker import isolate_dialogue_audio, screen_segments, transcribe_adaptive
from voice_gender import analyze_speakers_and_gender


SUPPORTED_LANGS = ["km", "en", "th", "vi", "zh", "ja", "ko", "fr", "auto"]
VOCAL_ISOLATION_MODES = ["off", "auto", "always"]


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Optionally separate vocals from BGM/SFX and transcribe Khmer or multilingual audio to JSON."
    )
    parser.add_argument("--character-references", action="store_true")
    parser.add_argument("--existing-stems", nargs=2)
    parser.add_argument("--input", required=True, help="Path to 16kHz mono WAV or media input.")
    parser.add_argument("--source-media", default="", help="Original stereo/full-rate source media path for Demucs.")
    parser.add_argument("--ffmpeg", default="", help="Optional FFmpeg binary path.")
    parser.add_argument("--stem-python", default="", help="Optional Python binary with Demucs installed.")
    parser.add_argument("--out-dir", required=True, help="Directory for stem WAV outputs.")
    parser.add_argument("--output-json", required=True, help="Destination JSON file path.")
    parser.add_argument("--lang", default="km", choices=SUPPORTED_LANGS, help="Language code.")
    parser.add_argument(
        "--model",
        default=os.environ.get("KHMER_ASR_MODEL", "large-v3"),
        help="Whisper model size (tiny, base, small, medium, large-v3-turbo, large-v3).",
    )
    parser.add_argument(
        "--demucs-model",
        default=os.environ.get("DEMUCS_MODEL", "htdemucs"),
        help="Demucs model name (default: htdemucs).",
    )
    parser.add_argument(
        "--separate-stems",
        action="store_true",
        help="Run Demucs vocal/accompaniment separation before transcribing and output stem tracks.",
    )
    parser.add_argument(
        "--high-recall",
        action="store_true",
        help="Enable Zero-Skip / High-Recall mode (sensitive VAD, overlapping chunk stitching, rescue decode, QC report).",
    )
    parser.add_argument(
        "--vocal-isolation",
        default="off",
        choices=VOCAL_ISOLATION_MODES,
        help="Pre-STT vocal isolation policy: off, auto (when BGM/SFX detected), or always.",
    )
    parser.add_argument("--vad-threshold", type=float, default=None, help="Silero VAD speech threshold (0..1).")
    parser.add_argument("--min-silence-ms", type=int, default=None, help="Minimum silence duration in ms.")
    parser.add_argument("--min-speech-ms", type=int, default=None, help="Minimum speech duration in ms.")
    parser.add_argument("--speech-pad-ms", type=int, default=None, help="Speech region padding in ms.")
    parser.add_argument("--chunk-length-s", type=float, default=20.0, help="Max chunk length in seconds (<= 28).")
    parser.add_argument("--chunk-overlap-s", type=float, default=None, help="Chunk overlap in seconds.")
    parser.add_argument(
        "--low-confidence-threshold",
        type=float,
        default=0.45,
        help="Confidence threshold below which segments are flagged in QC output (never dropped).",
    )
    parser.add_argument(
        "--device",
        default=os.environ.get("ASR_DEVICE", "auto"),
        help="Device: auto, cpu, or cuda.",
    )
    parser.add_argument(
        "--speakers",
        action="store_true",
        help="Label speakers with pyannote.audio (needs HF_TOKEN).",
    )
    parser.add_argument("--video", default="", help="Source video: subtitles shown in it are used when it has them.")
    return parser.parse_args()


def probability(avg_logprob: Any) -> float | None:
    """Whisper's mean log probability as a 0..1 confidence."""
    if avg_logprob is None:
        return None
    return round(max(0.0, min(1.0, math.exp(float(avg_logprob)))), 3)


def _load_pcm_wav_samples(wav_path: Path) -> tuple[Any | None, float]:
    """Loads mono 16kHz float32 samples for BGM detection / QC without requiring PyAV when input is already WAV."""
    try:
        from faster_whisper.audio import decode_audio  # type: ignore

        arr = decode_audio(str(wav_path))
        return arr, len(arr) / float(SAMPLE_RATE)
    except Exception:
        pass
    try:
        import numpy as np  # type: ignore

        with wave.open(str(wav_path), "rb") as wf:
            rate = wf.getframerate() or SAMPLE_RATE
            channels = max(1, wf.getnchannels())
            width = wf.getsampwidth()
            frames = wf.readframes(wf.getnframes())
            if width == 2:
                samples = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
                if channels > 1:
                    samples = samples.reshape(-1, channels).mean(axis=1)
                return samples, len(samples) / float(rate)
    except Exception:
        pass
    return None, 0.0


def speaker_turns(audio_path: Path, device: str) -> tuple[list[tuple[float, float, str]], str | None]:
    """Who speaks when, and why not if it could not be worked out."""
    token = os.environ.get("HF_TOKEN")
    if not token:
        return [], "Speaker labels need an HF_TOKEN with access to pyannote/speaker-diarization-3.1."
    try:
        from pyannote.audio import Pipeline  # type: ignore
    except ImportError:
        return [], "Speaker labels need pyannote.audio (pip install pyannote.audio)."
    try:
        pipeline = Pipeline.from_pretrained("pyannote/speaker-diarization-3.1", use_auth_token=token)
        if device == "cuda":
            import torch  # type: ignore

            pipeline.to(torch.device("cuda"))
        found = pipeline(str(audio_path))
        return [(t.start, t.end, str(name)) for t, _, name in found.itertracks(yield_label=True)], None
    except Exception as error:  # the captions are still worth having
        return [], f"Speaker labels failed: {type(error).__name__}"


def label_speakers(segments: list[dict[str, Any]], turns: list[tuple[float, float, str]]) -> None:
    """Gives each segment the speaker who talks most during it, numbered SPEAKER_01, SPEAKER_02, ... as they first appear."""
    numbers: dict[str, str] = {}
    for segment in segments:
        shared: dict[str, float] = {}
        for start, end, name in turns:
            overlap = min(end, segment["endSec"]) - max(start, segment["startSec"])
            if overlap > 0:
                shared[name] = shared.get(name, 0.0) + overlap
        if shared:
            if len(shared) > 1:
                segment["mixedSpeakers"] = True
            who = max(shared, key=lambda name: shared[name])
            segment["speakerId"] = numbers.setdefault(who, f"SPEAKER_{len(numbers) + 1:02d}")


def separate_stems_demucs(
    input_wav: Path,
    out_dir: Path,
    model_name: str,
    device: str,
    *,
    source_media: Path | None = None,
    ffmpeg_bin: str | None = None,
    stem_python: str | None = None,
    separate_stems: bool = True,
    vocal_isolation: str = "always",
    bgm_detected: bool = False,
) -> dict[str, Any]:
    """Run Demucs two-stem separation (44.1kHz stereo) + 16kHz mono vocal resample, or dialogue bandpass fallback."""
    return isolate_dialogue_audio(
        input_wav,
        out_dir,
        source_media=source_media,
        separate_stems=separate_stems,
        vocal_isolation=vocal_isolation,
        bgm_detected=bgm_detected,
        demucs_model=model_name,
        device=device,
        ffmpeg_bin=ffmpeg_bin,
        stem_python=stem_python,
    )


def transcribe_with_faster_whisper(
    audio_path: Path,
    lang: str,
    model_name: str,
    device: str,
    *,
    high_recall: bool = False,
    vad_parameters: dict[str, Any] | None = None,
    chunk_length_s: float = 20.0,
    chunk_overlap_s: float | None = None,
    low_confidence_threshold: float = 0.45,
    bgm_info: dict[str, Any] | None = None,
    isolated_voice: bool = False,
) -> tuple[list[dict[str, Any]] | None, str | None, dict[str, Any]]:
    try:
        import faster_whisper  # type: ignore # noqa: F401
    except ImportError:
        return None, None, {}

    print("STAGE transcribe", file=sys.stderr, flush=True)

    language = None if lang == "auto" else lang
    transcribe_kwargs: dict[str, Any] = {
        "language": language,
        "word_timestamps": True,
        "vad_filter": True,
        "vad_parameters": vad_parameters,
        "high_recall": high_recall,
        "chunk_length_s": chunk_length_s,
        "chunk_overlap_s": chunk_overlap_s,
        "bgm_info": bgm_info,
        "isolated_voice": isolated_voice,
        "beam_size": 5,
        "condition_on_previous_text": False,
    }
    if language == "km":
        # Light prompt nudges Khmer script output without hallucinating extra text
        transcribe_kwargs["initial_prompt"] = "សួស្តី នេះជាភាសាខ្មែរ។"

    # "auto" uses the graphics card when it can, as the Translator panel does
    segments_iter, info, _ran_on = transcribe_adaptive(
        model_name, str(audio_path), device=device, **transcribe_kwargs
    )
    detected_lang = getattr(info, "language", None) or (None if lang == "auto" else lang)

    output: list[dict[str, Any]] = []
    print("PROGRESS 0", file=sys.stderr, flush=True)
    for idx, seg in enumerate(segments_iter):
        if getattr(info, "duration", 0):
            print(f"PROGRESS {min(99, int(seg.end * 100 / info.duration))}", file=sys.stderr, flush=True)
        text = (seg.text or "").strip()
        if not text:
            continue

        words: list[dict[str, Any]] = []
        if seg.words:
            for w in seg.words:
                token = (w.word or "").strip()
                if not token:
                    continue
                ws = float(w.start if w.start is not None else seg.start)
                we = max(ws + 0.02, float(w.end if w.end is not None else seg.end))
                words.append(
                    {
                        "text": token,
                        "startSec": round(ws, 3),
                        "endSec": round(we, 3),
                    }
                )

        if not words:
            words = _fallback_words(text, float(seg.start), float(seg.end))

        conf = probability(getattr(seg, "avg_logprob", None))
        nsp = getattr(seg, "no_speech_prob", None)
        comp = getattr(seg, "compression_ratio", None)
        output.append(
            {
                "id": f"seg_{idx}_{uuid.uuid4().hex[:6]}",
                "startSec": round(float(seg.start), 3),
                "endSec": round(float(seg.end), 3),
                "text": text,
                "words": words,
                "confidence": conf,
                **({"noSpeechProb": round(float(nsp), 3)} if nsp is not None else {}),
                **({"compressionRatio": round(float(comp), 3)} if comp is not None else {}),
                **({"lowConfidence": True} if (conf is not None and conf < low_confidence_threshold) else {}),
            }
        )
    diagnostics = getattr(info, "kdmv_diagnostics", None) or {}
    return output, detected_lang, diagnostics


def transcribe_with_whisper(
    audio_path: Path,
    lang: str,
    model_name: str,
    device: str,
    *,
    high_recall: bool = False,
    low_confidence_threshold: float = 0.45,
) -> tuple[list[dict[str, Any]] | None, str | None]:
    try:
        import whisper  # type: ignore
    except ImportError:
        return None, None

    actual_device = "cuda" if device == "cuda" else "cpu"
    print("STAGE transcribe", file=sys.stderr, flush=True)
    model = whisper.load_model(model_name, device=actual_device)
    options: dict[str, Any] = {
        "word_timestamps": True,
        "task": "transcribe",
        "condition_on_previous_text": False,
        "compression_ratio_threshold": 3.6 if high_recall else 3.0,
        "no_speech_threshold": 0.85 if high_recall else 0.70,
        "logprob_threshold": None if high_recall else -1.2,
    }
    if lang != "auto":
        options["language"] = lang

    result = model.transcribe(str(audio_path), **options)
    detected_lang = result.get("language") or (None if lang == "auto" else lang)
    output: list[dict[str, Any]] = []
    for idx, seg in enumerate(result.get("segments", [])):
        text = str(seg.get("text", "")).strip()
        if not text:
            continue
        start = float(seg.get("start", 0.0))
        end = float(seg.get("end", start + 0.5))

        words: list[dict[str, Any]] = []
        for w in seg.get("words") or []:
            token = str(w.get("word", "")).strip()
            if not token:
                continue
            ws = float(w.get("start", start))
            we = max(ws + 0.02, float(w.get("end", end)))
            words.append(
                {
                    "text": token,
                    "startSec": round(ws, 3),
                    "endSec": round(we, 3),
                }
            )
        if not words:
            words = _fallback_words(text, start, end)

        conf = probability(seg.get("avg_logprob"))
        nsp = seg.get("no_speech_prob")
        comp = seg.get("compression_ratio")
        output.append(
            {
                "id": f"seg_{idx}_{uuid.uuid4().hex[:6]}",
                "startSec": round(start, 3),
                "endSec": round(end, 3),
                "text": text,
                "words": words,
                "confidence": conf,
                **({"noSpeechProb": round(float(nsp), 3)} if nsp is not None else {}),
                **({"compressionRatio": round(float(comp), 3)} if comp is not None else {}),
                **({"lowConfidence": True} if (conf is not None and conf < low_confidence_threshold) else {}),
            }
        )
    return output, detected_lang


def _fallback_words(text: str, start: float, end: float) -> list[dict[str, Any]]:
    tokens = khmer_tokens(text)
    if not tokens:
        return []
    duration = max(0.1, end - start)
    total_chars = max(1, sum(len(t) for t in tokens))
    cursor = start
    out: list[dict[str, Any]] = []
    for tok in tokens:
        share = duration * len(tok) / total_chars
        out.append(
            {
                "text": tok,
                "startSec": round(cursor, 3),
                "endSec": round(cursor + share, 3),
            }
        )
        cursor += share
    return out


def main() -> int:
    args = parse_args()
    input_wav = Path(args.input).resolve()
    source_media = Path(args.source_media).resolve() if args.source_media else None
    out_dir = Path(args.out_dir).resolve()
    output_json = Path(args.output_json).resolve()

    if not input_wav.exists():
        print(f"[worker] Input media not found: {input_wav}", file=sys.stderr)
        return 2

    out_dir.mkdir(parents=True, exist_ok=True)
    output_json.parent.mkdir(parents=True, exist_ok=True)

    high_recall = bool(args.high_recall)
    vocal_isolation = args.vocal_isolation
    if high_recall and vocal_isolation == "off" and "--vocal-isolation" not in sys.argv:
        vocal_isolation = "auto"

    raw_samples, raw_duration = _load_pcm_wav_samples(input_wav)
    bgm_info = (
        detect_bgm_or_sfx(raw_samples, sample_rate=SAMPLE_RATE)
        if raw_samples is not None
        else {"bgm_detected": False, "bgm_ratio": 0.0, "snr_db": 40.0, "background_rms_db": -96.0}
    )

    warnings: list[str] = []
    stt_audio_path: Path = input_wav
    vocals_stem_path: Path | None = None
    accompaniment_path: Path | None = None
    isolation_applied = False
    isolation_method = "none"

    if args.character_references and args.existing_stems:
        vocals_stem_path, accompaniment_path = map(Path, args.existing_stems)
        isolation_applied, isolation_method = True, "demucs"
    elif args.separate_stems or vocal_isolation in ("auto", "always"):
        iso = separate_stems_demucs(
            input_wav=input_wav,
            out_dir=out_dir,
            model_name=args.demucs_model,
            device=args.device,
            source_media=source_media if (source_media and source_media.exists()) else input_wav,
            ffmpeg_bin=args.ffmpeg or None,
            stem_python=args.stem_python or None,
            separate_stems=bool(args.separate_stems),
            vocal_isolation=vocal_isolation,
            bgm_detected=bool(bgm_info.get("bgm_detected")),
        )
        stt_audio_path = Path(iso["sttWavPath"])
        vocals_stem_path = Path(iso["vocalsPath"]) if iso.get("vocalsPath") else None
        accompaniment_path = Path(iso["accompanimentPath"]) if iso.get("accompanimentPath") else None
        isolation_applied = bool(iso.get("applied"))
        isolation_method = str(iso.get("method") or "none")
        warnings.extend(iso.get("warnings") or [])

    if args.character_references:
        if isolation_method != "demucs" or not vocals_stem_path or not accompaniment_path:
            print("Character references require Demucs and its model weights. " + " ".join(warnings), file=sys.stderr)
            return 4
        bed_path = out_dir / "bed_16k.wav"
        for source, dest in [(vocals_stem_path, out_dir / "vocals_16k.wav"), (accompaniment_path, bed_path)]:
            if dest == stt_audio_path:
                continue
            subprocess.run([args.ffmpeg or "ffmpeg", "-v", "error", "-y", "-i", str(source), "-ac", "1",
                            "-ar", str(SAMPLE_RATE), "-c:a", "pcm_s16le", str(dest)], check=True)
        stt_audio_path = out_dir / "vocals_16k.wav"

    vad_parameters: dict[str, Any] = {}
    if args.vad_threshold is not None:
        vad_parameters["threshold"] = args.vad_threshold
    if args.min_silence_ms is not None:
        vad_parameters["min_silence_duration_ms"] = args.min_silence_ms
    if args.min_speech_ms is not None:
        vad_parameters["min_speech_duration_ms"] = args.min_speech_ms
    if args.speech_pad_ms is not None:
        vad_parameters["speech_pad_ms"] = args.speech_pad_ms

    # Screen OCR only reads CJK burned-in subtitles; never skip audio STT for non-CJK languages or High-Recall mode
    allow_screen_ocr = bool(args.video) and not high_recall and args.lang in ("auto", "zh", "ja", "ko")
    shown = screen_segments(args.video, args.ffmpeg or None) if allow_screen_ocr else []

    diagnostics: dict[str, Any] = {}
    if shown:
        segments = [
            {
                "id": f"seg_{index}_{uuid.uuid4().hex[:6]}",
                "startSec": start,
                "endSec": end,
                "text": text,
                "words": [{"text": text, "startSec": start, "endSec": end}],
                "confidence": None,
            }
            for index, (start, end, text) in enumerate(shown)
        ]
        detected_lang = "zh" if args.lang == "auto" else args.lang
    else:
        segments, detected_lang, diagnostics = transcribe_with_faster_whisper(
            audio_path=stt_audio_path,
            lang=args.lang,
            model_name=args.model,
            device=args.device,
            high_recall=high_recall,
            vad_parameters=vad_parameters or None,
            chunk_length_s=args.chunk_length_s,
            chunk_overlap_s=args.chunk_overlap_s,
            low_confidence_threshold=args.low_confidence_threshold,
            bgm_info=bgm_info,
            isolated_voice=isolation_method == "demucs",
        )
    if segments is None:
        segments, detected_lang = transcribe_with_whisper(
            audio_path=stt_audio_path,
            lang=args.lang,
            model_name=args.model,
            device=args.device,
            high_recall=high_recall,
            low_confidence_threshold=args.low_confidence_threshold,
        )
    if segments is None:
        print(
            "[worker] Neither faster-whisper nor whisper is installed.",
            file=sys.stderr,
        )
        return 3

    qc_audio = diagnostics.get("audio") if diagnostics.get("audio") is not None else raw_samples
    qc_duration = float(diagnostics.get("duration") or raw_duration or 0.0)
    qc_report = build_qc_report(
        mode="high-recall" if high_recall else "standard",
        audio=qc_audio,
        audio_duration_s=qc_duration,
        vad_regions=diagnostics.get("vad_regions") or [],
        segments=segments,
        bgm_info=bgm_info,
        vocal_isolation_applied=isolation_applied,
        vocal_isolation_method=isolation_method,
        chunks_processed=len(diagnostics.get("chunks") or []),
        overlap_events=diagnostics.get("overlap_events") or [],
        rescue_decoded_chunks=int(diagnostics.get("rescue_count") or 0),
        low_confidence_threshold=args.low_confidence_threshold,
    )

    if args.character_references:
        segments.sort(key=lambda s: s["startSec"])
    if args.speakers or args.character_references:
        turns, problem = speaker_turns(stt_audio_path, args.device)
        label_speakers(segments, turns)
        if args.character_references and not turns:
            warnings.append("Using local voice clustering. Check speakers and simultaneous speech manually.")
        if problem:
            warnings.append(problem)

    # Always run segment-level speaker clustering & gender/pitch estimation immediately after transcription
    characters: list[dict[str, Any]] = []
    if segments and stt_audio_path.is_file():
        analyzed = analyze_speakers_and_gender(str(stt_audio_path), segments, references=args.character_references)
        characters = analyzed["characters"]
        for seg, sp in zip(segments, analyzed["segments"]):
            if args.character_references:
                seg["speakerId"] = sp.get("speakerId")
                seg["voiceQuality"] = sp["voiceQuality"]
            elif sp.get("speakerId") and not seg.get("speakerId"):
                seg["speakerId"] = sp["speakerId"]
            if sp.get("speaker"):
                seg["speaker"] = sp["speaker"]
            seg["gender"] = sp["gender"]
            seg["genderConfidence"] = sp["genderConfidence"]
            seg["pitchHz"] = sp["pitchHz"]

    payload: dict[str, Any] = {
        "detectedLanguage": detected_lang,
        "segments": segments,
        "characters": characters,
        "fromScreen": bool(shown),
        "qcReport": qc_report,
    }
    if args.character_references:
        from character_references import evaluate
        evaluate(segments, stt_audio_path, bed_path)
        payload["referenceSource"] = str(source_media or input_wav)
    if stt_audio_path != input_wav and stt_audio_path.is_file():
        payload["sttAudioPath"] = str(stt_audio_path)
    if warnings:
        payload["warnings"] = warnings
    if vocals_stem_path is not None and accompaniment_path is not None:
        payload["vocalsPath"] = str(vocals_stem_path)
        payload["accompanimentPath"] = str(accompaniment_path)

    output_json.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
