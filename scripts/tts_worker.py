#!/usr/bin/env python3
"""Neural Text-to-Speech worker (Edge TTS primary with gTTS fallback).

Supports both single-utterance synthesis and high-speed concurrent batch
synthesis for generating synchronized audio tracks from timeline subtitles.
Also captures word-level boundary timestamps from Edge TTS when available.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import time
from pathlib import Path
from typing import Any


def format_rate(speed: float) -> str:
    clamped = max(0.5, min(2.0, float(speed)))
    return f"{round((clamped - 1.0) * 100):+d}%"


def format_pitch(semitones: float) -> str:
    clamped = max(-12.0, min(12.0, float(semitones)))
    # Edge TTS expects Hz; ~180 Hz approximates a typical speaking fundamental.
    hz = round(180 * (2 ** (clamped / 12.0) - 1.0))
    return f"{hz:+d}Hz"


def infer_lang(voice: str, explicit_lang: str | None = None) -> str:
    if explicit_lang:
        return explicit_lang.split("-")[0].lower()
    if voice and "-" in voice:
        return voice.split("-")[0].lower()
    return "km"


def probe_duration_sec(audio_path: Path) -> float | None:
    """Read exact audio duration using PyAV if available."""
    try:
        import av  # type: ignore

        with av.open(str(audio_path)) as container:
            if container.duration is not None and container.duration > 0:
                return round(float(container.duration) / float(av.time_base), 3)
            for stream in container.streams.audio:
                if stream.duration is not None and stream.time_base is not None:
                    return round(float(stream.duration * stream.time_base), 3)
    except Exception:
        pass
    return None


async def synthesize_edge(
    text: str,
    voice: str,
    speed: float,
    pitch: float,
    out_path: Path,
) -> tuple[bool, list[dict[str, Any]], str]:
    try:
        import edge_tts  # type: ignore
    except ImportError:
        return False, [], "edge-tts is not installed."

    rate = format_rate(speed)
    pitch_str = format_pitch(pitch)
    last_error = ""

    for attempt in range(3):
        try:
            communicate = edge_tts.Communicate(
                text=text,
                voice=voice,
                rate=rate,
                pitch=pitch_str,
                boundary="WordBoundary",
            )
            words: list[dict[str, Any]] = []
            audio_chunks = bytearray()
            async for chunk in communicate.stream():
                ctype = chunk.get("type")
                if ctype == "audio":
                    audio_chunks.extend(chunk["data"])
                elif ctype in ("WordBoundary", "SentenceBoundary"):
                    # Edge TTS offsets & durations are in 100-nanosecond ticks (1e7 ticks = 1 sec)
                    offset = float(chunk.get("offset", 0)) / 10_000_000.0
                    dur = float(chunk.get("duration", 0)) / 10_000_000.0
                    token = str(chunk.get("text", "")).strip()
                    if token:
                        words.append(
                            {
                                "word": token,
                                "start": round(offset, 3),
                                "end": round(offset + max(0.05, dur), 3),
                            }
                        )

            if not audio_chunks:
                raise RuntimeError("No audio data received from voice service.")

            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_bytes(bytes(audio_chunks))
            return True, words, ""
        except Exception as exc:
            last_error = str(exc).split(" See https")[0]
            await asyncio.sleep(attempt + 0.8)

    return False, [], last_error


def synthesize_gtts(text: str, lang: str, out_path: Path) -> tuple[bool, str]:
    try:
        from gtts import gTTS  # type: ignore
    except ImportError:
        return False, "gTTS is not installed."
    try:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        gTTS(text=text, lang=lang, slow=False).save(str(out_path))
        if out_path.exists() and out_path.stat().st_size > 0:
            return True, ""
        return False, "gTTS produced an empty file."
    except Exception as exc:
        return False, str(exc)


async def synthesize_one(
    text: str,
    voice: str,
    lang: str | None,
    speed: float,
    pitch: float,
    out_path: Path,
) -> dict[str, Any]:
    clean = text.strip()
    if not clean:
        return {"ok": False, "error": "Empty text.", "words": []}

    ok, words, err = await synthesize_edge(clean, voice, speed, pitch, out_path)
    if not ok:
        fallback_ok, fallback_err = synthesize_gtts(clean, infer_lang(voice, lang), out_path)
        if not fallback_ok:
            code = 3 if "not installed" in err and "not installed" in fallback_err else 4
            return {
                "ok": False,
                "code": code,
                "error": f"Could not generate speech. {err or fallback_err}",
                "words": [],
            }

    duration = probe_duration_sec(out_path)
    if duration is None and words:
        duration = round(max(w["end"] for w in words), 3)

    return {
        "ok": True,
        "out": str(out_path),
        "durationSec": duration,
        "words": words,
    }


async def run_batch(manifest_path: Path, result_path: Path) -> int:
    payload = json.loads(manifest_path.read_text(encoding="utf-8"))
    items: list[dict[str, Any]] = payload.get("items", [])
    total = len(items)
    if total == 0:
        result_path.write_text(json.dumps({"results": []}, ensure_ascii=False), encoding="utf-8")
        return 0

    sem = asyncio.Semaphore(3)
    completed = 0
    results: list[dict[str, Any] | None] = [None] * total

    async def worker(idx: int, item: dict[str, Any]) -> None:
        nonlocal completed
        async with sem:
            res = await synthesize_one(
                text=str(item.get("text", "")),
                voice=str(item.get("voice", "km-KH-PisethNeural")),
                lang=item.get("lang"),
                speed=float(item.get("speed", 1.0)),
                pitch=float(item.get("pitch", 0.0)),
                out_path=Path(str(item["out"])).resolve(),
            )
            res["id"] = item.get("id", str(idx))
            results[idx] = res
            completed += 1
            print(f"PROGRESS {completed} {total} {res['id']}", file=sys.stderr, flush=True)

    await asyncio.gather(*(worker(i, item) for i, item in enumerate(items)))
    final_results = [r for r in results if r is not None]
    result_path.parent.mkdir(parents=True, exist_ok=True)
    result_path.write_text(
        json.dumps({"results": final_results}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    if any(r.get("ok") for r in final_results):
        return 0
    # Propagate missing package exit code 3 if all failed for that reason
    if all(r.get("code") == 3 for r in final_results):
        return 3
    return 4


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--text", default="")
    parser.add_argument("--voice", default="km-KH-PisethNeural")
    parser.add_argument("--lang", default="")
    parser.add_argument("--speed", type=float, default=1.0)
    parser.add_argument("--pitch", type=float, default=0.0, help="semitones")
    parser.add_argument("--out", default="")
    parser.add_argument("--timings-out", default="")
    parser.add_argument("--batch", default="", help="Path to batch manifest JSON.")
    parser.add_argument("--result-out", default="", help="Path to write batch result JSON.")
    args = parser.parse_args()

    if args.batch:
        manifest = Path(args.batch).resolve()
        result_out = Path(args.result_out or (str(manifest) + ".result.json")).resolve()
        return asyncio.run(run_batch(manifest, result_out))

    if not args.text.strip() or not args.out:
        print("Both --text and --out are required in single mode.", file=sys.stderr)
        return 2

    res = asyncio.run(
        synthesize_one(
            text=args.text,
            voice=args.voice,
            lang=args.lang or None,
            speed=args.speed,
            pitch=args.pitch,
            out_path=Path(args.out).resolve(),
        )
    )
    if not res.get("ok"):
        print(res.get("error", "Voice generation failed."), file=sys.stderr)
        return int(res.get("code", 4))

    if args.timings_out:
        Path(args.timings_out).resolve().write_text(
            json.dumps(
                {"durationSec": res.get("durationSec"), "words": res.get("words", [])},
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
