#!/usr/bin/env python3
"""Unified AI Khmer Video Translator & Dubbing worker for KdmvStudio.

Reads a JSON payload file (`--payload <path>`) and streams JSON-lines events to stdout:
  {"type": "progress", "percent": 0..100, "message": "..."}
  {"type": "log", "level": "INFO"|"SUCCESS"|"WARN"|"ERROR", "message": "..."}
  {"type": "segment", "segment": {...}}
  {"type": "batch", "updates": [{"index": 1, "khmerText": "..."}]}
  {"type": "segment_dubbed", "index": 1, "status": "OK"|"overflow"|"error", ...}
  {"type": "result", "data": {...}}
  {"type": "error", "error": "..."}
"""

from __future__ import annotations

import argparse
import asyncio
from concurrent.futures import ThreadPoolExecutor, as_completed
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unicodedata
import urllib.error
import urllib.request
import wave
from pathlib import Path
from typing import Any, Callable, Iterable, Optional, Sequence

KHMER_FONT_FAMILY = "Kantumruy Pro"
MAX_FIT_SPEED = 1.50
GEMINI_REST_URL = (
    "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
)
_EMIT_LOCK = threading.Lock()


def emit(event: dict[str, Any]) -> None:
    """Write a single JSON line event to stdout and flush immediately (thread-safe)."""
    line = json.dumps(event, ensure_ascii=False) + "\n"
    with _EMIT_LOCK:
        sys.stdout.write(line)
        sys.stdout.flush()


def emit_log(level: str, message: str) -> None:
    emit({"type": "log", "level": level.upper(), "message": str(message)})


def emit_progress(percent: int, message: str) -> None:
    emit({"type": "progress", "percent": max(0, min(100, int(percent))), "message": str(message)})


# ---------------------------------------------------------------------------
# FFmpeg / ffprobe helpers
# ---------------------------------------------------------------------------

def find_ffmpeg(preferred: Optional[str] = None) -> Optional[str]:
    if preferred and Path(preferred).exists():
        return preferred
    env_path = os.environ.get("FFMPEG_PATH")
    if env_path and Path(env_path).exists():
        return env_path
    for candidate in (
        "/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg",
        "/usr/local/opt/ffmpeg-full/bin/ffmpeg",
        "/opt/homebrew/bin/ffmpeg",
        "/usr/local/bin/ffmpeg",
        "/opt/local/bin/ffmpeg",
        "/usr/bin/ffmpeg",
    ):
        if Path(candidate).exists():
            return candidate
    return shutil.which(preferred or "ffmpeg") or shutil.which("ffmpeg")


def find_ffprobe(ffmpeg_path: Optional[str] = None) -> Optional[str]:
    env_path = os.environ.get("FFPROBE_PATH")
    if env_path and Path(env_path).exists():
        return env_path
    ffmpeg = find_ffmpeg(ffmpeg_path)
    if ffmpeg:
        sibling = Path(ffmpeg).with_name("ffprobe.exe" if os.name == "nt" else "ffprobe")
        if sibling.exists():
            return str(sibling)
    for candidate in ("/opt/homebrew/bin/ffprobe", "/usr/local/bin/ffprobe", "/opt/local/bin/ffprobe", "/usr/bin/ffprobe"):
        if Path(candidate).exists():
            return candidate
    return shutil.which("ffprobe")


def _parse_fps(raw_rate: str) -> float:
    if not raw_rate or raw_rate == "0/0":
        return 0.0
    if "/" in raw_rate:
        num, den = raw_rate.split("/", 1)
        try:
            den_f = float(den)
            return round(float(num) / den_f, 2) if den_f else 0.0
        except ValueError:
            return 0.0
    try:
        return round(float(raw_rate), 2)
    except ValueError:
        return 0.0


def probe_video_metadata(file_path: str, ffmpeg_bin: Optional[str] = None) -> dict[str, Any]:
    path = Path(file_path).resolve()
    if not path.exists() or not path.is_file():
        raise FileNotFoundError(f"Video file not found: {file_path}")

    meta: dict[str, Any] = {
        "filePath": str(path),
        "fileName": path.name,
        "durationSec": 0.0,
        "width": 0,
        "height": 0,
        "fps": 0.0,
        "videoCodec": "unknown",
        "audioCodec": None,
        "hasAudio": False,
        "fileSizeMb": round(path.stat().st_size / (1024 * 1024), 2),
    }

    ffprobe = find_ffprobe(ffmpeg_bin)
    if not ffprobe:
        return meta

    creationflags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    proc = subprocess.run(
        [
            ffprobe,
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            str(path),
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        creationflags=creationflags,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"ffprobe failed (code {proc.returncode}): {(proc.stderr or '').strip()}")

    data = json.loads(proc.stdout or "{}")
    fmt = data.get("format", {})
    if fmt.get("duration"):
        try:
            meta["durationSec"] = round(float(fmt["duration"]), 3)
        except ValueError:
            pass

    for stream in data.get("streams", []):
        codec_type = stream.get("codec_type")
        if codec_type == "video" and meta["width"] == 0:
            meta["width"] = int(stream.get("width") or 0)
            meta["height"] = int(stream.get("height") or 0)
            meta["videoCodec"] = str(stream.get("codec_name") or "unknown")
            meta["fps"] = _parse_fps(
                str(stream.get("avg_frame_rate") or stream.get("r_frame_rate") or "")
            )
            if meta["durationSec"] <= 0 and stream.get("duration"):
                try:
                    meta["durationSec"] = round(float(stream["duration"]), 3)
                except ValueError:
                    pass
        elif codec_type == "audio" and not meta["hasAudio"]:
            meta["hasAudio"] = True
            meta["audioCodec"] = str(stream.get("codec_name") or "unknown")

    return meta


def probe_audio_duration(audio_path: str, ffmpeg_bin: Optional[str] = None) -> float:
    path = Path(audio_path).resolve()
    if not path.exists():
        return 0.0

    ffprobe = find_ffprobe(ffmpeg_bin)
    if ffprobe:
        creationflags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
        proc = subprocess.run(
            [
                ffprobe,
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                str(path),
            ],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            creationflags=creationflags,
            check=False,
        )
        if proc.returncode == 0 and proc.stdout.strip():
            try:
                return round(float(proc.stdout.strip()), 3)
            except ValueError:
                pass

    try:
        import av  # type: ignore

        with av.open(str(path)) as container:
            if container.duration and container.duration > 0:
                return round(float(container.duration) / float(av.time_base), 3)
    except Exception:
        pass
    return 0.0


def extract_audio_to_wav(
    video_path: str, output_wav_path: str, ffmpeg_bin: Optional[str] = None
) -> Path:
    ffmpeg = find_ffmpeg(ffmpeg_bin)
    if not ffmpeg:
        raise RuntimeError(
            "FFmpeg is not installed or not found on PATH. Install FFmpeg and restart KdmvStudio."
        )

    src = Path(video_path).resolve()
    if not src.exists():
        raise FileNotFoundError(f"Video file not found: {video_path}")

    if find_ffprobe(ffmpeg):
        meta = probe_video_metadata(str(src), ffmpeg)
        if not meta["hasAudio"]:
            raise RuntimeError(
                f"No audio track found in '{src.name}'. Please import a video that contains speech/audio."
            )

    out = Path(output_wav_path).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    creationflags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    proc = subprocess.run(
        [
            ffmpeg,
            "-y",
            "-i",
            str(src),
            "-vn",
            "-ac",
            "1",
            "-ar",
            "16000",
            "-c:a",
            "pcm_s16le",
            str(out),
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        creationflags=creationflags,
        check=False,
    )
    if proc.returncode != 0:
        stderr = (proc.stderr or "").strip()
        lower = stderr.lower()
        if (
            "does not contain any stream" in lower
            or "matches no streams" in lower
            or "no audio" in lower
        ):
            raise RuntimeError(f"No audio track found in '{src.name}'.")
        tail = stderr.splitlines()[-1] if stderr else f"exit code {proc.returncode}"
        raise RuntimeError(f"FFmpeg audio extraction failed: {tail}")

    if not out.exists() or out.stat().st_size <= 44:
        raise RuntimeError(f"Extracted audio file is empty for '{src.name}'.")
    return out


# ---------------------------------------------------------------------------
# Phase 2: Whisper Speech-to-Text
# ---------------------------------------------------------------------------

def _cuda_libraries_load() -> bool:
    """ctranslate2 needs the CUDA BLAS DLL; borrow it from a torch install when Windows has none."""
    if sys.platform != "win32":
        return True
    import ctypes

    roots = [Path(sys.prefix), Path.home() / "VoxCPM" / ".venv"]
    for lib in (root / "Lib" / "site-packages" / "torch" / "lib" for root in roots):
        if (lib / "cublas64_12.dll").is_file():
            os.environ["PATH"] = str(lib) + os.pathsep + os.environ.get("PATH", "")
            break
    try:
        ctypes.WinDLL("cublas64_12.dll", winmode=0)  # 0: search PATH, as ctranslate2 does
        return True
    except OSError:
        return False


def _select_whisper_device() -> tuple[str, str]:
    try:
        import ctranslate2  # type: ignore

        if ctranslate2.get_cuda_device_count() > 0 and _cuda_libraries_load():
            # int8 weights let the large models fit a 6 GB card with room to spare
            return "cuda", "int8_float16"
    except Exception:
        pass
    return "cpu", "int8"


def action_transcribe(payload: dict[str, Any]) -> dict[str, Any]:
    video_path = str(payload["videoPath"])
    model_size = str(payload.get("modelSize") or "small")
    source_language = str(payload.get("sourceLanguage") or "auto")
    ffmpeg_bin = payload.get("ffmpegBinary")
    work_root = Path(payload.get("workDir") or tempfile.gettempdir()) / "kdmv_translator"
    work_root.mkdir(parents=True, exist_ok=True)

    emit_progress(5, "Extracting 16kHz mono WAV audio…")
    emit_log("INFO", f"Extracting 16kHz mono WAV audio from '{Path(video_path).name}'…")

    wav_path = work_root / f"audio_{int(time.time() * 1000)}.wav"
    extracted_wav = extract_audio_to_wav(video_path, str(wav_path), ffmpeg_bin)
    wav_mb = extracted_wav.stat().st_size / (1024 * 1024)
    emit_progress(20, "Audio extracted. Loading Whisper model…")
    emit_log("SUCCESS", f"Audio extracted ({wav_mb:.2f} MB, 16kHz mono WAV).")

    try:
        from faster_whisper import WhisperModel  # type: ignore
    except ImportError as exc:
        raise RuntimeError(
            "faster-whisper is not installed. Install scripts/requirements.txt in .venv."
        ) from exc

    device, compute_type = _select_whisper_device()
    prof = payload.get("deviceProfile") or {}
    cpu_threads = int(prof.get("whisperThreads") or min(10, max(2, (os.cpu_count() or 4) - 2)))
    beam_size = 1 if model_size in ("tiny", "base") else (3 if model_size == "small" else 5)
    emit_log(
        "INFO",
        f"Loading faster-whisper '{model_size}' on {device} ({compute_type}, threads={cpu_threads}, beam={beam_size})…",
    )
    model = WhisperModel(
        model_size,
        device=device,
        compute_type=compute_type,
        cpu_threads=cpu_threads,
    )

    lang_arg: Optional[str] = None if source_language in ("", "auto") else source_language
    emit_progress(30, "Transcribing speech with Whisper…")
    emit_log(
        "INFO",
        f"Transcribing speech (language={'auto-detect' if lang_arg is None else lang_arg})…",
    )

    segments_iter, info = model.transcribe(
        str(extracted_wav),
        language=lang_arg,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 400},
        beam_size=beam_size,
        # a punctuated Mandarin opening makes Whisper write simplified Chinese with punctuation
        initial_prompt="以下是普通话对白，使用简体中文和标点符号。" if lang_arg == "zh" else None,
        condition_on_previous_text=False,
    )

    detected_lang = getattr(info, "language", None) or (lang_arg or "unknown")
    lang_prob = float(getattr(info, "language_probability", 0.0) or 0.0)
    total_duration = float(getattr(info, "duration", 0.0) or 0.0)
    emit_log(
        "INFO",
        f"Detected language: {detected_lang} ({lang_prob * 100:.1f}% confidence) · Duration: {total_duration:.2f}s",
    )

    collected: list[dict[str, Any]] = []
    for raw_seg in segments_iter:
        text = (raw_seg.text or "").strip()
        if not text:
            continue
        seg_item = {
            "index": len(collected) + 1,
            "startSec": round(float(raw_seg.start), 3),
            "endSec": round(float(raw_seg.end), 3),
            "originalText": text,
            "khmerText": "",
            "status": "Transcribed",
            "audioPath": None,
            "audioDurationSec": 0.0,
            "appliedSpeed": 1.0,
        }
        collected.append(seg_item)
        emit({"type": "segment", "segment": seg_item})

        if total_duration > 0:
            pct = 30 + int(min(1.0, seg_item["endSec"] / total_duration) * 69)
        else:
            pct = min(98, 30 + len(collected) * 2)
        emit_progress(pct, f"Transcribing… ({len(collected)} segments)")

    emit_progress(100, f"Transcription complete ({len(collected)} segments)")
    if collected:
        emit_log(
            "SUCCESS",
            f"Transcription finished: {len(collected)} segment(s) extracted (lang={detected_lang}).",
        )
    else:
        emit_log("WARN", "Transcription finished, but no speech was detected.")

    return {
        "segments": collected,
        "detectedLanguage": str(detected_lang),
        "extractedAudioPath": str(extracted_wav),
    }


# ---------------------------------------------------------------------------
# Phase 3: Gemini Batch Khmer Translation
# ---------------------------------------------------------------------------

def load_translate_prompt(prompt_path: Path) -> str:
    if not prompt_path.exists():
        raise FileNotFoundError(
            f"Translation prompt file not found: {prompt_path}. Ensure prompts/translate.txt exists."
        )
    content = prompt_path.read_text(encoding="utf-8").strip()
    if not content:
        raise ValueError(f"Translation prompt file is empty: {prompt_path}")
    return content


def _strip_json_fences(raw_text: str) -> str:
    text = raw_text.strip()
    fenced = re.match(r"^```(?:json)?\s*(.*?)\s*```$", text, flags=re.DOTALL | re.IGNORECASE)
    return fenced.group(1).strip() if fenced else text


def parse_translation_response(
    raw_text: str, expected_ids: Sequence[int]
) -> tuple[dict[int, str], list[int]]:
    cleaned = _strip_json_fences(raw_text)
    try:
        parsed = json.loads(cleaned)
    except json.JSONDecodeError:
        match = re.search(r"\[.*\]", cleaned, flags=re.DOTALL)
        if not match:
            raise ValueError("Gemini returned invalid JSON (expected a JSON array).")
        parsed = json.loads(match.group(0))

    if isinstance(parsed, dict):
        for val in parsed.values():
            if isinstance(val, list):
                parsed = val
                break

    if not isinstance(parsed, list):
        raise ValueError("Gemini response JSON must be a list of {id, khmer} objects.")

    expected_set = set(expected_ids)
    mapped: dict[int, str] = {}
    for entry in parsed:
        if not isinstance(entry, dict):
            continue
        raw_id = entry.get("id")
        if raw_id is None:
            continue
        try:
            seg_id = int(raw_id)
        except (TypeError, ValueError):
            continue
        if seg_id not in expected_set:
            continue
        khmer = str(
            entry.get("khmer") or entry.get("translation") or entry.get("text") or ""
        ).strip()
        if khmer:
            mapped[seg_id] = khmer

    missing = [seg_id for seg_id in expected_ids if seg_id not in mapped]
    return mapped, missing


def call_gemini_api(
    api_key: str,
    model: str,
    system_prompt: str,
    user_content: str,
    timeout: float = 60.0,
) -> str:
    key = api_key.strip()
    if not key:
        raise ValueError("Gemini API key is required. Enter your Gemini API key in Translate settings.")

    try:
        from google import genai  # type: ignore
        from google.genai import types  # type: ignore

        client = genai.Client(api_key=key, http_options=types.HttpOptions(timeout=int(timeout * 1000)))
        response = client.models.generate_content(
            model=model,
            contents=user_content,
            config=types.GenerateContentConfig(
                system_instruction=system_prompt,
                response_mime_type="application/json",
                temperature=0.35,
            ),
        )
        text = getattr(response, "text", None)
        if not text:
            raise RuntimeError("Gemini SDK returned an empty response.")
        return str(text)
    except ImportError:
        pass

    url = GEMINI_REST_URL.format(model=model)
    body = {
        "system_instruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"role": "user", "parts": [{"text": user_content}]}],
        "generationConfig": {"responseMimeType": "application/json", "temperature": 0.35},
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json", "x-goog-api-key": key},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = ""
        try:
            err_json = json.loads(exc.read().decode("utf-8", errors="replace"))
            detail = err_json.get("error", {}).get("message", "")
        except Exception:
            detail = str(exc)
        # A wrong model name never starts working, so it is not retried either.
        if exc.code in (400, 401, 403, 404):
            raise PermissionError(f"Gemini API auth/request error (HTTP {exc.code}): {detail}") from exc
        if exc.code == 429:
            raise RuntimeError(f"Gemini API rate limit exceeded (HTTP 429): {detail}") from exc
        raise RuntimeError(f"Gemini API HTTP {exc.code}: {detail}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Network error reaching Gemini API: {exc.reason}") from exc

    candidates = payload.get("candidates") or []
    if not candidates:
        raise RuntimeError("Gemini returned no candidates (possibly blocked by safety filters).")
    parts = candidates[0].get("content", {}).get("parts") or []
    text = "".join(str(p.get("text", "")) for p in parts).strip()
    if not text:
        raise RuntimeError("Gemini returned an empty text payload.")
    return text


def translate_batch_with_retry(
    batch: Sequence[dict[str, Any]],
    api_key: str,
    model: str,
    system_prompt: str,
    max_retries: int = 3,
    call_fn: Callable[[str, str, str, str], str] = call_gemini_api,
    context: Sequence[str] = (),
) -> dict[int, str]:
    remaining = list(batch)
    accumulated: dict[int, str] = {}
    last_error: Exception | None = None

    for attempt in range(1, max_retries + 1):
        expected_ids = [int(s["index"]) for s in remaining]
        items = [
            {
                "id": int(s["index"]),
                "duration_sec": round(max(0.2, float(s["endSec"]) - float(s["startSec"])), 2),
                "text": str(s.get("originalText") or "").strip(),
            }
            for s in remaining
        ]
        earlier = (
            "Lines spoken just before these, for context only (do not translate or return them):\n"
            + "\n".join(context) + "\n\n"
        ) if context else ""
        user_payload = earlier + (
            "Translate every item in this JSON array into natural spoken Khmer. "
            f"You MUST return all {len(expected_ids)} IDs: {expected_ids}.\n\n"
            + json.dumps(items, ensure_ascii=False, indent=2)
        )
        try:
            raw = call_fn(api_key, model, system_prompt, user_payload)
            mapped, missing = parse_translation_response(raw, expected_ids)
            accumulated.update(mapped)
            if not missing:
                return accumulated
            emit_log(
                "WARN",
                f"Batch missing {len(missing)} line(s) {missing} on attempt {attempt}/{max_retries}; retrying…",
            )
            missing_set = set(missing)
            remaining = [s for s in remaining if int(s["index"]) in missing_set]
            last_error = RuntimeError(f"Missing translated segment IDs: {missing}")
        except PermissionError:
            raise
        except Exception as exc:
            last_error = exc
            emit_log("WARN", f"Gemini batch attempt {attempt}/{max_retries} failed: {exc}")

        if attempt < max_retries:
            time.sleep(min(8.0, 1.5 * (2 ** (attempt - 1))))

    if last_error is not None and not accumulated:
        raise last_error
    return accumulated


def action_translate(payload: dict[str, Any]) -> dict[str, Any]:
    segments = list(payload.get("segments") or [])
    term_locks: list[tuple[str, str]] = []
    for lock_index, term in enumerate(sorted(payload.get("glossary") or [], key=lambda x: len(str(x.get("source") or "")), reverse=True)):
        source_term = str(term.get("source") or "").strip()
        target_term = str(term.get("translation") or "").strip()
        if not source_term or not target_term:
            continue
        token = f"ZXQLOCK{lock_index}QXZ"
        pattern = re.compile(re.escape(source_term), re.IGNORECASE)
        changed = False
        for segment in segments:
            original = str(segment.get("originalText") or "")
            replaced, count = pattern.subn(token, original)
            if count:
                segment["originalText"] = replaced
                changed = True
        if changed:
            term_locks.append((token, target_term))
    api_key = str(os.environ.get("KDMV_GEMINI_API_KEY") or "").strip()
    model = str(payload.get("model") or "gemini-3.5-flash-lite")
    timeout_sec = float(payload.get("timeoutSec") or 60)
    retries = payload.get("maxRetries")
    attempts = 1 + max(0, int(2 if retries is None else retries))
    batch_size = max(1, min(50, int(payload.get("batchSize") or 15)))
    prompt_path = Path(
        payload.get("promptPath") or (Path(__file__).resolve().parent.parent / "prompts" / "translate.txt")
    )

    if not api_key:
        raise ValueError("Gemini API key is missing. Enter your key in the Translate tab.")
    if not segments:
        raise ValueError("No segments to translate. Transcribe or import SRT first.")

    system_prompt = load_translate_prompt(prompt_path)
    style_note = str(payload.get("styleNote") or "").strip()
    if style_note:
        system_prompt = f"{system_prompt}\n\n{style_note}"
    emit_log(
        "INFO",
        f"Loaded prompt '{prompt_path.name}'. Translating {len(segments)} segment(s) with {model} (batch={batch_size})…",
    )

    batches = [segments[i : i + batch_size] for i in range(0, len(segments), batch_size)]
    translated_total = 0
    failed_total = 0
    completed_batches = 0
    prof = payload.get("deviceProfile") or {}
    max_workers = min(int(prof.get("geminiWorkers") or 2), max(1, len(batches)))

    def _run_batch(batch_num: int, batch: list[dict[str, Any]]) -> tuple[int, list[dict[str, Any]], dict[int, str], Optional[Exception]]:
        start_idx = batch[0]["index"]
        end_idx = batch[-1]["index"]
        emit_log("INFO", f"Sending batch {batch_num}/{len(batches)} (#{start_idx}–#{end_idx}) to Gemini…")
        try:
            mapped = translate_batch_with_retry(
                batch, api_key, model, system_prompt, max_retries=attempts,
                context=[str(s.get("originalText") or "").strip() for s in segments[max(0, (batch_num - 1) * batch_size - 8):(batch_num - 1) * batch_size]],
                call_fn=lambda k, m, s, u: call_gemini_api(k, m, s, u, timeout=timeout_sec),
            )
            return batch_num, batch, mapped, None
        except Exception as err:
            return batch_num, batch, {}, err

    emit_progress(5, f"Translating {len(segments)} segments across {len(batches)} batch(es) ({max_workers}× parallel)…")
    last_batch_error: Optional[Exception] = None
    # A reply can take a minute; keep saying so, or the progress bar looks frozen.
    started = time.monotonic()
    finished = threading.Event()

    def _heartbeat() -> None:
        while not finished.wait(5.0):
            emit_progress(
                max(5, min(99, int((completed_batches / len(batches)) * 100))),
                f"Waiting for Gemini… {translated_total}/{len(segments)} segments, {int(time.monotonic() - started)}s",
            )

    threading.Thread(target=_heartbeat, daemon=True).start()
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        futures = [pool.submit(_run_batch, idx, b) for idx, b in enumerate(batches, start=1)]
        for fut in as_completed(futures):
            batch_num, batch, mapped, batch_err = fut.result()
            completed_batches += 1
            if batch_err is not None:
                if isinstance(batch_err, PermissionError):
                    # Every other batch would be refused the same way.
                    finished.set()
                    for other in futures:
                        other.cancel()
                    raise batch_err
                last_batch_error = batch_err
                failed_total += len(batch)
                emit_log("ERROR", f"Batch {batch_num}/{len(batches)} failed after retries: {batch_err}")
                continue

            updates = [
                {"index": int(seg["index"]), "khmerText": restore_term_locks(mapped[int(seg["index"])], term_locks)}
                for seg in batch
                if int(seg["index"]) in mapped
            ]
            missing = [int(seg["index"]) for seg in batch if int(seg["index"]) not in mapped]
            translated_total += len(updates)
            failed_total += len(missing)

            if updates:
                emit({"type": "batch", "updates": updates})
            if missing:
                emit_log("ERROR", f"Batch {batch_num}: failed segment(s) {missing} after retries.")
            else:
                emit_log("SUCCESS", f"Batch {batch_num}/{len(batches)} translated ({len(updates)} lines).")

            emit_progress(
                min(99, int((completed_batches / len(batches)) * 100)),
                f"Translated {translated_total}/{len(segments)} segments…",
            )

    finished.set()

    if translated_total == 0 and failed_total > 0:
        raise RuntimeError(f"All translation batches failed. {last_batch_error or 'Check the activity logs for details.'}")

    emit_progress(100, f"Translation complete ({translated_total}/{len(segments)} segments)")
    emit_log(
        "SUCCESS" if failed_total == 0 else "WARN",
        f"Khmer translation finished: {translated_total} translated, {failed_total} failed.",
    )
    return {"translatedCount": translated_total, "failedCount": failed_total}


def restore_term_locks(text: str, locks: list[tuple[str, str]]) -> str:
    for token, translation in locks:
        loose = r"\s*".join(re.escape(c) for c in token)
        text = re.sub(loose, lambda _m: translation, text, flags=re.IGNORECASE)
    return text


# ---------------------------------------------------------------------------
# Phase 4: Khmer TTS Dubbing & 1.3x Time-Fit
# ---------------------------------------------------------------------------

def compute_fit_plan(
    raw_duration_sec: float, slot_duration_sec: float, max_speed: float = MAX_FIT_SPEED
) -> tuple[float, str]:
    raw = max(0.0, float(raw_duration_sec))
    slot = max(0.2, float(slot_duration_sec))
    if raw <= slot + 0.05:
        return 1.0, "OK"
    needed = raw / slot
    if needed <= max_speed:
        return round(needed, 3), "OK"
    return round(max_speed, 3), "overflow"


def _format_edge_rate(speed: float) -> str:
    clamped = max(0.5, min(2.0, float(speed)))
    return f"{round((clamped - 1.0) * 100):+d}%"


_VOXCPM_CACHE: dict[tuple[str, str], Any] = {}


def _get_voxcpm_model(model_path: str, device: str, denoise: bool = False) -> Any:
    key = (model_path, f"{device}:{denoise}")
    if key in _VOXCPM_CACHE:
        return _VOXCPM_CACHE[key]
    try:
        from voxcpm import VoxCPM  # type: ignore
    except ImportError as exc:
        raise RuntimeError(
            "VoxCPM2 is not installed in this Python environment. "
            "Install it with `pip install voxcpm soundfile` (Python 3.10–3.12 + PyTorch >= 2.5), "
            "or set your local VoxCPM2 Python path in Dub settings."
        ) from exc

    emit_log("INFO", f"Loading local VoxCPM2 model '{model_path}' (device={device})…")
    kwargs: dict[str, Any] = {"load_denoiser": denoise}
    if device and device != "auto":
        kwargs["device"] = device
    try:
        model = VoxCPM.from_pretrained(model_path, **kwargs)
    except TypeError:
        # Older/newer voxcpm builds may not accept device kwarg directly
        model = VoxCPM.from_pretrained(model_path, load_denoiser=denoise)
    _VOXCPM_CACHE[key] = model
    emit_log("SUCCESS", f"VoxCPM2 model loaded ({model_path}).")
    return model


def _save_wav_array(output_wav: Path, wav: Any, sample_rate: int) -> None:
    try:
        import soundfile as sf  # type: ignore

        sf.write(str(output_wav), wav, sample_rate)
        return
    except ImportError:
        pass

    import wave
    import numpy as np  # type: ignore

    arr = np.asarray(wav, dtype=np.float32)
    if arr.ndim > 1:
        arr = arr.mean(axis=-1)
    pcm = np.clip(arr, -1.0, 1.0)
    pcm16 = (pcm * 32767.0).astype(np.int16)
    with wave.open(str(output_wav), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(int(sample_rate))
        wf.writeframes(pcm16.tobytes())


def synthesize_khmer_tts(
    text: str,
    provider: str,
    voice: str,
    base_speed: float,
    output_audio: Path,
    voxcpm_opts: Optional[dict[str, Any]] = None,
    pitch: str = "+0Hz",
) -> Path:
    clean = text.strip()
    if not clean:
        raise ValueError("Segment has no Khmer text to synthesize.")
    output_audio.parent.mkdir(parents=True, exist_ok=True)

    if provider == "edge_tts":
        try:
            import edge_tts  # type: ignore
        except ImportError as exc:
            raise RuntimeError("edge-tts is not installed in .venv.") from exc
        rate = _format_edge_rate(base_speed)
        last_err: Exception | None = None
        for attempt in range(3):
            try:
                async def _run() -> None:
                    comm = edge_tts.Communicate(text=clean, voice=voice, rate=rate, pitch=pitch)
                    await comm.save(str(output_audio))

                asyncio.run(_run())
                if output_audio.exists() and output_audio.stat().st_size > 0:
                    return output_audio
                raise RuntimeError("Edge TTS returned an empty audio file.")
            except Exception as exc:
                last_err = exc
                if attempt < 2:
                    time.sleep(0.8 * (attempt + 1))
        raise RuntimeError(f"Edge TTS failed after 3 attempts: {last_err}")

    if provider == "gtts":
        try:
            from gtts import gTTS  # type: ignore
        except ImportError as exc:
            raise RuntimeError("gTTS is not installed in .venv.") from exc
        tts = gTTS(text=clean, lang="km", slow=base_speed < 0.85)
        tts.save(str(output_audio))
        if not output_audio.exists() or output_audio.stat().st_size == 0:
            raise RuntimeError("gTTS returned an empty audio file.")
        return output_audio

    if provider == "voxcpm2":
        opts = voxcpm_opts or {}
        model_path = str(opts.get("modelPath") or "openbmb/VoxCPM2").strip() or "openbmb/VoxCPM2"
        device = str(opts.get("device") or "auto").strip() or "auto"
        ref_wav = str(opts.get("refWav") or "").strip()
        style_prompt = str(opts.get("stylePrompt") or "").strip()
        steps = max(4, min(30, int(opts.get("steps") or 10)))

        denoise = bool(opts.get("denoise"))
        model = _get_voxcpm_model(model_path, device, denoise)
        prompt_text = f"({style_prompt}) {clean}" if style_prompt else clean

        gen_kwargs: dict[str, Any] = {
            "text": prompt_text,
            "cfg_value": float(opts.get("cfg") or 2.0),
            "inference_timesteps": steps,
            "normalize": bool(opts.get("normalize")),
            "denoise": denoise,
            "retry_badcase": opts.get("retry") is not False,
        }
        if ref_wav:
            ref_path = Path(ref_wav)
            if not ref_path.exists():
                raise FileNotFoundError(f"VoxCPM2 reference voice file not found: {ref_wav}")
            gen_kwargs["reference_wav_path"] = str(ref_path)

        wav = model.generate(**gen_kwargs)
        sr = int(getattr(getattr(model, "tts_model", None), "sample_rate", 48000) or 48000)
        wav_out = output_audio.with_suffix(".wav")
        _save_wav_array(wav_out, wav, sr)
        if not wav_out.exists() or wav_out.stat().st_size == 0:
            raise RuntimeError("VoxCPM2 generated an empty audio file.")
        return wav_out

    raise ValueError(f"Unsupported TTS provider: {provider}")


def fit_audio_clip_with_ffmpeg(
    input_audio_path: str,
    output_wav_path: str,
    speed: float = 1.0,
    ffmpeg_bin: Optional[str] = None,
) -> Path:
    ffmpeg = find_ffmpeg(ffmpeg_bin)
    if not ffmpeg:
        raise RuntimeError("FFmpeg is required to process dubbed audio.")
    src = Path(input_audio_path).resolve()
    out = Path(output_wav_path).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)

    filters: list[str] = []
    if abs(speed - 1.0) > 0.01:
        filters.append(f"atempo={max(0.5, min(2.0, float(speed))):.4f}")
    filters.append("aresample=48000")

    creationflags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    proc = subprocess.run(
        [
            ffmpeg,
            "-y",
            "-i",
            str(src),
            "-af",
            ",".join(filters),
            "-ac",
            "2",
            "-ar",
            "48000",
            "-c:a",
            "pcm_s16le",
            str(out),
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        creationflags=creationflags,
        check=False,
    )
    if proc.returncode != 0:
        tail = (proc.stderr or "").strip().splitlines()[-1:]
        raise RuntimeError(f"FFmpeg audio fit failed: {tail[0] if tail else proc.returncode}")
    return out


# Spoken once per VoxCPM2 profile; every line then clones it, so the voice does not drift between lines.
VOICE_SAMPLE_TEXT = "សួស្តី ខ្ញុំរីករាយដែលបានជួបអ្នកនៅថ្ងៃនេះ។ អាកាសធាតុល្អណាស់ យើងដើរលេងជាមួយគ្នា។"


def voice_reference(slot: str, profile: dict[str, Any], opts: dict[str, Any], voice_dir: Path) -> str:
    chosen = str(profile.get("refWav") or "").strip()
    if chosen:
        return chosen
    style = str(profile.get("stylePrompt") or "")
    sample = voice_dir / f"{slot}_{hashlib.sha1(style.encode('utf-8')).hexdigest()[:8]}.wav"
    if not sample.exists():
        emit_log("INFO", f"Making the '{slot}' voice sample…")
        synthesize_khmer_tts(VOICE_SAMPLE_TEXT, "voxcpm2", slot, 1.0, sample,
                             voxcpm_opts={**opts, "refWav": "", "stylePrompt": style})
    return str(sample)


def cached_tts(
    text: str,
    provider: str,
    voice: str,
    base_speed: float,
    cache_dir: Path,
    voxcpm_opts: Optional[dict[str, Any]] = None,
    pitch: str = "+0Hz",
) -> tuple[Path, bool]:
    """A line that was already spoken with the same words and voice is not generated again."""
    opts = dict(voxcpm_opts or {}) if provider == "voxcpm2" else {}
    ref = Path(str(opts.get("refWav") or ""))
    if ref.is_file():
        opts["refStamp"] = [ref.stat().st_size, int(ref.stat().st_mtime)]
    opts.pop("device", None)
    # VoxCPM2 speed is applied afterwards by FFmpeg, so it does not change what is generated
    spoken_speed = 1.0 if provider == "voxcpm2" else base_speed
    key = hashlib.sha1(
        json.dumps([text.strip(), provider, voice, spoken_speed, pitch, opts], sort_keys=True, ensure_ascii=False).encode("utf-8")
    ).hexdigest()
    done = cache_dir / f"{key}.{'wav' if provider == 'voxcpm2' else 'mp3'}"
    if done.is_file() and done.stat().st_size > 0:
        return done, True
    # written under another name first, so a cancelled job never leaves half a line in the cache
    part = done.with_name(f"{key}.{os.getpid()}.{threading.get_ident()}.part{done.suffix}")
    made = synthesize_khmer_tts(text, provider, voice, base_speed, part, voxcpm_opts=voxcpm_opts, pitch=pitch)
    os.replace(made, done)
    return done, False


def trim_silence(source: Path, target: Path, ffmpeg_bin: Optional[str] = None) -> Path:
    """Voices pad a line with about a second of silence, which must not count against its time."""
    ffmpeg = find_ffmpeg(ffmpeg_bin)
    if not ffmpeg:
        return source
    proc = subprocess.run(
        [ffmpeg, "-y", "-i", str(source), "-af", TRIM_SILENCE, "-c:a", "pcm_s16le", str(target)],
        capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0, check=False,
    )
    return target if proc.returncode == 0 and _wav_seconds(str(target)) > 0.05 else source


def speaking_window(seg: dict[str, Any]) -> float:
    """A line may run on into the pause after its subtitle, up to where the next line starts."""
    start = float(seg["startSec"])
    own = float(seg["endSec"]) - start
    following = seg.get("nextStartSec")
    return max(0.2, own if following is None else max(own, float(following) - start - 0.05))


def synthesize_and_fit_segment(
    seg: dict[str, Any],
    provider: str,
    voice: str,
    base_speed: float,
    work_dir: Path,
    ffmpeg_bin: Optional[str] = None,
    voxcpm_opts: Optional[dict[str, Any]] = None,
    voices: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    text = str(seg.get("khmerText") or "").strip()
    idx = int(seg["index"])
    if not text:
        raise ValueError(f"Segment #{idx} has empty Khmer text.")

    fitted_wav = work_dir / f"seg_{idx:04d}_{int(time.time() * 1000)}_fit.wav"

    pitch = "+0Hz"
    slot = str(seg.get("speaker") or "")
    profile = (voices or {}).get(slot)
    if profile and provider == "edge_tts":
        voice, pitch = str(profile["voice"]), str(profile.get("pitch") or pitch)
    elif profile and provider == "voxcpm2":
        ref = voice_reference(slot, profile, voxcpm_opts or {}, work_dir.parent / "voices")
        voxcpm_opts = {**(voxcpm_opts or {}), "refWav": ref, "stylePrompt": ""}

    raw_audio, reused = cached_tts(text, provider, voice, base_speed, work_dir.parent / "cache", voxcpm_opts, pitch)
    raw_audio = trim_silence(raw_audio, work_dir / f"seg_{idx:04d}_{int(time.time() * 1000)}_trim.wav", ffmpeg_bin)
    raw_dur = probe_audio_duration(str(raw_audio), ffmpeg_bin)
    slot_dur = speaking_window(seg)
    # For local VoxCPM2, combine user base_speed with automatic slot fit speed
    effective_raw_dur = raw_dur / max(0.5, base_speed) if provider == "voxcpm2" else raw_dur
    fit_speed, status = compute_fit_plan(effective_raw_dur, slot_dur, max_speed=MAX_FIT_SPEED)
    total_atempo = min(2.0, round(fit_speed * base_speed, 3)) if provider == "voxcpm2" else fit_speed

    if find_ffmpeg(ffmpeg_bin):
        fit_audio_clip_with_ffmpeg(str(raw_audio), str(fitted_wav), speed=total_atempo, ffmpeg_bin=ffmpeg_bin)
        # Skip redundant ffprobe spawn when speed == 1.0 (we already probed raw_audio)
        final_dur = (
            raw_dur
            if abs(total_atempo - 1.0) <= 0.01 and raw_dur > 0
            else (probe_audio_duration(str(fitted_wav), ffmpeg_bin) or (raw_dur / max(0.5, total_atempo)))
        )
        return {
            "index": idx,
            "reused": reused,
            "status": status,
            "audioPath": str(fitted_wav),
            "audioDurationSec": round(final_dur, 3),
            "appliedSpeed": total_atempo,
        }

    return {
        "index": idx,
        "reused": reused,
        "status": status,
        "audioPath": str(raw_audio),
        "audioDurationSec": round(raw_dur, 3),
        "appliedSpeed": 1.0,
    }


def _extract_voxcpm_opts(payload: dict[str, Any]) -> dict[str, Any]:
    return {
        "modelPath": payload.get("voxcpmModelPath") or "openbmb/VoxCPM2",
        "device": payload.get("voxcpmDevice") or "auto",
        "refWav": payload.get("voxcpmRefWav") or "",
        "stylePrompt": payload.get("voxcpmStylePrompt") or "",
        "steps": payload.get("voxcpmSteps") or 10,
        "cfg": payload.get("voxcpmCfg") or 2.0,
        "normalize": bool(payload.get("voxcpmNormalize")),
        "denoise": bool(payload.get("voxcpmDenoise")),
        "retry": payload.get("voxcpmRetry") is not False,
    }


def action_tts_preview(payload: dict[str, Any]) -> dict[str, Any]:
    seg = payload["segment"]
    provider = str(payload.get("provider") or "edge_tts")
    voice = str(payload.get("voice") or "km-KH-PisethNeural")
    base_speed = float(payload.get("baseSpeed") or 1.0)
    ffmpeg_bin = payload.get("ffmpegBinary")
    voxcpm_opts = _extract_voxcpm_opts(payload) if provider == "voxcpm2" else None
    work_dir = Path(payload.get("workDir") or tempfile.gettempdir()) / "kdmv_translator" / "previews"
    work_dir.mkdir(parents=True, exist_ok=True)

    emit_log("INFO", f"Generating voice preview for segment #{seg['index']} ({provider})…")
    res = synthesize_and_fit_segment(
        seg, provider, voice, base_speed, work_dir, ffmpeg_bin, voxcpm_opts=voxcpm_opts, voices=payload.get("voices")
    )
    emit_log(
        "SUCCESS" if res["status"] == "OK" else "WARN",
        f"Preview ready for #{res['index']} ({res['audioDurationSec']:.2f}s, {res['appliedSpeed']:.2f}x, {res['status']}).",
    )
    return res


def action_dub_all(payload: dict[str, Any]) -> dict[str, Any]:
    segments = list(payload.get("segments") or [])
    provider = str(payload.get("provider") or "edge_tts")
    voice = str(payload.get("voice") or "km-KH-PisethNeural")
    base_speed = float(payload.get("baseSpeed") or 1.0)
    ffmpeg_bin = payload.get("ffmpegBinary")
    voxcpm_opts = _extract_voxcpm_opts(payload) if provider == "voxcpm2" else None

    if not segments:
        raise ValueError("There are no segments to dub.")
    if not any(str(s.get("khmerText") or "").strip() for s in segments):
        raise ValueError("No Khmer translations found. Translate segments first.")

    work_dir = (
        Path(payload.get("workDir") or tempfile.gettempdir())
        / "kdmv_translator"
        / f"dub_{int(time.time() * 1000)}"
    )
    work_dir.mkdir(parents=True, exist_ok=True)

    total = len(segments)
    prof = payload.get("deviceProfile") or {}
    tts_max = int(prof.get("ttsWorkers") or (5 if provider == "edge_tts" else 3))
    # Local neural VoxCPM2 runs sequentially (1 worker) to reuse GPU/MPS model cleanly without OOM
    workers = 1 if provider == "voxcpm2" else min(tts_max if provider == "edge_tts" else min(3, tts_max), max(1, total))
    emit_log(
        "INFO",
        f"Generating TTS for {total} segment(s) ({workers}× worker, provider={provider}, voice={voice}, speed={base_speed:.2f}x)…",
    )
    if provider == "gtts" and any(s.get("speaker") for s in segments):
        emit_log("WARN", "gTTS has only one voice. Choose VoxCPM2 or Edge TTS to hear male and female voices.")
    reused_count = 0
    ok_count = 0
    overflow_count = 0
    error_count = 0
    done_count = 0

    def _dub_one(seg: dict[str, Any]) -> tuple[dict[str, Any], Optional[dict[str, Any]], Optional[Exception]]:
        try:
            res = synthesize_and_fit_segment(
                seg, provider, voice, base_speed, work_dir, ffmpeg_bin, voxcpm_opts=voxcpm_opts, voices=payload.get("voices")
            )
            return seg, res, None
        except Exception as err:
            return seg, None, err

    def _all_results() -> Iterable[tuple[dict[str, Any], Optional[dict[str, Any]], Optional[Exception]]]:
        refused: list[dict[str, Any]] = []
        with ThreadPoolExecutor(max_workers=workers) as pool:
            for fut in as_completed([pool.submit(_dub_one, seg) for seg in segments]):
                seg, res, err = fut.result()
                # The online voice refuses some requests when many arrive at once; those are asked again later.
                if err is not None and provider == "edge_tts" and str(seg.get("khmerText") or "").strip():
                    refused.append(seg)
                else:
                    yield seg, res, err
        if refused:
            emit_log("WARN", f"Trying {len(refused)} refused line(s) again, one at a time…")
        for seg in refused:
            time.sleep(1.5)
            yield _dub_one(seg)

    emit_progress(2, f"Synthesizing Khmer voice 0/{total} ({workers}× parallel)…")
    for seg, res, seg_err in _all_results():
        done_count += 1
        if seg_err is not None or res is None:
            error_count += 1
            emit_log("ERROR", f"Segment #{seg['index']} TTS error: {seg_err}")
            emit(
                {
                    "type": "segment_dubbed",
                    "index": int(seg["index"]),
                    "status": "error",
                    "audioPath": "",
                    "audioDurationSec": 0.0,
                    "appliedSpeed": 1.0,
                }
            )
        else:
            reused_count += int(bool(res.get("reused")))
            if res["status"] == "overflow":
                overflow_count += 1
                slot = speaking_window(seg)
                emit_log(
                    "WARN",
                    f"Segment #{seg['index']}: overflow ({res['audioDurationSec']:.2f}s > {slot:.2f}s at {res['appliedSpeed']:.2f}x).",
                )
            else:
                ok_count += 1
            emit({"type": "segment_dubbed", **res})

        emit_progress(
            min(99, max(2, int((done_count / total) * 100))),
            f"Synthesized Khmer voice {done_count}/{total}…",
        )

    if reused_count:
        emit_log("INFO", f"Reused {reused_count} line(s) generated before.")
    emit_progress(100, f"TTS done: {ok_count} OK, {overflow_count} overflow, {error_count} error")
    emit_log(
        "SUCCESS" if error_count == 0 and overflow_count == 0 else "WARN",
        f"Khmer TTS finished: {ok_count} OK, {overflow_count} overflow, {error_count} error.",
    )
    return {"okCount": ok_count, "overflowCount": overflow_count, "errorCount": error_count}


# ---------------------------------------------------------------------------
# Phase 4: ASS Khmer Subtitles + FFmpeg Audio Mix & MP4 Export
# ---------------------------------------------------------------------------

def format_ass_time(seconds: float) -> str:
    cs = max(0, int(round(float(seconds) * 100)))
    hours = cs // 360_000
    minutes = (cs // 6_000) % 60
    secs = (cs // 100) % 60
    centis = cs % 100
    return f"{hours}:{minutes:02d}:{secs:02d}.{centis:02d}"


def _escape_ass_text(text: str) -> str:
    normalized = unicodedata.normalize("NFC", text)
    return (
        normalized.replace("\\", "\\\\")
        .replace("{", "\\{")
        .replace("}", "\\}")
        .replace("\r\n", "\\N")
        .replace("\n", "\\N")
    )


def write_khmer_ass_file(
    output_path: Path,
    segments: Iterable[dict[str, Any]],
    width: int = 1920,
    height: int = 1080,
    font_name: str = KHMER_FONT_FAMILY,
) -> Path:
    play_w = max(320, int(width or 1920))
    play_h = max(240, int(height or 1080))
    font_size = max(26, round(play_h * 0.046))
    margin_v = max(34, round(play_h * 0.06))

    header = (
        "[Script Info]\n"
        "ScriptType: v4.00+\n"
        f"PlayResX: {play_w}\n"
        f"PlayResY: {play_h}\n"
        "ScaledBorderAndShadow: yes\n"
        "WrapStyle: 0\n\n"
        "[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, "
        "OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, "
        "ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, "
        "Alignment, MarginL, MarginR, MarginV, Encoding\n"
        f"Style: KhmerDefault,{font_name},{font_size},&H00F8FAFC,&H0000C4CC,"
        f"&H000F1117,&H90000000,-1,0,0,0,100,100,0,0,1,3,1.5,2,48,48,{margin_v},1\n\n"
        "[Events]\n"
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    )
    events: list[str] = []
    for seg in segments:
        text = str(seg.get("khmerText") or "").strip() or str(seg.get("originalText") or "").strip()
        if not text:
            continue
        start_s = format_ass_time(float(seg["startSec"]))
        end_s = format_ass_time(max(float(seg["endSec"]), float(seg["startSec"]) + 0.1))
        events.append(f"Dialogue: 0,{start_s},{end_s},KhmerDefault,,0,0,0,,{_escape_ass_text(text)}")

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text("\ufeff" + header + "\n".join(events) + ("\n" if events else ""), encoding="utf-8")
    return output_path


def escape_ffmpeg_filter_path(file_path: str) -> str:
    return str(file_path).replace("\\", "/").replace(":", "\\:").replace("'", "\\'")


def filter_file_args(ffmpeg: str, script: Path) -> list[str]:
    """Reads the filter graph from a file. FFmpeg 7 added `-/option file`, and version 8 removed the old option."""
    proc = subprocess.run(
        [ffmpeg, "-version"], capture_output=True, text=True, errors="replace",
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
    )
    old = re.match(r"ffmpeg version n?([1-6])\.", proc.stdout or "")
    return ["-filter_complex_script" if old else "-/filter_complex", str(script)]


MIX_GROUP = 80


def premix_clips(ffmpeg: str, clips: list[tuple[float, str]], work_dir: Path) -> list[tuple[float, str]]:
    """Join many dubbed clips into a few long tracks.

    Windows limits a command to 32,767 characters, so hundreds of -i arguments cannot be passed at once.
    """
    if len(clips) <= MIX_GROUP:
        return clips
    creationflags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    tracks: list[tuple[float, str]] = []
    for number, start in enumerate(range(0, len(clips), MIX_GROUP), start=1):
        group = clips[start : start + MIX_GROUP]
        offset = min(at for at, _ in group)
        cmd = [ffmpeg, "-y"]
        filters: list[str] = []
        for idx, (at, clip_path) in enumerate(group):
            cmd.extend(["-i", clip_path])
            delay_ms = max(0, int(round((at - offset) * 1000)))
            filters.append(f"[{idx}:a]aformat=sample_rates=48000:channel_layouts=stereo,adelay={delay_ms}|{delay_ms}[d{idx}]")
        labels = "".join(f"[d{idx}]" for idx in range(len(group)))
        joined = f"amix=inputs={len(group)}:duration=longest:normalize=0" if len(group) > 1 else "anull"
        filters.append(f"{labels}{joined}[aout]")
        script = work_dir / f"premix_{number}.txt"
        script.write_text(";\n".join(filters), encoding="utf-8")
        track = work_dir / f"premix_{number}_{int(time.time() * 1000)}.wav"
        cmd.extend([*filter_file_args(ffmpeg, script), "-map", "[aout]", "-c:a", "pcm_s16le", str(track)])
        emit_progress(6, f"Joining voice clips {start + len(group)}/{len(clips)}…")
        proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", creationflags=creationflags)
        script.unlink(missing_ok=True)
        if proc.returncode != 0:
            tail = (proc.stderr or "").strip().splitlines()[-3:]
            raise RuntimeError(f"FFmpeg could not join the voice clips: {' '.join(tail)}")
        tracks.append((offset, str(track)))
    return tracks


TRIM_SILENCE = (
    "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.03,areverse,"
    "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.08,areverse"
)
MAX_CATCH_UP = 1.3


def _wav_seconds(path: str) -> float:
    with wave.open(path) as clip:
        return clip.getnframes() / float(clip.getframerate())


def arrange_clips(ffmpeg: str, clips: list[tuple[float, str]], work_dir: Path) -> list[tuple[float, str]]:
    """Stop dubbed lines talking over each other.

    Voices pad each line with silence, which is cut. A line that still runs into the next one is sped up,
    and if that is not enough the next line starts a little later and catches up at the next pause.
    """
    clips = sorted(clips)
    creationflags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0

    def _run(source: str, target: Path, filters: str) -> str:
        proc = subprocess.run(
            [ffmpeg, "-y", "-i", source, "-af", filters, "-c:a", "pcm_s16le", str(target)],
            capture_output=True, creationflags=creationflags, check=False,
        )
        return str(target) if proc.returncode == 0 and _wav_seconds(str(target)) > 0.05 else source

    emit_progress(5, f"Trimming silence from {len(clips)} voice clips…")
    with ThreadPoolExecutor(max_workers=8) as pool:
        trimmed = list(pool.map(lambda pair: _run(pair[1][1], work_dir / f"trim_{pair[0]:05d}.wav", TRIM_SILENCE), enumerate(clips)))

    placed: list[tuple[float, str]] = []
    free_from = 0.0
    worst_lag = 0.0
    for number, ((start, _), path) in enumerate(zip(clips, trimmed)):
        begin = max(start, free_from)
        length = _wav_seconds(path)
        if number + 1 < len(clips):
            room = max(0.3, clips[number + 1][0] - begin)
            speed = min(MAX_CATCH_UP, length / room)
            if speed > 1.02:
                path = _run(path, work_dir / f"fast_{number:05d}.wav", f"atempo={speed:.4f}")
                length = _wav_seconds(path)
        worst_lag = max(worst_lag, begin - start)
        free_from = begin + length
        placed.append((begin, path))
    emit_log("INFO", f"Arranged {len(placed)} voice clips without overlap; the latest one starts {worst_lag:.1f}s after its subtitle.")
    return placed


def action_mix_audio(payload: dict[str, Any]) -> dict[str, Any]:
    """Render all timestamped dubbed Khmer clips into one synced WAV track for the Timeline Editor."""
    ffmpeg = find_ffmpeg(payload.get("ffmpegBinary"))
    if not ffmpeg:
        raise RuntimeError("FFmpeg is not installed or not found on PATH.")
    segments = list(payload.get("segments") or [])
    total_dur = max(
        float(payload.get("totalDurationSec") or 0.0),
        max((float(s["endSec"]) for s in segments), default=1.0),
        1.0,
    )
    dubbed_clips = [
        (float(s["startSec"]), str(s["audioPath"]))
        for s in segments
        if s.get("audioPath") and Path(str(s["audioPath"])).exists()
    ]
    if not dubbed_clips:
        raise RuntimeError("No dubbed Khmer audio clips found. Generate Khmer voice first.")

    out_dir = Path(payload.get("workDir") or tempfile.gettempdir()) / "kdmv_translator" / "mixed"
    out_dir.mkdir(parents=True, exist_ok=True)
    out_wav = out_dir / f"khmer_dub_track_{int(time.time() * 1000)}.wav"
    filter_file = out_dir / f"mix_{int(time.time() * 1000)}.txt"

    dubbed_clips = premix_clips(ffmpeg, arrange_clips(ffmpeg, dubbed_clips, out_dir), out_dir)
    cmd: list[str] = [ffmpeg, "-y"]
    filters: list[str] = []
    labels: list[str] = []
    for idx, (start_sec, clip_path) in enumerate(dubbed_clips):
        cmd.extend(["-i", clip_path])
        delay_ms = max(0, int(round(start_sec * 1000)))
        label = f"d{idx}"
        filters.append(
            f"[{idx}:a]aformat=sample_rates=48000:channel_layouts=stereo,adelay={delay_ms}|{delay_ms}[{label}]"
        )
        labels.append(f"[{label}]")

    if len(labels) == 1:
        filters.append(
            f"{labels[0]}apad,atrim=duration={total_dur:.3f},alimiter=limit=0.95[aout]"
        )
    else:
        filters.append(
            f"{''.join(labels)}amix=inputs={len(labels)}:duration=longest:normalize=0,"
            f"apad,atrim=duration={total_dur:.3f},alimiter=limit=0.95[aout]"
        )

    filter_file.write_text(";\n".join(filters), encoding="utf-8")
    cmd.extend([*filter_file_args(ffmpeg, filter_file), "-map", "[aout]", "-ac", "2", "-ar", "48000", "-c:a", "pcm_s16le", str(out_wav)])

    emit_progress(30, "Mixing synced Khmer dub track for Timeline Editor…")
    creationflags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", creationflags=creationflags)
    try:
        filter_file.unlink(missing_ok=True)
    except OSError:
        pass
    if proc.returncode != 0:
        tail = (proc.stderr or "").strip().splitlines()[-3:]
        raise RuntimeError(f"FFmpeg audio mix failed: {' '.join(tail)}")

    emit_progress(100, "Khmer dub track ready for Editor")
    return {"audioPath": str(out_wav), "durationSec": round(total_dur, 3)}


def action_export(payload: dict[str, Any]) -> dict[str, Any]:
    ffmpeg = find_ffmpeg(payload.get("ffmpegBinary"))
    if not ffmpeg:
        raise RuntimeError("FFmpeg is not installed or not found on PATH.")

    video = payload["video"]
    segments = list(payload.get("segments") or [])
    output_mp4 = str(payload["outputPath"])
    bg_vol = float(payload.get("bgAudioVolume", 0.2))
    mute_orig = bool(payload.get("muteOriginalAudio", False))
    burn_subs = bool(payload.get("burnSubtitles", False))
    fonts_dir = payload.get("fontsDir")

    dubbed_clips = [
        (float(s["startSec"]), str(s["audioPath"]))
        for s in segments
        if s.get("audioPath") and Path(str(s["audioPath"])).exists()
    ]
    if not dubbed_clips:
        raise RuntimeError("No dubbed Khmer audio clips found. Click 'Generate Khmer Voice' first.")

    work_dir = Path(tempfile.mkdtemp(prefix="kdmv_vts_export_"))
    partial_out = Path(f"{output_mp4}.part.mp4")

    try:
        emit_progress(5, "Preparing FFmpeg mix & export graph…")
        total_dur = max(
            float(video.get("durationSec") or 0.0),
            max((float(s["endSec"]) for s in segments), default=1.0),
            1.0,
        )

        ass_path: Optional[str] = None
        if burn_subs:
            ass_file = work_dir / "khmer_subtitles.ass"
            write_khmer_ass_file(
                ass_file,
                segments,
                width=int(video.get("width") or 1920),
                height=int(video.get("height") or 1080),
                font_name=KHMER_FONT_FAMILY,
            )
            ass_path = str(ass_file)
            emit_log(
                "INFO",
                f"Generated UTF-8 ASS subtitles with bundled '{KHMER_FONT_FAMILY}'"
                + (f" ({fonts_dir})." if fonts_dir else "."),
            )

        dubbed_clips = premix_clips(ffmpeg, arrange_clips(ffmpeg, dubbed_clips, work_dir), work_dir)
        args: list[str] = ["-y", "-i", str(video["filePath"])]
        for _start, clip_path in dubbed_clips:
            args.extend(["-i", clip_path])

        filters: list[str] = []
        delayed_labels: list[str] = []
        for idx, (start_sec, _clip_path) in enumerate(dubbed_clips, start=1):
            delay_ms = max(0, int(round(start_sec * 1000)))
            label = f"dub_{idx}"
            filters.append(
                f"[{idx}:a]aformat=sample_rates=48000:channel_layouts=stereo,adelay={delay_ms}|{delay_ms}[{label}]"
            )
            delayed_labels.append(f"[{label}]")

        if len(delayed_labels) == 1:
            filters.append(f"{delayed_labels[0]}apad,atrim=duration={total_dur:.3f}[dub_bus]")
        else:
            filters.append(
                f"{''.join(delayed_labels)}amix=inputs={len(delayed_labels)}:duration=longest:normalize=0,"
                f"apad,atrim=duration={total_dur:.3f}[dub_bus]"
            )

        # Music and effects with the voices removed replace the original sound, at full volume.
        background = str(payload.get("backgroundAudioPath") or "")
        if background and not Path(background).exists():
            raise RuntimeError("The music and effects track was not found. Export again to rebuild it.")
        bg_source = "[0:a]"
        if background:
            args.extend(["-i", background])
            bg_source, bg_vol, mute_orig = f"[{len(dubbed_clips) + 1}:a]", float(payload.get("musicVolume", 1.0)), False

        use_bg = bool(background or video.get("hasAudio")) and (not mute_orig) and bg_vol > 0.001
        if use_bg:
            filters.append(
                f"{bg_source}aformat=sample_rates=48000:channel_layouts=stereo,volume={max(0.0, min(1.0, bg_vol)):.3f}[bg_bus]"
            )
            filters.append("[bg_bus][dub_bus]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[aout]")
        else:
            filters.append("[dub_bus]alimiter=limit=0.95[aout]")

        video_map = "0:v:0"
        if ass_path:
            escaped_ass = escape_ffmpeg_filter_path(ass_path)
            if fonts_dir and Path(str(fonts_dir)).exists():
                escaped_fonts = escape_ffmpeg_filter_path(str(Path(str(fonts_dir)).resolve()))
                filters.append(f"[0:v:0]ass='{escaped_ass}':fontsdir='{escaped_fonts}'[vout]")
            else:
                filters.append(f"[0:v:0]ass='{escaped_ass}'[vout]")
            video_map = "[vout]"

        filter_script = work_dir / f"filter_{int(time.time())}.txt"
        filter_script.write_text(";\n".join(filters), encoding="utf-8")

        cmd = [ffmpeg] + args + [*filter_file_args(ffmpeg, filter_script), "-map", video_map, "-map", "[aout]"]
        if ass_path:
            prof = payload.get("deviceProfile") or {}
            hw_enc = str(prof.get("hwEncoder") or "libx264")
            if hw_enc == "h264_videotoolbox":
                cmd.extend(["-c:v", "h264_videotoolbox", "-q:v", "68", "-allow_sw", "1", "-pix_fmt", "yuv420p"])
            elif hw_enc == "h264_nvenc":
                cmd.extend(["-c:v", "h264_nvenc", "-preset", "p4", "-cq", "19", "-pix_fmt", "yuv420p"])
            else:
                cmd.extend(["-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-threads", "0", "-pix_fmt", "yuv420p"])
        else:
            cmd.extend(["-c:v", "copy"])
        cmd.extend(["-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", "-progress", "pipe:1", "-nostats", str(partial_out)])

        bg_desc = "muted" if not use_bg else f"{int(round(bg_vol * 100))}% volume"
        emit_log(
            "INFO",
            f"Exporting MP4 ({len(dubbed_clips)} clips, original={bg_desc}, burn_subs={'ON' if burn_subs else 'OFF'})…",
        )
        emit_progress(10, "Rendering dubbed MP4 via FFmpeg…")

        creationflags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
        # Messages go to a file: a pipe that is only read at the end fills up and freezes FFmpeg.
        error_log = work_dir / "ffmpeg_messages.log"
        error_stream = error_log.open("w", encoding="utf-8", errors="replace")
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=error_stream,
            text=True,
            encoding="utf-8",
            errors="replace",
            creationflags=creationflags,
        )
        assert proc.stdout is not None
        for raw_line in proc.stdout:
            line = raw_line.strip()
            if line.startswith("out_time_us="):
                try:
                    out_sec = int(line.split("=", 1)[1]) / 1_000_000.0
                    pct = 10 + int(min(1.0, max(0.0, out_sec / total_dur)) * 89)
                    emit_progress(min(99, pct), f"Exporting MP4… {min(99, pct)}%")
                except ValueError:
                    pass

        ret = proc.wait()
        error_stream.close()
        stderr_text = error_log.read_text(encoding="utf-8", errors="replace")
        if ret != 0:
            tail = (stderr_text or "").strip().splitlines()[-4:]
            raise RuntimeError(f"FFmpeg export failed (code {ret}): {' '.join(tail)}")

        final_path = Path(output_mp4).resolve()
        final_path.parent.mkdir(parents=True, exist_ok=True)
        if final_path.exists():
            final_path.unlink()
        partial_out.rename(final_path)

        emit_progress(100, f"Export complete: {final_path.name}")
        emit_log("SUCCESS", f"Dubbed video exported to '{final_path}'.")
        return {"outputPath": str(final_path)}
    finally:
        try:
            if partial_out.exists():
                partial_out.unlink()
        except OSError:
            pass
        shutil.rmtree(work_dir, ignore_errors=True)


def action_detect_voices(payload: dict[str, Any]) -> dict[str, Any]:
    from voice_gender import classify_segments

    segments = list(payload.get("segments") or [])
    if not segments:
        raise ValueError("Transcribe or import the lines first.")
    work_root = Path(payload.get("workDir") or tempfile.gettempdir()) / "kdmv_translator"
    work_root.mkdir(parents=True, exist_ok=True)
    emit_progress(60, "Listening for male and female voices…")
    wav = work_root / f"voices_{int(time.time() * 1000)}.wav"
    extract_audio_to_wav(str(payload["audioPath"]), str(wav), payload.get("ffmpegBinary"))
    try:
        speakers = classify_segments(str(wav), segments)
    finally:
        wav.unlink(missing_ok=True)
    emit_progress(100, f"Voices matched for {len(speakers)} line(s)")
    return {"speakers": speakers}


def main() -> int:
    parser = argparse.ArgumentParser(description="KdmvStudio AI Translator Studio worker")
    parser.add_argument("--action", required=True, choices=["probe", "transcribe", "translate", "tts_preview", "dub_all", "mix_audio", "export", "detect_voices"])
    parser.add_argument("--payload", required=True, help="Path to JSON payload file")
    args = parser.parse_args()

    try:
        payload = json.loads(Path(args.payload).read_text(encoding="utf-8"))
        if args.action == "probe":
            data = probe_video_metadata(payload["filePath"], payload.get("ffmpegBinary"))
        elif args.action == "transcribe":
            data = action_transcribe(payload)
        elif args.action == "translate":
            data = action_translate(payload)
        elif args.action == "detect_voices":
            data = action_detect_voices(payload)
        elif args.action == "tts_preview":
            data = action_tts_preview(payload)
        elif args.action == "dub_all":
            data = action_dub_all(payload)
        elif args.action == "mix_audio":
            data = action_mix_audio(payload)
        elif args.action == "export":
            data = action_export(payload)
        else:
            raise ValueError(f"Unknown action: {args.action}")

        emit({"type": "result", "data": data})
        return 0
    except Exception as exc:
        emit_log("ERROR", str(exc))
        emit({"type": "error", "error": str(exc)})
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
