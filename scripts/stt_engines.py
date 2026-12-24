"""Fallback speech-to-text engines, the second pass over missed or doubtful windows, and per-segment records.

Order: faster-whisper (decoding one window on its own) -> whisper.cpp when configured -> online APIs when the
user allowed them. Existing lines are never removed or re-timed.
"""

from __future__ import annotations

import base64
import io
import json
import math
import os
import subprocess
import sys
import tempfile
import urllib.request
import uuid
import wave
from pathlib import Path
from typing import Any, Callable, Sequence

from speech_timing import (SAMPLE_RATE, energy_speech_regions, join_regions, khmer_tokens, speech_regions,
                           window_rms_db)

# Speech regions carry up to 0.36 s of padding on each side, so anything shorter is not a missed word
MIN_GAP_S = 0.6
PAD_S = 0.2
SILENT_DB = -50.0
MAX_CLOUD_REQUESTS = 120
# What Whisper tends to "hear" in music and noise: subtitle credits and video sign-offs
INVENTED = ("字幕", "志愿者", "订阅", "点赞", "转发", "打赏", "感谢观看", "谢谢观看", "谢谢大家", "subtitles by", "thanks for watching", "amara.org")

LANGUAGE_NAMES = {
    "km": "Khmer", "en": "English", "th": "Thai", "vi": "Vietnamese",
    "zh": "Mandarin Chinese", "ja": "Japanese", "ko": "Korean", "fr": "French",
}


class Engine:
    """`run(samples, language)` returns (text, confidence or None[, (first, last) spoken second in the clip])."""

    def __init__(self, name: str, run: Callable[[Any, str | None], tuple[str, float | None]], cloud: bool = False):
        self.name, self.run, self.cloud = name, run, cloud
        self.failures = 0
        self.requests = 0

    def usable(self) -> bool:
        # two failures in a row mean the engine is broken (bad key, no network), not the window
        return self.failures < 2 and not (self.cloud and self.requests >= MAX_CLOUD_REQUESTS)


def _wav_bytes(samples: Any) -> bytes:
    import numpy as np  # type: ignore

    pcm = (np.clip(np.asarray(samples, dtype=np.float32), -1.0, 1.0) * 32767).astype(np.int16)
    out = io.BytesIO()
    with wave.open(out, "wb") as file:
        file.setnchannels(1)
        file.setsampwidth(2)
        file.setframerate(SAMPLE_RATE)
        file.writeframes(pcm.tobytes())
    return out.getvalue()


def faster_whisper_engine(model_name: str, device: str = "auto") -> Engine:
    held: dict[str, Any] = {}

    def run(samples: Any, language: str | None) -> tuple[str, float | None]:
        if "model" not in held:
            from faster_whisper import WhisperModel  # type: ignore

            from translator_worker import _whisper_plans

            target, compute_type, _batch = _whisper_plans(device)[0]
            held["model"] = WhisperModel(model_name, device=target, compute_type=compute_type)
        segments, _info = held["model"].transcribe(
            samples,
            language=language,
            beam_size=5,
            vad_filter=False,
            word_timestamps=True,
            temperature=(0.0, 0.2, 0.4, 0.6, 0.8),
            condition_on_previous_text=False,
            no_speech_threshold=None,
            log_prob_threshold=None,
            compression_ratio_threshold=3.6,
        )
        found = [s for s in segments if str(s.text or "").strip()]
        if not found:
            return "", None
        logprob = sum(float(s.avg_logprob) for s in found) / len(found)
        times = [w for s in found for w in (s.words or [])]
        return (
            " ".join(s.text.strip() for s in found),
            round(max(0.0, min(1.0, math.exp(logprob))), 3),
            (float(times[0].start), float(times[-1].end)) if times else None,
        )

    return Engine(f"faster-whisper:{model_name}", run)


def whisper_cpp_engine(env: dict[str, str]) -> Engine | None:
    """Used only when KDMV_WHISPER_CPP_BIN (whisper-cli) and KDMV_WHISPER_CPP_MODEL (ggml file) both exist."""
    binary, model = env.get("KDMV_WHISPER_CPP_BIN", ""), env.get("KDMV_WHISPER_CPP_MODEL", "")
    if not (binary and model and Path(binary).is_file() and Path(model).is_file()):
        return None

    def run(samples: Any, language: str | None) -> tuple[str, float | None]:
        with tempfile.TemporaryDirectory() as folder:
            clip = Path(folder) / "clip.wav"
            clip.write_bytes(_wav_bytes(samples))
            prefix = Path(folder) / "out"
            command = [binary, "-m", model, "-f", str(clip), "-l", language or "auto", "-oj", "-of", str(prefix), "-np"]
            if binary.lower().endswith(".py"):
                command.insert(0, sys.executable)
            subprocess.run(
                command, check=True, capture_output=True, timeout=600,
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
            )
            data = json.loads(prefix.with_suffix(".json").read_text(encoding="utf-8"))
        return " ".join(str(line.get("text", "")).strip() for line in data.get("transcription", [])).strip(), None

    return Engine(f"whisper.cpp:{Path(model).stem}", run)


def _post(url: str, body: bytes, headers: dict[str, str]) -> dict[str, Any]:
    request = urllib.request.Request(url, data=body, headers=headers, method="POST")
    with urllib.request.urlopen(request, timeout=60) as response:
        return json.loads(response.read().decode("utf-8"))


def gemini_engine(key: str, model: str) -> Engine:
    def run(samples: Any, language: str | None) -> tuple[str, float | None]:
        spoken = LANGUAGE_NAMES.get(language or "", "the language spoken")
        prompt = (
            f"Transcribe the speech in this audio clip word for word, in {spoken}, in its own script. "
            "Do not translate or explain. If nobody speaks, answer with nothing."
        )
        body = {
            "contents": [{"parts": [
                {"text": prompt},
                {"inline_data": {"mime_type": "audio/wav", "data": base64.b64encode(_wav_bytes(samples)).decode()}},
            ]}],
            "generationConfig": {"temperature": 0},
        }
        answer = _post(
            f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
            json.dumps(body).encode(),
            {"Content-Type": "application/json", "x-goog-api-key": key},
        )
        parts = (answer.get("candidates") or [{}])[0].get("content", {}).get("parts", [])
        return " ".join(str(p.get("text", "")).strip() for p in parts).strip(), None

    return Engine(f"gemini:{model}", run, cloud=True)


def openai_engine(key: str, model: str) -> Engine:
    def run(samples: Any, language: str | None) -> tuple[str, float | None]:
        boundary = uuid.uuid4().hex
        fields = {"model": model, **({"language": language} if language else {})}
        body = b"".join(
            f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode()
            for name, value in fields.items()
        )
        body += (
            f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="clip.wav"\r\n'
            "Content-Type: audio/wav\r\n\r\n"
        ).encode() + _wav_bytes(samples) + f"\r\n--{boundary}--\r\n".encode()
        answer = _post(
            "https://api.openai.com/v1/audio/transcriptions",
            body,
            {"Content-Type": f"multipart/form-data; boundary={boundary}", "Authorization": f"Bearer {key}"},
        )
        return str(answer.get("text", "")).strip(), None

    return Engine(f"openai:{model}", run, cloud=True)


def fallback_engines(model_name: str | None, device: str = "auto", env: dict[str, str] | None = None) -> list[Engine]:
    """`model_name` None leaves faster-whisper out (it is what failed). Online engines come only from KDMV_STT_CLOUD,
    which the app sets when the user allowed online fallback and saved a key."""
    env = dict(os.environ) if env is None else env
    engines: list[Engine] = []
    if model_name:
        engines.append(faster_whisper_engine(model_name, device))
    cpp = whisper_cpp_engine(env)
    if cpp:
        engines.append(cpp)
    try:
        configured = json.loads(env.get("KDMV_STT_CLOUD") or "[]")
    except ValueError:
        configured = []
    makers = {"gemini": gemini_engine, "openai": openai_engine}
    for entry in configured:
        make = makers.get(entry.get("provider"))
        if make and entry.get("key") and entry.get("model"):
            engines.append(make(entry["key"], entry["model"]))
    return engines


def uncovered_speech(
    regions: Sequence[tuple[float, float]], segments: Sequence[dict[str, Any]], shortest: float = MIN_GAP_S
) -> list[tuple[float, float]]:
    """The parts of the speech regions that no line covers."""
    spans = sorted((float(s["startSec"]), float(s["endSec"])) for s in segments)
    gaps: list[tuple[float, float]] = []
    for start, end in regions:
        cursor = start
        for low, high in spans:
            if high <= cursor or low >= end:
                continue
            if low - cursor >= shortest:
                gaps.append((round(cursor, 3), round(low, 3)))
            cursor = max(cursor, high)
        if end - cursor >= shortest:
            gaps.append((round(cursor, 3), round(end, 3)))
    return gaps


def _decode_window(
    engines: Sequence[Engine], audio: Any, start: float, end: float, language: str | None, problems: list[str]
):
    """Yields (engine, text, confidence, spoken span or None) from each engine that hears something in the window."""
    offset = max(0.0, start - PAD_S)
    clip = audio[int(offset * SAMPLE_RATE): int((end + PAD_S) * SAMPLE_RATE)]
    for engine in engines:
        if not engine.usable():
            continue
        engine.requests += 1
        try:
            text, confidence, *rest = engine.run(clip, language)
            engine.failures = 0
        except Exception as error:  # the next engine still gets its turn
            engine.failures += 1
            # type and status only: a message could repeat the request and its key
            problems.append(f"{engine.name} failed: {type(error).__name__} {getattr(error, 'code', '')}".strip())
            continue
        if text.strip():
            span = None
            if rest and rest[0]:
                low, high = max(start, offset + rest[0][0]), min(end, offset + rest[0][1])
                span = (round(low, 3), round(high, 3)) if high - low >= 0.2 else None
            yield engine, text.strip(), confidence, span


def is_credit(text: str) -> bool:
    return any(phrase in text.lower() for phrase in INVENTED)


def invented(text: str, seconds: float, confidence: float | None = None) -> str | None:
    """Why a reading of an uncovered window should not become a caption."""
    if is_credit(text):
        return "looks like a subtitle credit"
    if confidence is not None and confidence < 0.3:
        return "too unsure"
    letters = sum(c.isalnum() for c in text)
    if not letters or (seconds > 3 and letters / seconds < 0.7):
        return "too few words for so long a stretch"
    return None


def _words(text: str, start: float, end: float) -> list[dict[str, Any]]:
    tokens = khmer_tokens(text)
    total = max(1, sum(len(t) for t in tokens))
    words, cursor = [], start
    for token in tokens:
        share = (end - start) * len(token) / total
        words.append({"text": token, "startSec": round(cursor, 3), "endSec": round(cursor + share, 3)})
        cursor += share
    return words


def second_pass(
    audio: Any,
    segments: list[dict[str, Any]],
    regions: Sequence[tuple[float, float]],
    engines: Sequence[Engine],
    *,
    language: str | None,
    primary: str,
    threshold: float = 0.45,
    text_key: str = "text",
    fallback_reason: str | None = None,
    make_segment: Callable[[float, float, str], dict[str, Any]] | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[str]]:
    """Retries doubtful lines and uncovered speech. Returns (segments in time order, records, warnings)."""
    problems: list[str] = []
    notes: dict[int, dict[str, Any]] = {}

    # 1) Doubtful lines: a surer reading replaces the words; the timing stays
    for segment in segments:
        confidence = segment.get("confidence")
        if confidence is None or confidence >= threshold:
            continue
        start, end = float(segment["startSec"]), float(segment["endSec"])
        for engine, text, found, _span in _decode_window(engines, audio, start, end, language, problems):
            # an online engine gives no score; it is only reached when the local ones could not do better
            if not engine.cloud and (found is None or found <= confidence):
                continue
            previous = segment.get(text_key)
            notes[id(segment)] = {
                "engine": engine.name,
                "fallbackReason": f"low confidence ({confidence:.2f})",
                **({"previousText": previous} if previous != text else {}),
            }
            segment[text_key] = text
            segment["words"] = _words(text, start, end)
            segment["confidence"] = found
            segment["lowConfidence"] = found is None or found < threshold
            break

    # 2) Speech without a line
    unheard: list[tuple[float, float]] = []
    added: list[dict[str, Any]] = []
    windows = join_regions(uncovered_speech(regions, segments), gap=0.3, longest=15.0)
    for window in windows:
        start, end = window["start"], window["end"]
        if window_rms_db(audio, start, end) < SILENT_DB:
            continue
        rejected = "no engine heard words here"
        for engine, text, found, span in _decode_window(engines, audio, start, end, language, problems):
            why = invented(text, (span[1] - span[0]) if span else end - start, found)
            if why is None:
                break
            rejected = f"{engine.name} {why}: {text[:60]}"
        else:
            unheard.append((start, end, rejected))
            continue
        start, end = span or (start, end)
        segment = (make_segment or (lambda s, e, t: {"id": f"gap_{uuid.uuid4().hex[:8]}"}))(start, end, text)
        segment.update({"startSec": round(start, 3), "endSec": round(end, 3), "words": _words(text, start, end),
                        "confidence": found, "lowConfidence": found is None or found < threshold})
        segment[text_key] = text
        notes[id(segment)] = {"engine": engine.name, "gap": True,
                              "fallbackReason": fallback_reason or "speech the first pass left without a line"}
        added.append(segment)

    merged = sorted([*segments, *added], key=lambda s: (float(s["startSec"]), float(s["endSec"])))

    # 3) One record per line, and one per stretch of speech nothing could read
    records: list[dict[str, Any]] = []
    left = [*uncovered_speech(regions, merged)]
    for segment in merged:
        note = notes.get(id(segment), {})
        start, end = float(segment["startSec"]), float(segment["endSec"])
        record = {
            "startSec": start,
            "endSec": end,
            "engine": note.get("engine", primary),
            "confidence": segment.get("confidence"),
            # speech runs on past this line's edge without any text
            "clipped": any(abs(low - end) < 0.1 or abs(high - start) < 0.1 for low, high in left),
            "gap": bool(note.get("gap")),
            "fallbackReason": note.get("fallbackReason", fallback_reason),
        }
        if "previousText" in note:
            record["previousText"] = note["previousText"]
        if segment.get("id"):
            record["segmentId"] = str(segment["id"])
        segment["engine"] = record["engine"]
        if is_credit(str(segment.get(text_key) or "")):
            # kept, because no cue is ever dropped, but it needs a look
            segment["lowConfidence"] = record["suspect"] = True
        records.append(record)
    for start, end, why in unheard:
        records.append({"startSec": start, "endSec": end, "engine": None, "confidence": None,
                        "clipped": False, "gap": True, "fallbackReason": why})
    records.sort(key=lambda r: (r["startSec"], r["endSec"]))
    return merged, records, sorted(set(problems))


def voice_regions(audio: Any) -> list[tuple[float, float]]:
    """Where a voice is heard. Loudness alone is not used unless the detector is missing: music is loud too."""
    try:
        return speech_regions(audio)
    except ImportError:
        return energy_speech_regions(audio, sample_rate=SAMPLE_RATE, rms_db_threshold=-42.0)
