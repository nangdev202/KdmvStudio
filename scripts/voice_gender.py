"""Tells a man's voice from a woman's by its pitch, line by line."""
from __future__ import annotations

import wave
from typing import Any

import numpy as np

# Speaking pitch is mostly 85-155 Hz for men and 165-255 Hz for women.
SPLIT_HZ = 170.0
MIN_HZ, MAX_HZ = 70.0, 400.0


def median_pitch(samples: np.ndarray, rate: int) -> float | None:
    """Middle pitch of the voiced 40 ms frames, or None when there is too little voice to judge."""
    size, hop = int(rate * 0.04), int(rate * 0.02)
    low, high = int(rate / MAX_HZ), int(rate / MIN_HZ)
    if len(samples) < size:
        return None
    frames = np.lib.stride_tricks.sliding_window_view(samples, size)[::hop]
    frames = frames - frames.mean(axis=1, keepdims=True)
    loud = np.sqrt((frames**2).mean(axis=1))
    frames = frames[loud > max(0.005, 0.25 * float(loud.max()))]
    if not len(frames):
        return None
    spectrum = np.fft.rfft(frames, 2 * size)
    corr = np.fft.irfft(np.abs(spectrum) ** 2)[:, : high + 1]
    # longer lags overlap less, so scale them back up before comparing
    corr = corr * (size / (size - np.arange(high + 1)))
    norm = corr[:, low:] / corr[:, :1]
    pitches = []
    for row in norm:
        # only real peaks: the slope falling away from lag 0 also scores high, and reads as a high voice
        tops = np.flatnonzero((row[1:-1] > row[:-2]) & (row[1:-1] >= row[2:])) + 1
        if not len(tops) or row[tops].max() < 0.5:
            continue
        # the shortest lag that is nearly as strong: a longer one is the same note an octave down
        first = int(tops[row[tops] >= 0.85 * row[tops].max()][0])
        pitches.append(rate / (low + first))
    return float(np.median(pitches)) if len(pitches) >= 5 else None


def classify_segments(wav_path: str, segments: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """[{index, speaker, pitchHz}] for every line; a line too short to judge follows the one before."""
    results = []
    previous = "male"
    with wave.open(wav_path, "rb") as audio:
        rate, total = audio.getframerate(), audio.getnframes()
        for seg in segments:
            start = min(total, max(0, int(float(seg["startSec"]) * rate)))
            count = max(0, int(float(seg["endSec"]) * rate) - start)
            audio.setpos(start)
            samples = np.frombuffer(audio.readframes(count), dtype=np.int16).astype(np.float64) / 32768.0
            pitch = median_pitch(samples, rate)
            if pitch is not None:
                previous = "female" if pitch >= SPLIT_HZ else "male"
            results.append({"index": int(seg["index"]), "speaker": previous, "pitchHz": round(pitch) if pitch else None})
    return results
