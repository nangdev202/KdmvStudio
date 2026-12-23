#!/usr/bin/env python3
"""CLI worker for transcribeKhmerKeepMix: optional vocal/BGM separation + Khmer/Multilingual ASR."""

from __future__ import annotations

import argparse
import json
import math
import os
import shutil
import subprocess
import sys
import uuid
from pathlib import Path
from typing import Any


SUPPORTED_LANGS = ["km", "en", "th", "vi", "zh", "ja", "ko", "fr", "auto"]


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Optionally separate vocals from BGM/SFX and transcribe Khmer or multilingual audio to JSON."
    )
    parser.add_argument("--input", required=True, help="Path to 16kHz mono WAV or media input.")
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
        help="Run Demucs vocal/accompaniment separation before transcribing.",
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
    return parser.parse_args()


def probability(avg_logprob: Any) -> float | None:
    """Whisper's mean log probability as a 0..1 confidence."""
    if avg_logprob is None:
        return None
    return round(max(0.0, min(1.0, math.exp(float(avg_logprob)))), 3)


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
    """Gives each segment the speaker who talks most during it, numbered 1, 2, ... as they first appear."""
    numbers: dict[str, str] = {}
    for segment in segments:
        shared: dict[str, float] = {}
        for start, end, name in turns:
            overlap = min(end, segment["endSec"]) - max(start, segment["startSec"])
            if overlap > 0:
                shared[name] = shared.get(name, 0.0) + overlap
        if shared:
            who = max(shared, key=lambda name: shared[name])
            segment["speakerId"] = numbers.setdefault(who, str(len(numbers) + 1))


def find_stem_file(stem_dir: Path, stem_name: str) -> Path | None:
    for ext in (".wav", ".flac", ".mp3"):
        candidate = stem_dir / f"{stem_name}{ext}"
        if candidate.exists():
            return candidate
    return None


def separate_stems_demucs(
    input_wav: Path, out_dir: Path, model_name: str, device: str
) -> tuple[Path, Path | None]:
    """Run Demucs two-stem separation (vocals vs no_vocals/accompaniment)."""
    demucs_bin = shutil.which("demucs")
    demucs_out = out_dir / "demucs_stems"
    demucs_out.mkdir(parents=True, exist_ok=True)

    if demucs_bin:
        print("STAGE separate", file=sys.stderr, flush=True)
        cmd = [
            demucs_bin,
            "-n",
            model_name,
            "--two-stems",
            "vocals",
            "-o",
            str(demucs_out),
        ]
        if device in ("cpu", "cuda"):
            cmd.extend(["-d", device])
        cmd.append(str(input_wav))

        proc = subprocess.run(cmd, capture_output=True, text=True)
        if proc.returncode == 0:
            track_dir = demucs_out / model_name / input_wav.stem
            vocals = find_stem_file(track_dir, "vocals")
            accompaniment = find_stem_file(track_dir, "no_vocals")
            if vocals and accompaniment:
                return vocals, accompaniment
        else:
            print(
                f"[worker] Demucs exited with {proc.returncode}, falling back: {proc.stderr[-400:]}",
                file=sys.stderr,
            )

    return input_wav, None


def transcribe_with_faster_whisper(
    audio_path: Path, lang: str, model_name: str, device: str
) -> tuple[list[dict[str, Any]] | None, str | None]:
    try:
        from faster_whisper import WhisperModel  # type: ignore
    except ImportError:
        return None, None

    compute_type = "float16" if device == "cuda" else "int8"
    actual_device = "cuda" if device == "cuda" else "cpu"
    print("STAGE transcribe", file=sys.stderr, flush=True)
    model = WhisperModel(model_name, device=actual_device, compute_type=compute_type)

    language = None if lang == "auto" else lang
    transcribe_kwargs: dict[str, Any] = {
        "language": language,
        "word_timestamps": True,
        "vad_filter": True,
        "beam_size": 5,
    }
    if language == "km":
        # Light prompt nudges Khmer script output without hallucinating extra text
        transcribe_kwargs["initial_prompt"] = "សួស្តី នេះជាភាសាខ្មែរ។"

    segments_iter, info = model.transcribe(str(audio_path), **transcribe_kwargs)
    detected_lang = getattr(info, "language", None) or (None if lang == "auto" else lang)

    output: list[dict[str, Any]] = []
    print("PROGRESS 0", file=sys.stderr, flush=True)
    for idx, seg in enumerate(segments_iter):
        if info.duration:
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
                words.append(
                    {
                        "text": token,
                        "startSec": round(float(w.start or seg.start), 3),
                        "endSec": round(float(w.end or seg.end), 3),
                    }
                )

        if not words:
            words = _fallback_words(text, float(seg.start), float(seg.end))

        output.append(
            {
                "id": f"seg_{idx}_{uuid.uuid4().hex[:6]}",
                "startSec": round(float(seg.start), 3),
                "endSec": round(float(seg.end), 3),
                "text": text,
                "words": words,
                "confidence": probability(getattr(seg, "avg_logprob", None)),
            }
        )
    return output, detected_lang


def transcribe_with_whisper(
    audio_path: Path, lang: str, model_name: str, device: str
) -> tuple[list[dict[str, Any]] | None, str | None]:
    try:
        import whisper  # type: ignore
    except ImportError:
        return None, None

    actual_device = "cuda" if device == "cuda" else "cpu"
    print("STAGE transcribe", file=sys.stderr, flush=True)
    model = whisper.load_model(model_name, device=actual_device)
    options: dict[str, Any] = {"word_timestamps": True, "task": "transcribe"}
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
            words.append(
                {
                    "text": token,
                    "startSec": round(float(w.get("start", start)), 3),
                    "endSec": round(float(w.get("end", end)), 3),
                }
            )
        if not words:
            words = _fallback_words(text, start, end)

        output.append(
            {
                "id": f"seg_{idx}_{uuid.uuid4().hex[:6]}",
                "startSec": round(start, 3),
                "endSec": round(end, 3),
                "text": text,
                "words": words,
                "confidence": probability(seg.get("avg_logprob")),
            }
        )
    return output, detected_lang


def _fallback_words(text: str, start: float, end: float) -> list[dict[str, Any]]:
    tokens = [t for t in text.split() if t]
    if not tokens:
        return []
    duration = max(0.1, end - start)
    step = duration / len(tokens)
    return [
        {
            "text": tok,
            "startSec": round(start + i * step, 3),
            "endSec": round(start + (i + 1) * step, 3),
        }
        for i, tok in enumerate(tokens)
    ]


def main() -> int:
    args = parse_args()
    input_wav = Path(args.input).resolve()
    out_dir = Path(args.out_dir).resolve()
    output_json = Path(args.output_json).resolve()

    if not input_wav.exists():
        print(f"[worker] Input media not found: {input_wav}", file=sys.stderr)
        return 2

    out_dir.mkdir(parents=True, exist_ok=True)
    output_json.parent.mkdir(parents=True, exist_ok=True)

    vocals_path: Path = input_wav
    accompaniment_path: Path | None = None
    if args.separate_stems:
        vocals_path, accompaniment_path = separate_stems_demucs(
            input_wav=input_wav,
            out_dir=out_dir,
            model_name=args.demucs_model,
            device=args.device,
        )

    segments, detected_lang = transcribe_with_faster_whisper(
        audio_path=vocals_path,
        lang=args.lang,
        model_name=args.model,
        device=args.device,
    )
    if segments is None:
        segments, detected_lang = transcribe_with_whisper(
            audio_path=vocals_path,
            lang=args.lang,
            model_name=args.model,
            device=args.device,
        )
    if segments is None:
        print(
            "[worker] Neither faster-whisper nor whisper is installed.",
            file=sys.stderr,
        )
        return 3

    payload: dict[str, Any] = {
        "detectedLanguage": detected_lang,
        "segments": segments,
    }
    if args.speakers:
        turns, problem = speaker_turns(vocals_path, args.device)
        label_speakers(segments, turns)
        if problem:
            payload["warnings"] = [problem]
    if accompaniment_path is not None:
        payload["vocalsPath"] = str(vocals_path)
        payload["accompanimentPath"] = str(accompaniment_path)

    output_json.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
