"""Keeps transcribed lines where they are spoken, with Zero-Skip / High-Recall chunking, stitching, and QC.

Whisper on its own skips silences and can stretch one line across them. Speech regions are detected with configurable
VAD sensitivity (plus optional energy fallback for soft speech / Khmer syllables), split into overlapping chunks
so words at chunk boundaries are never sliced in half, stitched & deduplicated across overlaps, and checked for
untranscribed or low-confidence intervals.
"""

from __future__ import annotations

from difflib import SequenceMatcher
import math
import re
import unicodedata
from types import SimpleNamespace
from typing import Any, Iterable, Iterator, Sequence

SAMPLE_RATE = 16000
SENTENCE_END = "。！？.?!…។"
CLAUSE_END = "，,、;；:："
MAX_WHISPER_WINDOW_S = 28.0

# Matches an orthographic Khmer syllable cluster (base + optional coeng subscripts + dependent vowels/signs)
_KHMER_CLUSTER_RE = re.compile(
    r"[\u1780-\u17B3](?:\u17D2[\u1780-\u17B3]|[\u17B4-\u17D1\u17D3\u17DD])*[\u17D4-\u17D8]*"
)
_KHMER_CHAR_RE = re.compile(r"[\u1780-\u17FF]")
_STRIP_PUNCT_RE = re.compile(r"[\s\.,!?;:។៕៖ៗ«»\"'“”‘’\(\)\[\]\{\}\-—…，。！？、；：]+")


def khmer_tokens(text: str) -> list[str]:
    """Splits text into words, breaking unspaced Khmer phrases into orthographic syllable clusters."""
    cleaned = (text or "").strip()
    if not cleaned:
        return []
    parts = [p for p in cleaned.split() if p]
    if len(parts) > 1 or not _KHMER_CHAR_RE.search(cleaned):
        out: list[str] = []
        for part in parts:
            if _KHMER_CHAR_RE.search(part) and len(part) > 6:
                clusters = _locate_khmer_clusters(part)
                out.extend(clusters if clusters else [part])
            else:
                out.append(part)
        return out
    clusters = _locate_khmer_clusters(cleaned)
    return clusters if clusters else [cleaned]


def _locate_khmer_clusters(text: str) -> list[str]:
    tokens: list[str] = []
    pos = 0
    for match in _KHMER_CLUSTER_RE.finditer(text):
        if match.start() > pos:
            prefix = text[pos : match.start()].strip()
            if prefix:
                tokens.append(prefix)
        tokens.append(match.group(0))
        pos = match.end()
    if pos < len(text):
        tail = text[pos:].strip()
        if tail:
            if tokens and len(tail) <= 2 and not tail[0].isalnum():
                tokens[-1] += tail
            else:
                tokens.append(tail)
    return tokens


def resolve_vad_options(
    *,
    high_recall: bool = False,
    vad_parameters: dict[str, Any] | None = None,
    threshold: float | None = None,
    min_silence_duration_ms: int | None = None,
    min_speech_duration_ms: int | None = None,
    speech_pad_ms: int | None = None,
    max_speech_duration_s: float | None = None,
) -> dict[str, Any]:
    """Safe VAD settings preserving soft speech and brief Khmer onset/coda syllables."""
    params = dict(vad_parameters or {})
    default_threshold = 0.20 if high_recall else 0.30
    default_min_silence = 550 if high_recall else 400
    default_min_speech = 60 if high_recall else 80
    default_pad = 360 if high_recall else 280
    # Do not let Silero make 0-overlap cuts at 15s; join_regions splits long spans with overlap.
    default_max_speech = float("inf")

    resolved_threshold = float(
        threshold if threshold is not None else params.get("threshold", default_threshold)
    )
    resolved_min_silence = int(
        min_silence_duration_ms
        if min_silence_duration_ms is not None
        else params.get("min_silence_duration_ms", default_min_silence)
    )
    resolved_min_speech = int(
        min_speech_duration_ms
        if min_speech_duration_ms is not None
        else params.get("min_speech_duration_ms", default_min_speech)
    )
    resolved_pad = int(
        speech_pad_ms if speech_pad_ms is not None else params.get("speech_pad_ms", default_pad)
    )
    resolved_max_speech = float(
        max_speech_duration_s
        if max_speech_duration_s is not None
        else params.get("max_speech_duration_s", default_max_speech)
    )
    return {
        "threshold": max(0.05, min(0.95, resolved_threshold)),
        "min_silence_duration_ms": max(50, resolved_min_silence),
        "min_speech_duration_ms": max(20, resolved_min_speech),
        "speech_pad_ms": max(50, resolved_pad),
        "max_speech_duration_s": resolved_max_speech,
    }


def speech_regions(
    audio: Any,
    *,
    high_recall: bool = False,
    vad_parameters: dict[str, Any] | None = None,
    threshold: float | None = None,
    min_silence_duration_ms: int | None = None,
    min_speech_duration_ms: int | None = None,
    speech_pad_ms: int | None = None,
    max_speech_duration_s: float | None = None,
) -> list[tuple[float, float]]:
    """(start, end) in seconds of everything that sounds like someone speaking."""
    from faster_whisper.vad import VadOptions, get_speech_timestamps  # type: ignore

    cfg = resolve_vad_options(
        high_recall=high_recall,
        vad_parameters=vad_parameters,
        threshold=threshold,
        min_silence_duration_ms=min_silence_duration_ms,
        min_speech_duration_ms=min_speech_duration_ms,
        speech_pad_ms=speech_pad_ms,
        max_speech_duration_s=max_speech_duration_s,
    )
    options = VadOptions(**cfg)
    found = get_speech_timestamps(audio, options)
    regions = [(r["start"] / SAMPLE_RATE, r["end"] / SAMPLE_RATE) for r in found]
    if high_recall:
        energy = energy_speech_regions(audio, sample_rate=SAMPLE_RATE, rms_db_threshold=-43.0)
        regions = merge_region_lists(regions, energy, merge_gap=0.25)
    return regions


def _frame_rms_db(audio: Any, sample_rate: int = SAMPLE_RATE, frame_ms: int = 50) -> tuple[list[float], float]:
    """RMS energy in dBFS for fixed-duration frames across `audio`."""
    import numpy as np  # type: ignore

    arr = np.asarray(audio, dtype=np.float32).reshape(-1)
    frame_len = max(1, int(sample_rate * frame_ms / 1000))
    step_s = frame_len / float(sample_rate)
    if arr.size == 0:
        return [], step_s
    usable = (arr.size // frame_len) * frame_len
    frames: list[float] = []
    if usable > 0:
        matrix = arr[:usable].reshape(-1, frame_len)
        rms = np.sqrt(np.mean(matrix * matrix, axis=1) + 1e-12)
        frames.extend((20.0 * np.log10(np.maximum(rms, 1e-6))).tolist())
    if usable < arr.size:
        tail = arr[usable:]
        tail_rms = float(np.sqrt(np.mean(tail * tail) + 1e-12))
        frames.append(20.0 * math.log10(max(tail_rms, 1e-6)))
    return frames, step_s


def window_rms_db(audio: Any, start_s: float, end_s: float, sample_rate: int = SAMPLE_RATE) -> float:
    """RMS level in dBFS for a `[start_s, end_s]` slice of `audio`."""
    import numpy as np  # type: ignore

    arr = np.asarray(audio, dtype=np.float32).reshape(-1)
    if arr.size == 0 or end_s <= start_s:
        return -96.0
    i0 = max(0, min(arr.size, int(round(start_s * sample_rate))))
    i1 = max(i0 + 1, min(arr.size, int(round(end_s * sample_rate))))
    seg = arr[i0:i1]
    if seg.size == 0:
        return -96.0
    rms = float(np.sqrt(np.mean(seg * seg) + 1e-12))
    return round(20.0 * math.log10(max(rms, 1e-6)), 2)


def energy_speech_regions(
    audio: Any,
    sample_rate: int = SAMPLE_RATE,
    rms_db_threshold: float = -42.0,
    min_duration_s: float = 0.12,
    pad_s: float = 0.24,
    merge_gap_s: float = 0.35,
) -> list[tuple[float, float]]:
    """Finds audible intervals by RMS envelope so soft speech missed by neural VAD is not lost."""
    frames_db, step_s = _frame_rms_db(audio, sample_rate=sample_rate, frame_ms=30)
    if not frames_db:
        return []
    total_s = len(audio) / float(sample_rate)
    raw: list[list[float]] = []
    for idx, db in enumerate(frames_db):
        if db < rms_db_threshold:
            continue
        start = idx * step_s
        end = min(total_s, (idx + 1) * step_s)
        if raw and start - raw[-1][1] <= merge_gap_s:
            raw[-1][1] = end
        else:
            raw.append([start, end])
    padded: list[tuple[float, float]] = []
    for start, end in raw:
        if end - start < min_duration_s:
            continue
        a = max(0.0, round(start - pad_s, 3))
        b = min(total_s, round(end + pad_s, 3))
        if padded and a <= padded[-1][1] + 0.05:
            padded[-1] = (padded[-1][0], max(padded[-1][1], b))
        else:
            padded.append((a, b))
    return padded


def merge_region_lists(
    primary: Sequence[tuple[float, float]],
    secondary: Sequence[tuple[float, float]],
    merge_gap: float = 0.15,
) -> list[tuple[float, float]]:
    """Unions and coalesces two `(start, end)` region lists."""
    combined = sorted([(float(a), float(b)) for a, b in (*primary, *secondary) if b > a])
    if not combined:
        return []
    merged: list[tuple[float, float]] = [combined[0]]
    for start, end in combined[1:]:
        prev_start, prev_end = merged[-1]
        if start <= prev_end + merge_gap:
            merged[-1] = (prev_start, max(prev_end, end))
        else:
            merged.append((start, end))
    return merged


def detect_bgm_or_sfx(
    audio: Any,
    vad_regions: Sequence[tuple[float, float]] | None = None,
    sample_rate: int = SAMPLE_RATE,
) -> dict[str, Any]:
    """Detects significant background music or SFX energy that could mask spoken words."""
    frames_db, step_s = _frame_rms_db(audio, sample_rate=sample_rate, frame_ms=50)
    if len(frames_db) < 6:
        return {"bgm_detected": False, "bgm_ratio": 0.0, "snr_db": 40.0, "background_rms_db": -96.0}

    sorted_db = sorted(frames_db)
    p20 = sorted_db[min(len(sorted_db) - 1, int(len(sorted_db) * 0.20))]
    p85 = sorted_db[min(len(sorted_db) - 1, int(len(sorted_db) * 0.85))]

    speech_frames: list[float] = []
    nonspeech_frames: list[float] = []
    if vad_regions:
        for idx, db in enumerate(frames_db):
            mid = (idx + 0.5) * step_s
            in_speech = any((a + 0.12) <= mid <= (b - 0.12) for a, b in vad_regions if b - a > 0.30)
            if in_speech:
                speech_frames.append(db)
            elif not any(a <= mid <= b for a, b in vad_regions):
                nonspeech_frames.append(db)

    if len(nonspeech_frames) >= 4:
        ns_sorted = sorted(nonspeech_frames)
        bg_db = ns_sorted[int(len(ns_sorted) * 0.65)]
        active_bg_ratio = sum(1 for db in nonspeech_frames if db > -35.0) / len(nonspeech_frames)
    else:
        # Continuous bed with almost no VAD silence gaps
        bg_db = p20
        active_bg_ratio = sum(1 for db in frames_db if db > -34.0) / len(frames_db) if p20 > -34.0 else 0.0

    fg_db = (
        sorted(speech_frames)[int(len(speech_frames) * 0.75)]
        if len(speech_frames) >= 4
        else p85
    )
    snr_db = max(0.0, fg_db - bg_db)
    sustained_bed = p20 > -33.0 and (p85 - p20) < 16.0
    loud_nonspeech = bg_db > -34.0 and (snr_db < 15.0 or active_bg_ratio >= 0.35)
    bgm_detected = bool(fg_db > -45.0 and (sustained_bed or loud_nonspeech))
    return {
        "bgm_detected": bgm_detected,
        "bgm_ratio": round(float(active_bg_ratio), 3),
        "snr_db": round(float(snr_db), 2),
        "background_rms_db": round(float(bg_db), 2),
    }


def join_regions(
    regions: Sequence[tuple[float, float]],
    gap: float = 0.6,
    longest: float = 15.0,
    overlap: float = 0.0,
    audio_duration: float | None = None,
) -> list[dict[str, float]]:
    """Groups close speech regions into Whisper chunks (`<= 28s`), splitting long stretches with overlap."""
    max_len = min(MAX_WHISPER_WINDOW_S, max(2.0, float(longest)))
    ov = max(0.0, min(float(overlap), max_len * 0.45))
    step = max(1.0, max_len - ov)

    # 1) Coalesce nearby speech regions without artificial length cap first so long monologues split with overlap
    merged_spans: list[list[float]] = []
    for raw_start, raw_end in regions:
        start, end = float(raw_start), float(raw_end)
        if end <= start:
            continue
        if merged_spans and start - merged_spans[-1][1] < gap:
            if ov > 0.0 or (end - merged_spans[-1][0] <= max_len):
                merged_spans[-1][1] = max(merged_spans[-1][1], end)
            else:
                merged_spans.append([start, end])
        else:
            merged_spans.append([start, end])

    # 2) Slice any span longer than `max_len` into overlapping windows
    chunks: list[dict[str, float]] = []
    for span_start, span_end in merged_spans:
        if span_end - span_start <= max_len + 1e-6:
            chunks.append({"start": round(span_start, 3), "end": round(span_end, 3)})
            continue
        cursor = span_start
        while cursor < span_end - 1e-6:
            win_end = min(span_end, cursor + max_len)
            # Avoid leaving a tiny <1.2s orphan tail window; pull start back so the last window has full context
            if span_end - win_end < max(1.2, ov) and win_end < span_end:
                win_end = span_end
                win_start = max(span_start, win_end - max_len)
                chunks.append({"start": round(win_start, 3), "end": round(win_end, 3)})
                break
            chunks.append({"start": round(cursor, 3), "end": round(win_end, 3)})
            if win_end >= span_end - 1e-6:
                break
            cursor += step

    # 3) When overlap > 0 and adjacent chunks sit very close (< ov / 2), bridge them with overlap context
    if ov > 0.0 and len(chunks) > 1:
        upper = float(audio_duration) if audio_duration is not None else chunks[-1]["end"]
        for i in range(len(chunks) - 1):
            curr_c = chunks[i]
            next_c = chunks[i + 1]
            between = next_c["start"] - curr_c["end"]
            if 0.0 <= between < min(0.35, ov * 0.5):
                half = (ov - between) / 2.0
                new_end = min(upper, curr_c["end"] + between + half)
                new_start = max(0.0, next_c["start"] - half)
                if new_end - curr_c["start"] <= MAX_WHISPER_WINDOW_S and next_c["end"] - new_start <= MAX_WHISPER_WINDOW_S:
                    curr_c["end"] = round(new_end, 3)
                    next_c["start"] = round(new_start, 3)

    return chunks


def full_audio_chunks(
    duration_s: float, longest: float = 20.0, overlap: float = 2.0
) -> list[dict[str, float]]:
    """Fallback sliding windows over the full audio when VAD finds zero regions."""
    if duration_s <= 0:
        return []
    return join_regions([(0.0, duration_s)], gap=0.0, longest=longest, overlap=overlap, audio_duration=duration_s)


def _norm_token(text: str) -> str:
    norm = unicodedata.normalize("NFC", text or "").lower()
    return _STRIP_PUNCT_RE.sub("", norm)


def _tokens_match(a: str, b: str) -> bool:
    na, nb = _norm_token(a), _norm_token(b)
    if not na or not nb:
        return False
    if na == nb:
        return True
    short, long_ = (na, nb) if len(na) <= len(nb) else (nb, na)
    if len(short) >= 2 and (long_.startswith(short) or long_.endswith(short)):
        return True
    if len(short) >= 3 and SequenceMatcher(None, na, nb).ratio() >= 0.74:
        return True
    return False


def _temporal_overlap(a_start: float, a_end: float, b_start: float, b_end: float) -> float:
    return min(a_end, b_end) - max(a_start, b_start)


def _segment_words_for_stitch(segment: Any) -> list[SimpleNamespace]:
    raw_words = list(getattr(segment, "words", None) or [])
    seg_start = float(getattr(segment, "start", 0.0))
    seg_end = max(seg_start + 0.05, float(getattr(segment, "end", seg_start + 0.2)))
    avg_logprob = getattr(segment, "avg_logprob", None)
    no_speech_prob = getattr(segment, "no_speech_prob", None)
    compression_ratio = getattr(segment, "compression_ratio", None)

    out: list[SimpleNamespace] = []
    for w in raw_words:
        token = str(getattr(w, "word", "") or "")
        if not token.strip():
            continue
        ws = float(getattr(w, "start", seg_start))
        we = max(ws + 0.02, float(getattr(w, "end", seg_end)))
        out.append(
            SimpleNamespace(
                word=token,
                start=ws,
                end=we,
                probability=getattr(w, "probability", None),
                avg_logprob=avg_logprob,
                no_speech_prob=no_speech_prob,
                compression_ratio=compression_ratio,
            )
        )
    if out:
        return out

    text = str(getattr(segment, "text", "") or "").strip()
    if not text:
        return []
    pieces = khmer_tokens(text)
    has_spaces = " " in text and not _KHMER_CHAR_RE.search(text)
    total_chars = max(1, sum(len(p) for p in pieces))
    cursor = seg_start
    dur = max(0.05, seg_end - seg_start)
    for idx, piece in enumerate(pieces):
        share = dur * len(piece) / total_chars
        label = f" {piece}" if (has_spaces and idx > 0) else piece
        out.append(
            SimpleNamespace(
                word=label,
                start=round(cursor, 3),
                end=round(cursor + share, 3),
                probability=None,
                avg_logprob=avg_logprob,
                no_speech_prob=no_speech_prob,
                compression_ratio=compression_ratio,
            )
        )
        cursor += share
    return out


def _assign_chunk_index(segment: Any, chunks: Sequence[dict[str, float]]) -> int:
    if hasattr(segment, "chunk_index") and getattr(segment, "chunk_index") is not None:
        return int(getattr(segment, "chunk_index"))
    seek = getattr(segment, "seek", None)
    if seek is not None:
        # faster-whisper sets seek = int(chunk_offset * 100) (frames_per_second = 100)
        offset_s = float(seek) / 100.0
        best_idx = min(range(len(chunks)), key=lambda i: abs(chunks[i]["start"] - offset_s))
        if abs(chunks[best_idx]["start"] - offset_s) < 0.25:
            return best_idx
    seg_start = float(getattr(segment, "start", 0.0))
    seg_end = float(getattr(segment, "end", seg_start))
    best_idx = 0
    best_ov = -1e9
    for idx, ch in enumerate(chunks):
        ov = min(seg_end, ch["end"]) - max(seg_start, ch["start"])
        if ov > best_ov:
            best_ov = ov
            best_idx = idx
    return best_idx


def stitch_overlapping_segments(
    segments: Iterable[Any],
    chunks: Sequence[dict[str, float]] | None = None,
) -> tuple[list[Any], list[dict[str, Any]]]:
    """Stitches segments decoded across overlapping audio chunks, deduplicating overlap zones without dropping words."""
    seg_list = list(segments)
    if not seg_list:
        return [], []

    chunk_list = list(chunks or [])
    if len(chunk_list) <= 1:
        # Still deduplicate any accidental exact back-to-back timestamp duplicates within a single chunk
        return seg_list, []

    has_overlap = any(
        chunk_list[i]["end"] > chunk_list[i + 1]["start"] + 0.01 for i in range(len(chunk_list) - 1)
    )
    if not has_overlap:
        return seg_list, []

    by_chunk: list[list[SimpleNamespace]] = [[] for _ in chunk_list]
    for seg in seg_list:
        c_idx = max(0, min(len(chunk_list) - 1, _assign_chunk_index(seg, chunk_list)))
        by_chunk[c_idx].extend(_segment_words_for_stitch(seg))

    stitched_words: list[SimpleNamespace] = []
    qc_events: list[dict[str, Any]] = []

    for idx, words in enumerate(by_chunk):
        if not words:
            continue
        words.sort(key=lambda w: (w.start, w.end))

        # Determine handover boundaries with previous and next overlapping chunks
        prev_ov: tuple[float, float, float] | None = None
        if idx > 0 and chunk_list[idx - 1]["end"] > chunk_list[idx]["start"] + 0.01:
            ov_s = chunk_list[idx]["start"]
            ov_e = chunk_list[idx - 1]["end"]
            prev_ov = (ov_s, ov_e, 0.5 * (ov_s + ov_e))

        next_ov: tuple[float, float, float] | None = None
        if idx + 1 < len(chunk_list) and chunk_list[idx]["end"] > chunk_list[idx + 1]["start"] + 0.01:
            ov_s = chunk_list[idx + 1]["start"]
            ov_e = chunk_list[idx]["end"]
            next_ov = (ov_s, ov_e, 0.5 * (ov_s + ov_e))
            next_words = by_chunk[idx + 1]
        else:
            next_words = []

        dropped_in_overlap = 0
        for w in words:
            center = 0.5 * (w.start + w.end)

            # Left overlap zone (already covered by previous chunk up to midpoint, unless previous chunk missed it!)
            if prev_ov is not None:
                ov_s, ov_e, mid = prev_ov
                if center <= mid:
                    covered_by_prev = any(
                        _temporal_overlap(prev_w.start - 0.10, prev_w.end + 0.10, w.start, w.end) > 0
                        for prev_w in stitched_words[-24:]
                    )
                    if covered_by_prev:
                        dropped_in_overlap += 1
                        continue
                # Boundary jitter check around midpoint: deduplicate identical/matching word already kept from prev chunk
                if w.start <= ov_e + 0.25:
                    dup_of_prev = any(
                        _temporal_overlap(prev_w.start - 0.18, prev_w.end + 0.18, w.start, w.end) > 0
                        and _tokens_match(prev_w.word, w.word)
                        for prev_w in stitched_words[-12:]
                    )
                    if dup_of_prev:
                        dropped_in_overlap += 1
                        continue

            # Right overlap zone (past midpoint, prefer next chunk's full-context words ONLY when next chunk heard speech there!)
            if next_ov is not None:
                ov_s, ov_e, mid = next_ov
                if center > mid:
                    covered_by_next = any(
                        _temporal_overlap(nxt_w.start - 0.10, nxt_w.end + 0.10, w.start, w.end) > 0
                        for nxt_w in next_words
                    )
                    if covered_by_next:
                        dropped_in_overlap += 1
                        continue

            stitched_words.append(w)

        if dropped_in_overlap > 0 and prev_ov is not None:
            qc_events.append(
                {
                    "startSec": round(prev_ov[0], 3),
                    "endSec": round(prev_ov[1], 3),
                    "reason": "overlap-deduplicated",
                    "detail": f"Stitched {dropped_in_overlap} overlapping word token(s) across chunk boundary.",
                    "count": dropped_in_overlap,
                }
            )

    if not stitched_words:
        return [], qc_events

    stitched_words.sort(key=lambda w: (w.start, w.end))

    # Group back into segment containers preserving per-line confidence metrics for `timed_lines`
    rebuilt: list[SimpleNamespace] = []
    bucket: list[SimpleNamespace] = []

    def flush_bucket() -> None:
        if not bucket:
            return
        logprobs = [float(w.avg_logprob) for w in bucket if w.avg_logprob is not None]
        nospeech = [float(w.no_speech_prob) for w in bucket if w.no_speech_prob is not None]
        compr = [float(w.compression_ratio) for w in bucket if w.compression_ratio is not None]
        joiner = "" if any(w.word.startswith(" ") for w in bucket[1:]) or any(_KHMER_CHAR_RE.search(w.word) for w in bucket) else " "
        text = (joiner.join(w.word for w in bucket) if joiner else "".join(w.word for w in bucket)).strip()
        rebuilt.append(
            SimpleNamespace(
                start=bucket[0].start,
                end=max(bucket[-1].end, bucket[0].start + 0.1),
                text=text,
                words=bucket[:],
                avg_logprob=(sum(logprobs) / len(logprobs)) if logprobs else None,
                no_speech_prob=max(nospeech) if nospeech else None,
                compression_ratio=max(compr) if compr else None,
            )
        )
        bucket.clear()

    for w in stitched_words:
        if bucket and (w.start - bucket[-1].end >= 0.65 or w.end - bucket[0].start > 10.0):
            flush_bucket()
        bucket.append(w)
    flush_bucket()

    return rebuilt, qc_events


def fit_to_speech(start: float, end: float, regions: Sequence[tuple[float, float]]) -> tuple[float, float]:
    """Fits a word to all speech regions it overlaps, without chopping multi-syllable words across micro-dips."""
    overlapping = [(max(start, low), min(end, high)) for low, high in regions if min(end, high) > max(start, low)]
    if not overlapping:
        return (start, max(end, start + 0.05))
    fitted_start = min(a for a, _ in overlapping)
    fitted_end = max(b for _, b in overlapping)
    return (fitted_start, max(fitted_end, fitted_start + 0.05))


def split_lines(words: list[Any], longest: float = 7.0, pause: float = 0.6) -> list[list[Any]]:
    """Groups words into subtitle lines at pauses, sentence ends, speaker changes and a longest length."""
    lines: list[list[Any]] = []
    line: list[Any] = []

    def close() -> None:
        if line:
            lines.append(line[:])
            line.clear()

    for word in words:
        text = str(word.word)
        stripped = text.strip()
        # A leading dash followed by space (or at line start before dialogue) marks speaker change
        if stripped.startswith("-") and (len(stripped) == 1 or stripped[1:2].isspace() or not line):
            close()
            cleaned = text.replace("-", "", 1)
            if not cleaned.strip():
                continue
            text = cleaned
            word = SimpleNamespace(
                start=word.start,
                end=word.end,
                word=text,
                probability=getattr(word, "probability", None),
            )
        if line:
            # Scripts written without spaces (Khmer 0x1780..0x17FF, Thai, CJK > 0x2E80) may break between tokens
            first_cp = ord(text.strip()[:1] or " ")
            breakable = text.startswith(" ") or (0x1780 <= first_cp <= 0x17FF) or (0x0E00 <= first_cp <= 0x0E7F) or first_cp > 0x2E80
            if word.start - line[-1].end >= pause or (word.end - line[0].start > longest and breakable):
                close()
        line.append(word)
        last = text.strip()[-1:]
        length = line[-1].end - line[0].start
        if last and ((last in SENTENCE_END and length >= 0.6) or (last in CLAUSE_END and length >= 3.5)):
            close()
    close()
    return lines


def timed_lines(segments: Iterable[Any], regions: Sequence[tuple[float, float]]) -> Iterator[Any]:
    """Whisper's segments (with word times) rebuilt as short lines that start and end with the speech."""
    for segment in segments:
        raw_words = list(getattr(segment, "words", None) or [])
        words = []
        for word in raw_words:
            if not str(getattr(word, "word", "") or "").strip():
                continue
            start, end = fit_to_speech(float(word.start), float(word.end), regions)
            words.append(
                SimpleNamespace(
                    start=start,
                    end=end,
                    word=word.word,
                    probability=getattr(word, "probability", None),
                )
            )
        if not words:
            seg_text = str(getattr(segment, "text", "") or "").strip()
            if not seg_text:
                continue
            seg_start, seg_end = fit_to_speech(
                float(getattr(segment, "start", 0.0)),
                float(getattr(segment, "end", 0.2)),
                regions,
            )
            pieces = khmer_tokens(seg_text)
            has_spaces = " " in seg_text and not _KHMER_CHAR_RE.search(seg_text)
            total_chars = max(1, sum(len(p) for p in pieces))
            cursor = seg_start
            dur = max(0.2, seg_end - seg_start)
            synth: list[Any] = []
            for i, p in enumerate(pieces):
                share = dur * len(p) / total_chars
                label = f" {p}" if (has_spaces and i > 0) else p
                synth.append(SimpleNamespace(start=round(cursor, 3), end=round(cursor + share, 3), word=label))
                cursor += share
            yield SimpleNamespace(
                start=seg_start,
                end=max(seg_end, seg_start + 0.2),
                text=seg_text,
                words=synth,
                avg_logprob=getattr(segment, "avg_logprob", None),
                no_speech_prob=getattr(segment, "no_speech_prob", None),
                compression_ratio=getattr(segment, "compression_ratio", None),
            )
            continue

        produced = False
        for line in split_lines(words):
            text = "".join(w.word for w in line).strip()
            if text:
                produced = True
                yield SimpleNamespace(
                    start=line[0].start,
                    end=max(line[-1].end, line[0].start + 0.2),
                    text=text,
                    words=line,
                    avg_logprob=getattr(segment, "avg_logprob", None),
                    no_speech_prob=getattr(segment, "no_speech_prob", None),
                    compression_ratio=getattr(segment, "compression_ratio", None),
                )
        if not produced:
            fallback_text = str(getattr(segment, "text", "") or "").strip()
            if fallback_text:
                yield SimpleNamespace(
                    start=words[0].start,
                    end=max(words[-1].end, words[0].start + 0.2),
                    text=fallback_text,
                    words=words,
                    avg_logprob=getattr(segment, "avg_logprob", None),
                    no_speech_prob=getattr(segment, "no_speech_prob", None),
                    compression_ratio=getattr(segment, "compression_ratio", None),
                )


def build_qc_report(
    *,
    mode: str,
    audio: Any | None,
    audio_duration_s: float,
    vad_regions: Sequence[tuple[float, float]],
    segments: Sequence[dict[str, Any]],
    bgm_info: dict[str, Any] | None = None,
    vocal_isolation_applied: bool = False,
    vocal_isolation_method: str = "none",
    chunks_processed: int = 0,
    overlap_events: Sequence[dict[str, Any]] = (),
    rescue_decoded_chunks: int = 0,
    low_confidence_threshold: float = 0.45,
) -> dict[str, Any]:
    """Builds a Debug/QC report surfacing low-confidence, empty VAD regions, and unvoiced audible gaps."""
    flagged: list[dict[str, Any]] = []
    bgm = bgm_info or {"bgm_detected": False, "bgm_ratio": 0.0, "snr_db": 40.0}

    if bgm.get("bgm_detected"):
        flagged.append(
            {
                "startSec": 0.0,
                "endSec": round(audio_duration_s, 3),
                "reason": "bgm-detected",
                "detail": (
                    f"BGM/SFX detected (SNR {bgm.get('snr_db', 0)} dB, bg ratio {bgm.get('bgm_ratio', 0)}); "
                    + (
                        f"vocal isolation pre-pass applied ({vocal_isolation_method})."
                        if vocal_isolation_applied
                        else "vocal isolation was not applied."
                    )
                ),
                "rmsDb": bgm.get("background_rms_db"),
            }
        )

    for ev in overlap_events:
        flagged.append(
            {
                "startSec": ev["startSec"],
                "endSec": ev["endSec"],
                "reason": "overlap-deduplicated",
                "detail": ev["detail"],
            }
        )

    # 1) Check every VAD speech region (`>= 0.25s`) that produced zero transcribed segments
    for r_start, r_end in vad_regions:
        if r_end - r_start < 0.25:
            continue
        covered = any(
            min(r_end, float(seg.get("endSec", 0.0))) - max(r_start, float(seg.get("startSec", 0.0))) > 0.04
            for seg in segments
        )
        if not covered:
            rms_db = window_rms_db(audio, r_start, r_end) if audio is not None else None
            flagged.append(
                {
                    "startSec": round(r_start, 3),
                    "endSec": round(r_end, 3),
                    "reason": "whisper-empty-region",
                    "detail": "VAD detected speech here, but Whisper emitted no text.",
                    **({"rmsDb": rms_db} if rms_db is not None else {}),
                }
            )

    # 2) Check non-VAD audible intervals (`>= 0.35s`) that have speech-level energy but zero segments
    if audio is not None:
        energy_threshold_db = -37.0 if vocal_isolation_applied or not bgm.get("bgm_detected") else -26.0
        audible = energy_speech_regions(
            audio,
            sample_rate=SAMPLE_RATE,
            rms_db_threshold=energy_threshold_db,
            min_duration_s=0.35,
            pad_s=0.0,
        )
        for e_start, e_end in audible:
            in_vad = any(min(e_end, vr_e) - max(e_start, vr_s) > 0.10 for vr_s, vr_e in vad_regions)
            has_seg = any(
                min(e_end, float(seg.get("endSec", 0.0))) - max(e_start, float(seg.get("startSec", 0.0))) > 0.05
                for seg in segments
            )
            if not in_vad and not has_seg:
                rms_db = window_rms_db(audio, e_start, e_end)
                flagged.append(
                    {
                        "startSec": round(e_start, 3),
                        "endSec": round(e_end, 3),
                        "reason": "vad-unvoiced-gap-with-energy",
                        "detail": f"Unvoiced interval has audible energy ({rms_db} dBFS) with no caption.",
                        "rmsDb": rms_db,
                    }
                )

    # 3) Check segments for low confidence, elevated no_speech_prob, or elevated compression ratio (kept, not dropped!)
    low_conf_count = 0
    for seg in segments:
        s_start = round(float(seg.get("startSec", 0.0)), 3)
        s_end = round(float(seg.get("endSec", s_start)), 3)
        seg_id = seg.get("id") or f"idx_{seg.get('index', '')}"
        text = str(seg.get("text") or seg.get("originalText") or "")
        conf = seg.get("confidence")
        nsp = seg.get("noSpeechProb")
        comp = seg.get("compressionRatio")

        if conf is not None and float(conf) < low_confidence_threshold:
            low_conf_count += 1
            flagged.append(
                {
                    "startSec": s_start,
                    "endSec": s_end,
                    "reason": "low-confidence",
                    "detail": f"Kept low-confidence segment (confidence={conf:.3f} < {low_confidence_threshold:.2f}).",
                    "confidence": float(conf),
                    "segmentId": str(seg_id),
                    "text": text,
                }
            )
        if nsp is not None and float(nsp) >= 0.60:
            flagged.append(
                {
                    "startSec": s_start,
                    "endSec": s_end,
                    "reason": "high-no-speech-prob",
                    "detail": f"Kept segment with elevated no_speech_prob ({float(nsp):.3f}).",
                    "noSpeechProb": round(float(nsp), 3),
                    "segmentId": str(seg_id),
                    "text": text,
                }
            )
        if comp is not None and float(comp) > 2.40:
            flagged.append(
                {
                    "startSec": s_start,
                    "endSec": s_end,
                    "reason": "high-compression-ratio",
                    "detail": f"Kept segment with compression_ratio={float(comp):.2f} (common in Khmer UTF-8).",
                    "compressionRatio": round(float(comp), 3),
                    "segmentId": str(seg_id),
                    "text": text,
                }
            )

    flagged.sort(key=lambda item: (float(item["startSec"]), float(item["endSec"])))
    speech_cov = sum(max(0.0, float(s.get("endSec", 0.0)) - float(s.get("startSec", 0.0))) for s in segments)
    overlap_merges = sum(int(ev.get("count", 1)) for ev in overlap_events)

    return {
        "mode": "high-recall" if mode == "high-recall" else "standard",
        "audioDurationSec": round(float(audio_duration_s), 3),
        "speechCoverageSec": round(float(speech_cov), 3),
        "bgmDetected": bool(bgm.get("bgm_detected")),
        "bgmRatio": float(bgm.get("bgm_ratio", 0.0)),
        "snrDb": float(bgm.get("snr_db", 40.0)),
        "vocalIsolationApplied": bool(vocal_isolation_applied),
        "vocalIsolationMethod": vocal_isolation_method,
        "chunksProcessed": int(chunks_processed),
        "overlapMerges": int(overlap_merges),
        "rescueDecodedChunks": int(rescue_decoded_chunks),
        "lowConfidenceCount": int(low_conf_count),
        "flaggedIntervals": flagged,
    }
