"""Cuts clean recordings of each character out of the isolated voices, for VoxCPM2 to clone."""
from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import tempfile
import wave
from pathlib import Path
from typing import Any, Callable

import numpy as np

from character_references import evaluate
from speech_timing import SAMPLE_RATE

# VoxCPM2 copies a voice best from a few seconds up to about fifteen
TARGET_SECONDS = 12.0
MIN_SECONDS = 2.0
MAX_PIECES = 8
#: passing clips offered as replacements
MAX_SPARE = 6
#: a clip the user chose may be long; a voice model needs no more than this
MAX_JOINED_SECONDS = 15.0
# the recordings VoxCPM2 copies keep more of the voice than the 16 kHz they are judged at
CLIP_RATE = 44100
GAP_SECONDS = 0.15
TARGET_RMS_DB = -20.0


def _decode(ffmpeg: str, source: str, target: Path, rate: int) -> None:
    run = subprocess.run(
        [ffmpeg, "-v", "error", "-y", "-i", source, "-vn", "-ac", "1", "-ar", str(rate), "-c:a", "pcm_s16le", str(target)],
        capture_output=True,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        check=False,
    )
    if run.returncode != 0 or not target.is_file():
        raise RuntimeError("The separated voices could not be read.")


def _samples(path: Path) -> np.ndarray:
    with wave.open(str(path), "rb") as wav:
        return np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2").astype(np.float32) / 32768


def _write(path: Path, samples: np.ndarray, rate: int) -> None:
    with wave.open(str(path), "wb") as wav:
        wav.setparams((1, 2, rate, 0, "NONE", ""))
        wav.writeframes(np.rint(np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())


def _normalise(samples: np.ndarray) -> np.ndarray:
    rms = float(np.sqrt(np.mean(samples ** 2))) if samples.size else 0.0
    peak = float(np.max(np.abs(samples))) if samples.size else 0.0
    if rms <= 0 or peak <= 0:
        return samples
    return samples * min(10 ** (TARGET_RMS_DB / 20) / rms, 0.89 / peak)


def is_singing(line: dict[str, Any]) -> bool:
    text = f"{line.get('originalText') or ''}{line.get('text') or ''}"
    return bool(line.get("singing")) or any(mark in text for mark in "\u266a\u266b\u266c")


def _snr_db(samples: np.ndarray, rate: int) -> float:
    """Loud frames over quiet ones: an estimate, as the noise on its own is never heard."""
    frame = max(1, rate // 50)
    frames = samples[:len(samples) // frame * frame].reshape(-1, frame)
    if not len(frames):
        return 0.0
    levels = np.sqrt(np.mean(frames ** 2, axis=1))
    return round(min(60.0, float(20 * np.log10(max(1e-6, np.percentile(levels, 95)) / max(1e-6, np.percentile(levels, 10))))), 1)


def _join(clips: list[np.ndarray]) -> np.ndarray:
    gap = np.zeros(int(GAP_SECONDS * CLIP_RATE), dtype=np.float32)
    return np.concatenate([part for clip in clips for part in (clip, gap)][:-1])


def voice_from_clips(paths: list[str], name: str, out_dir: Path, ffmpeg: str) -> dict[str, Any]:
    """Joins the clips the user kept (or brought) into one reference, and measures each."""
    if not paths:
        raise ValueError("Keep at least one reference clip.")
    out_dir.mkdir(parents=True, exist_ok=True)
    safe = re.sub(r"[^A-Za-z0-9_-]", "_", name)
    tag = hashlib.sha1("|".join(f"{p}:{os.path.getmtime(p)}" for p in paths).encode("utf-8")).hexdigest()[:10]
    clips: list[np.ndarray] = []
    measured: list[dict[str, Any]] = []
    with tempfile.TemporaryDirectory(prefix="kdmv_refs_") as work:
        for number, source in enumerate(paths, 1):
            decoded = Path(work) / f"{number}.wav"
            _decode(ffmpeg, source, decoded, CLIP_RATE)
            audio = _samples(decoded)
            measured.append({"path": source, "durationSec": round(len(audio) / CLIP_RATE, 2), "snrDb": _snr_db(audio, CLIP_RATE)})
            clips.append(_normalise(audio))
    joined = _join(clips)[:int(MAX_JOINED_SECONDS * CLIP_RATE)]
    if len(joined) < MIN_SECONDS * CLIP_RATE:
        raise ValueError(f"A voice needs at least {MIN_SECONDS:.0f} seconds of speech.")
    target = out_dir / f"{safe}_{tag}.wav"
    _write(target, joined, CLIP_RATE)
    return {"refWav": str(target), "seconds": round(len(joined) / CLIP_RATE, 1), "clips": measured, "sampleRate": CLIP_RATE}


def _voice_quality(samples: np.ndarray, rate: int) -> float:
    from voice_gender import _extract_voiced_features

    return float(_extract_voiced_features(samples, rate).get("quality", 0.0))


def build_character_voices(
    segments: list[dict[str, Any]],
    vocals: str,
    out_dir: Path,
    ffmpeg: str,
    music: str | None = None,
    quality_of: Callable[[np.ndarray, int], float] = _voice_quality,
) -> dict[str, Any]:
    """Writes reference clips per character, plus one joined recording of the best of them.

    Clipped, noisy, overlapping and music-bleed slices are left out. Characters without enough
    clean speech are listed in `skipped`, with the commonest cause in `reasons`.
    """
    out_dir.mkdir(parents=True, exist_ok=True)
    lines = [
        {**s, "startSec": float(s.get("startSec") or 0), "endSec": float(s.get("endSec") or 0),
         "speakerId": str(s.get("speakerId") or "")}
        for s in segments
    ]
    voices: list[dict[str, Any]] = []
    skipped: list[str] = []
    reasons: dict[str, str] = {}
    manifest: list[dict[str, Any]] = []

    with tempfile.TemporaryDirectory(prefix="kdmv_refs_") as work:
        folder = Path(work)
        _decode(ffmpeg, vocals, folder / "voice16.wav", SAMPLE_RATE)
        _decode(ffmpeg, vocals, folder / "voice.wav", CLIP_RATE)
        judged = _samples(folder / "voice16.wav")
        if music:
            _decode(ffmpeg, music, folder / "bed16.wav", SAMPLE_RATE)
        else:
            _write(folder / "bed16.wav", np.zeros_like(judged), SAMPLE_RATE)
        for line in lines:
            line["singing"] = is_singing(line)
            piece = judged[int(line["startSec"] * SAMPLE_RATE):int(line["endSec"] * SAMPLE_RATE)]
            line["voiceQuality"] = quality_of(piece, SAMPLE_RATE) if piece.size else 0.0
        evaluate(lines, folder / "voice16.wav", folder / "bed16.wav")
        for line in lines:
            if line["singing"]:
                line["reference"] = {"reject": "singing"}
        audio = _samples(folder / "voice.wav")

        for speaker in sorted({l["speakerId"] for l in lines if l["speakerId"]}):
            own = [l for l in lines if l["speakerId"] == speaker]
            good = sorted((l for l in own if "score" in l["reference"]), key=lambda l: -l["reference"]["score"])
            chosen: list[dict[str, Any]] = []
            total = 0.0
            for line in good:
                if len(chosen) >= MAX_PIECES or total >= TARGET_SECONDS - 0.8:
                    break
                ref = line["reference"]
                length = min((ref["endFrame"] - ref["startFrame"]) / SAMPLE_RATE, TARGET_SECONDS - total)
                chosen.append({"start": ref["startFrame"] / SAMPLE_RATE, "length": length, "score": ref["score"]})
                total += length
            if total < MIN_SECONDS:
                skipped.append(speaker)
                rejected = [l["reference"]["reject"] for l in own if "reject" in l["reference"]]
                reasons[speaker] = max(set(rejected), key=rejected.count) if rejected else "too little speech"
                continue

            safe = re.sub(r"[^A-Za-z0-9_-]", "_", speaker)
            # a different choice of lines gets a different name, so earlier voice lines are not mistaken for current
            tag = hashlib.sha1(f"{vocals}|{chosen}".encode("utf-8")).hexdigest()[:10]
            chosen.sort(key=lambda c: c["start"])
            clips: list[np.ndarray] = []
            files: list[str] = []
            details: list[dict[str, Any]] = []
            spare: list[dict[str, Any]] = []
            used = {c["start"] for c in chosen}
            others = [{"start": l["reference"]["startFrame"] / SAMPLE_RATE,
                       "length": min((l["reference"]["endFrame"] - l["reference"]["startFrame"]) / SAMPLE_RATE, TARGET_SECONDS),
                       "score": l["reference"]["score"]} for l in good]
            others = [c for c in others if c["start"] not in used][:MAX_SPARE]
            for number, piece in enumerate(chosen + others, 1):
                first = int(piece["start"] * CLIP_RATE)
                raw = audio[first:first + int(piece["length"] * CLIP_RATE)]
                clip = _normalise(raw)
                target = out_dir / f"{safe}_{tag}_{number:02d}.wav"
                _write(target, clip, CLIP_RATE)
                found = {"path": str(target), "durationSec": round(len(clip) / CLIP_RATE, 2), "snrDb": _snr_db(raw, CLIP_RATE),
                         "startSec": round(piece["start"], 2), "score": piece["score"]}
                if number <= len(chosen):
                    clips.append(clip)
                    files.append(str(target))
                    details.append(found)
                else:
                    spare.append(found)
            joined = _join(clips)
            target = out_dir / f"{safe}_{tag}.wav"
            _write(target, joined, CLIP_RATE)
            voices.append({
                "speakerId": speaker,
                "refWav": str(target),
                "seconds": round(len(joined) / CLIP_RATE, 1),
                "lines": len(chosen),
                "references": files,
                "clips": details,
                "spare": spare,
                "spans": [[round(l["startSec"], 3), round(l["endSec"], 3)] for l in own],
            })
            manifest.append({
                "speakerId": speaker,
                "segmentCount": len(own),
                "references": [Path(f).name for f in files],
                "combined": target.name,
                "segments": [{"startSec": l["startSec"], "endSec": l["endSec"], **l["reference"]} for l in own],
            })

    (out_dir / "manifest.json").write_text(json.dumps(
        {"sampleRate": CLIP_RATE, "channels": 1, "format": "PCM16", "targetRmsDb": TARGET_RMS_DB,
         "source": vocals, "characters": manifest, "skipped": reasons},
        ensure_ascii=False, indent=2), encoding="utf-8")
    return {"voices": voices, "skipped": skipped, "reasons": reasons}
