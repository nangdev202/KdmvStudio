"""Reads the subtitles burned into a video's picture: the exact words, at the exact times.

Speech recognition has to guess; a drama that shows its own subtitles does not need guessing. Frames from the lower
part of the picture are read offline with RapidOCR (pip install rapidocr-onnxruntime).
"""

from __future__ import annotations

import os
import re
import subprocess
from collections import Counter
from difflib import SequenceMatcher
from typing import Any, Callable, Iterable

FPS = 5
BAND_TOP, BAND_HEIGHT = 0.68, 0.27
WIDTH = 960
CJK = re.compile(r"[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]")


def available() -> bool:
    try:
        import rapidocr_onnxruntime  # type: ignore # noqa: F401

        return True
    except ImportError:
        return False


def group_readings(readings: Iterable[tuple[float, str]], step: float = 1 / FPS) -> list[tuple[float, float, str]]:
    """Turns what each frame showed into lines. `readings` is (time, text), with "" when nothing was shown.

    The same subtitle reads a little differently from frame to frame, so close texts are one line and the reading
    seen most often wins. Text seen in a single frame is noise.
    """
    lines: list[tuple[float, float, str]] = []
    seen: list[str] = []
    start = last = 0.0

    def close() -> None:
        if len(seen) >= 2:
            text = Counter(seen).most_common(1)[0][0]
            lines.append((round(start, 3), round(last + step, 3), text))
        seen.clear()

    for time, text in readings:
        if seen and text and SequenceMatcher(None, seen[-1], text).ratio() >= 0.6:
            seen.append(text)
            last = time
            continue
        # one unreadable frame does not end a line
        if seen and not text and time - last <= step * 1.5:
            continue
        close()
        if text:
            seen.append(text)
            start = last = time
    close()
    return lines


def _pick_text(found: list[Any] | None) -> str:
    """The subtitle among everything read in the band: confident, centred, in Chinese, Japanese or Korean."""
    parts = []
    for box, text, score in found or []:
        centre = sum(point[0] for point in box) / len(box) / WIDTH
        if float(score) >= 0.6 and 0.25 <= centre <= 0.75 and CJK.search(text):
            parts.append((min(p[1] for p in box), min(p[0] for p in box), text.strip()))
    return "".join(text for _, _, text in sorted(parts))


def _engine() -> Any:
    from rapidocr_onnxruntime import RapidOCR  # type: ignore

    # by default small pictures are enlarged until their short side is 736, which is forty times slower here
    return RapidOCR(det_limit_type="max", det_limit_side_len=WIDTH, intra_op_num_threads=4)


def _band_size(width: int, height: int) -> int:
    return max(32, round(WIDTH * height * BAND_HEIGHT / width / 2) * 2)


def _band_command(ffmpeg: str, video: str, band: int, before: list[str], after: list[str], rate: str = "") -> list[str]:
    """FFmpeg writing the subtitle part of the picture as raw grey frames."""
    crop = f"crop=iw:ih*{BAND_HEIGHT}:0:ih*{BAND_TOP},scale={WIDTH}:{band}"
    return [ffmpeg, "-v", "error", *before, "-i", video, "-an", *after, "-vf", rate + crop, "-f", "rawvideo", "-pix_fmt", "gray", "-"]


def has_subtitles(video: str, ffmpeg: str, width: int, height: int, duration: float, samples: int = 24) -> bool:
    """A quick look at frames across the video, so one without subtitles is not read from start to end."""
    import numpy as np  # type: ignore

    band = _band_size(width, height)
    engine = _engine()
    flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    found = 0
    for number in range(samples):
        at = duration * (number + 0.5) / samples
        command = _band_command(ffmpeg, video, band, ["-ss", f"{at:.3f}"], ["-frames:v", "1"])
        raw = subprocess.run(command, capture_output=True, creationflags=flags).stdout
        if len(raw) < WIDTH * band:
            continue
        frame = np.frombuffer(raw[: WIDTH * band], dtype=np.uint8).reshape(band, WIDTH)
        result, _ = engine(np.dstack([frame] * 3), use_cls=False)
        found += bool(_pick_text(result))
        if found >= 3:
            return True
    return False


def read_subtitles(
    video: str,
    ffmpeg: str,
    width: int,
    height: int,
    duration: float,
    progress: Callable[[float], None] = lambda share: None,
) -> list[tuple[float, float, str]]:
    """(start, end, text) for every subtitle shown in the video."""
    import numpy as np  # type: ignore

    band = _band_size(width, height)
    command = _band_command(ffmpeg, video, band, [], [], f"fps={FPS},")
    engine = _engine()
    flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    process = subprocess.Popen(command, stdout=subprocess.PIPE, creationflags=flags)
    readings: list[tuple[float, str]] = []
    previous, text = None, ""
    total = max(1, int(duration * FPS))
    try:
        number = 0
        while True:
            raw = process.stdout.read(WIDTH * band)
            if len(raw) < WIDTH * band:
                break
            frame = np.frombuffer(raw, dtype=np.uint8).reshape(band, WIDTH)
            # subtitles are bright; a frame whose bright pixels did not change shows what the last one showed
            bright = frame[:, WIDTH // 4 : WIDTH * 3 // 4] > 200
            lit = int(bright.sum())
            if lit < bright.size * 0.002:
                previous, text = None, ""
            elif previous is None or np.logical_xor(bright, previous).sum() > 0.2 * max(lit, int(previous.sum())):
                found, _ = engine(np.dstack([frame] * 3), use_cls=False)
                previous, text = bright, _pick_text(found)
            readings.append((number / FPS, text))
            number += 1
            if number % (FPS * 10) == 0:
                progress(min(1.0, number / total))
    finally:
        process.stdout.close()
        process.kill()
        process.wait()
    return group_readings(readings)


def covers_the_speech(lines: list[tuple[float, float, str]], duration: float) -> bool:
    """Whether enough was read to be the video's subtitles, not a title or a sign that happened to be there."""
    if len(lines) < max(3, duration / 20):
        return False
    covered = sum(max(0.0, end - start) for start, end, _ in lines)
    return duration <= 0 or (covered / duration) >= 0.18
