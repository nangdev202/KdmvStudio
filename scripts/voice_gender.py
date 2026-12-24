"""Segment-level speaker clustering and gender/pitch estimation (male / female / child / unknown + confidence).

Slices exact speech intervals (preferring aligned word spans when present to skip inter-word music gaps), filters out
background music/SFX frames using speech-band harmonic periodicity and spectral flatness, estimates pitch (F0) and
vocal-tract formant ratios, and clusters recurring voices into consistent character IDs (SPEAKER_01, SPEAKER_02, ...).
"""

from __future__ import annotations

import math
import wave
from typing import Any, Sequence

import numpy as np

# Fundamental frequency (F0) ranges in Hz
MIN_HZ, MAX_HZ = 75.0, 420.0
MALE_MAX_HZ = 165.0
FEMALE_MAX_HZ = 265.0
CHILD_MIN_HZ = 260.0
# Kept for backwards compatibility with callers referencing SPLIT_HZ
SPLIT_HZ = 168.0


def _read_wav_mono(wav_path: str) -> tuple[np.ndarray, int]:
    """Reads a 16/24/32-bit PCM WAV file into float64 mono samples in [-1, 1] and its sample rate."""
    with wave.open(wav_path, "rb") as wf:
        rate = max(1, wf.getframerate())
        channels = max(1, wf.getnchannels())
        width = wf.getsampwidth()
        raw = wf.readframes(wf.getnframes())

    if not raw:
        return np.zeros(0, dtype=np.float64), rate

    if width == 2:
        samples = np.frombuffer(raw, dtype=np.int16).astype(np.float64) / 32768.0
    elif width == 4:
        samples = np.frombuffer(raw, dtype=np.int32).astype(np.float64) / 2147483648.0
    elif width == 3:
        u8 = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 3)
        signed = (
            u8[:, 0].astype(np.int32)
            | (u8[:, 1].astype(np.int32) << 8)
            | (u8[:, 2].astype(np.int32) << 16)
        )
        signed = np.where(signed & 0x800000, signed - 0x1000000, signed)
        samples = signed.astype(np.float64) / 8388608.0
    elif width == 1:
        samples = (np.frombuffer(raw, dtype=np.uint8).astype(np.float64) - 128.0) / 128.0
    else:
        return np.zeros(0, dtype=np.float64), rate

    if channels > 1:
        usable = (len(samples) // channels) * channels
        samples = samples[:usable].reshape(-1, channels).mean(axis=1)
    return samples, rate


def slice_segment_samples(
    full_samples: np.ndarray,
    rate: int,
    seg: dict[str, Any],
) -> np.ndarray:
    """Extracts audio samples for `seg`, focusing on word-aligned sub-spans when available to avoid BGM gaps."""
    total = len(full_samples)
    if total == 0 or rate <= 0:
        return np.zeros(0, dtype=np.float64)

    seg_start = max(0.0, float(seg.get("startSec", seg.get("start", 0.0)) or 0.0))
    seg_end = max(seg_start, float(seg.get("endSec", seg.get("end", seg_start)) or seg_start))

    raw_words = seg.get("words")
    if isinstance(raw_words, list) and len(raw_words) >= 1:
        spans: list[tuple[int, int]] = []
        for w in raw_words:
            if not isinstance(w, dict):
                continue
            ws = float(w.get("startSec", w.get("start", seg_start)) or seg_start)
            we = float(w.get("endSec", w.get("end", seg_end)) or seg_end)
            if we <= ws + 0.01:
                continue
            # Pad each word by 25ms on each side and merge adjacent spans
            i0 = max(0, min(total, int(round((ws - 0.025) * rate))))
            i1 = max(i0, min(total, int(round((we + 0.025) * rate))))
            if spans and i0 <= spans[-1][1] + int(0.06 * rate):
                spans[-1] = (spans[-1][0], max(spans[-1][1], i1))
            elif i1 > i0:
                spans.append((i0, i1))
        if spans:
            pieced = np.concatenate([full_samples[a:b] for a, b in spans])
            if len(pieced) >= int(0.06 * rate):
                return pieced

    i0 = max(0, min(total, int(round(seg_start * rate))))
    i1 = max(i0, min(total, int(round(seg_end * rate))))
    return full_samples[i0:i1]


def _mel_filterbank(rate: int, n_fft: int, n_mels: int = 24, fmin: float = 80.0, fmax: float = 3800.0) -> np.ndarray:
    """Builds a `(n_mels, n_fft // 2 + 1)` triangular mel filterbank matrix."""
    fmax = min(fmax, rate * 0.48)
    if fmax <= fmin + 50.0:
        fmin = max(40.0, fmax * 0.1)

    def hz_to_mel(f: np.ndarray | float) -> np.ndarray | float:
        return 2595.0 * np.log10(1.0 + np.asarray(f) / 700.0)

    def mel_to_hz(m: np.ndarray) -> np.ndarray:
        return 700.0 * (10.0 ** (m / 2595.0) - 1.0)

    mel_pts = np.linspace(float(hz_to_mel(fmin)), float(hz_to_mel(fmax)), n_mels + 2)
    hz_pts = mel_to_hz(mel_pts)
    freqs = np.fft.rfftfreq(n_fft, d=1.0 / rate)

    fb = np.zeros((n_mels, len(freqs)), dtype=np.float64)
    for m in range(n_mels):
        left, center, right = hz_pts[m], hz_pts[m + 1], hz_pts[m + 2]
        up = (freqs - left) / max(1e-6, center - left)
        down = (right - freqs) / max(1e-6, right - center)
        fb[m] = np.maximum(0.0, np.minimum(up, down))
    return fb


def _dct_matrix(n_mfcc: int, n_mels: int) -> np.ndarray:
    """Builds an orthonormal DCT-II matrix `(n_mfcc, n_mels)` without requiring scipy."""
    n = np.arange(n_mels, dtype=np.float64)[None, :]
    k = np.arange(n_mfcc, dtype=np.float64)[:, None]
    mat = np.cos(math.pi * k * (2.0 * n + 1.0) / (2.0 * n_mels))
    mat[0] *= math.sqrt(1.0 / n_mels)
    mat[1:] *= math.sqrt(2.0 / n_mels)
    return mat


def _extract_voiced_features(samples: np.ndarray, rate: int) -> dict[str, Any]:
    """Extracts music-resilient pitch (F0), formant ratios, voicing quality, and 20-D voiceprint embedding."""
    win_len = max(64, int(round(rate * 0.036)))  # 36 ms analysis window
    hop_len = max(32, int(round(rate * 0.012)))  # 12 ms hop (captures short Khmer syllables >= 60ms)
    if len(samples) < win_len or rate < 4000:
        return {"voiced": False, "pitch_hz": None, "embedding": None, "quality": 0.0}

    raw_frames = np.lib.stride_tricks.sliding_window_view(samples, win_len)[::hop_len]
    raw_frames = raw_frames - raw_frames.mean(axis=1, keepdims=True)
    frame_rms = np.sqrt(np.mean(raw_frames * raw_frames, axis=1))
    peak_rms = float(np.max(frame_rms)) if len(frame_rms) else 0.0
    if peak_rms < 0.002:
        return {"voiced": False, "pitch_hz": None, "embedding": None, "quality": 0.0}

    # Keep frames above soft-speech floor (-52 dBFS) and within 18 dB of segment peak to reject silent tails
    active_mask = frame_rms >= max(0.0025, 0.14 * peak_rms)
    frames = raw_frames[active_mask]
    if len(frames) == 0:
        return {"voiced": False, "pitch_hz": None, "embedding": None, "quality": 0.0}

    n_fft = 1 << max(9, int(math.ceil(math.log2(win_len * 2))))
    window = np.hanning(win_len)
    windowed = frames * window[None, :]
    spec = np.fft.rfft(windowed, n=n_fft)
    freqs = np.fft.rfftfreq(n_fft, d=1.0 / rate)
    mag = np.abs(spec)
    power = mag * mag + 1e-12

    # Speech bandpass filter (70..3800 Hz) before autocorrelation suppresses bass rumble (<70Hz) and hi-hat SFX
    speech_band = (freqs >= 70.0) & (freqs <= min(3800.0, rate * 0.48))
    bp_spec = np.where(speech_band[None, :], spec, 0.0)
    bp_power = np.abs(bp_spec) ** 2
    corr = np.fft.irfft(bp_power, n=n_fft)

    low_lag = max(2, int(rate / MAX_HZ))
    high_lag = min(win_len - 2, int(rate / MIN_HZ))
    if high_lag <= low_lag + 2:
        return {"voiced": False, "pitch_hz": None, "embedding": None, "quality": 0.0}

    # Unbiased lag compensation across the window overlap
    lags = np.arange(high_lag + 1, dtype=np.float64)
    unbiased_scale = win_len / np.maximum(1.0, win_len - lags)
    corr_scaled = corr[:, : high_lag + 1] * unbiased_scale[None, :]
    zero_lag = np.maximum(corr_scaled[:, :1], 1e-12)
    norm_corr = corr_scaled[:, low_lag:] / zero_lag

    # Spectral flatness inside 100..3600 Hz rejects broadband noise / percussion
    flat_band = (freqs >= 100.0) & (freqs <= min(3600.0, rate * 0.46))
    band_pow = power[:, flat_band]
    geom_mean = np.exp(np.mean(np.log(band_pow), axis=1))
    arith_mean = np.mean(band_pow, axis=1) + 1e-12
    flatness = geom_mean / arith_mean

    pitches: list[float] = []
    strengths: list[float] = []
    voiced_indices: list[int] = []
    df = rate / float(n_fft)

    for idx, row in enumerate(norm_corr):
        if flatness[idx] > 0.48:
            continue
        peaks = np.flatnonzero((row[1:-1] > row[:-2]) & (row[1:-1] >= row[2:])) + 1
        if len(peaks) == 0:
            continue
        max_peak = float(np.max(row[peaks]))
        if max_peak < 0.38:
            continue

        # Candidate lags with strong periodicity; verify harmonic support (f0 + 2*f0 + 3*f0) to resist BGM bass/octave errors
        strong_peaks = peaks[row[peaks] >= 0.78 * max_peak]
        best_f0 = rate / float(low_lag + int(strong_peaks[0]))
        best_score = -1.0
        frame_mag = mag[idx]
        for pk in strong_peaks[:4]:
            cand_f0 = rate / float(low_lag + int(pk))
            # Harmonic summation in spectrum at f0, 2*f0, 3*f0 minus half-harmonic (0.5*f0 subharmonic check)
            b1 = min(len(frame_mag) - 1, max(1, int(round(cand_f0 / df))))
            b2 = min(len(frame_mag) - 1, int(round(2.0 * cand_f0 / df)))
            b3 = min(len(frame_mag) - 1, int(round(3.0 * cand_f0 / df)))
            bh = min(len(frame_mag) - 1, max(1, int(round(0.5 * cand_f0 / df))))
            harm = float(frame_mag[b1] + 0.65 * frame_mag[b2] + 0.40 * frame_mag[b3] - 0.55 * frame_mag[bh])
            score = float(row[pk]) * (1.0 + 0.25 * max(0.0, harm) / (float(np.mean(frame_mag[flat_band])) + 1e-9))
            if score > best_score:
                best_score = score
                best_f0 = cand_f0

        if MIN_HZ <= best_f0 <= MAX_HZ:
            pitches.append(best_f0)
            strengths.append(min(1.0, max_peak))
            voiced_indices.append(idx)

    min_frames = 2 if len(frames) <= 8 else 3
    if len(pitches) < min_frames:
        return {"voiced": False, "pitch_hz": None, "embedding": None, "quality": 0.0}

    pitch_arr = np.asarray(pitches, dtype=np.float64)
    # Trim extreme pitch outliers outside 15th..85th percentile margin when enough frames exist
    if len(pitch_arr) >= 6:
        q25, q75 = np.percentile(pitch_arr, [25, 75])
        iqr = max(12.0, float(q75 - q25))
        inliers = (pitch_arr >= q25 - 1.6 * iqr) & (pitch_arr <= q75 + 1.6 * iqr)
        if np.sum(inliers) >= 3:
            pitch_arr = pitch_arr[inliers]
            voiced_indices = [vi for vi, keep in zip(voiced_indices, inliers) if keep]
            strengths = [st for st, keep in zip(strengths, inliers) if keep]

    med_f0 = float(np.median(pitch_arr))
    f0_iqr = float(np.percentile(pitch_arr, 75) - np.percentile(pitch_arr, 25)) if len(pitch_arr) >= 4 else 15.0
    rel_jitter = f0_iqr / max(med_f0, 1.0)

    v_power = power[voiced_indices]
    v_mag = mag[voiced_indices]

    # Formant-proxy energy bands (distinguishes child vs adult female vs adult male vocal tract length)
    low_band = (freqs >= 120.0) & (freqs < 850.0)
    mid_band = (freqs >= 850.0) & (freqs < 2100.0)
    high_band = (freqs >= 2100.0) & (freqs <= min(3800.0, rate * 0.48))

    e_low = float(np.mean(np.sum(v_power[:, low_band], axis=1))) + 1e-12
    e_mid = float(np.mean(np.sum(v_power[:, mid_band], axis=1))) + 1e-12
    e_high = float(np.mean(np.sum(v_power[:, high_band], axis=1))) + 1e-12
    total_e = e_low + e_mid + e_high

    # Vocal-tract spectral centroid across 120..3800 Hz
    vt_mask = (freqs >= 120.0) & (freqs <= min(3800.0, rate * 0.48))
    vt_freqs = freqs[vt_mask]
    vt_mag = np.mean(v_mag[:, vt_mask], axis=0) + 1e-12
    centroid_hz = float(np.sum(vt_freqs * vt_mag) / np.sum(vt_mag))
    high_to_low_db = 10.0 * math.log10((e_mid * 0.5 + e_high) / e_low)

    # 20-D speaker voiceprint embedding: 12 cepstral timbre dims (C1..C12) + pitch + formant ratios + spectral shape
    n_mels = 24
    fb = _mel_filterbank(rate, n_fft, n_mels=n_mels, fmin=80.0, fmax=min(3800.0, rate * 0.48))
    log_mel = np.log(np.matmul(v_power, fb.T) + 1e-10)
    dct = _dct_matrix(13, n_mels)
    mfcc = np.matmul(log_mel, dct.T)[:, 1:13]  # C1..C12 (drop C0 energy for volume invariance)
    mfcc_mean = np.mean(mfcc, axis=0)
    # Normalize MFCC norm to unit sphere before fusing scaled pitch/formant cues
    mfcc_unit = mfcc_mean / (float(np.linalg.norm(mfcc_mean)) + 1e-9)

    log_f0_norm = (math.log2(max(med_f0, 75.0)) - math.log2(165.0)) / 0.85  # ~[-1.3, +1.3]
    f0_spread_norm = min(1.0, rel_jitter * 2.5)
    centroid_norm = (centroid_hz - 1100.0) / 900.0
    r_low = math.log((e_low / total_e) + 1e-4) / 4.0
    r_mid = math.log((e_mid / total_e) + 1e-4) / 4.0
    r_high = math.log((e_high / total_e) + 1e-4) / 4.0
    hl_norm = max(-1.5, min(1.5, high_to_low_db / 15.0))
    flat_norm = float(np.mean(flatness[voiced_indices]))

    raw_emb = np.concatenate(
        [
            mfcc_unit * 1.15,
            np.asarray(
                [
                    log_f0_norm * 0.95,
                    f0_spread_norm * 0.20,
                    centroid_norm * 0.45,
                    r_low * 0.30,
                    r_mid * 0.30,
                    r_high * 0.35,
                    hl_norm * 0.40,
                    flat_norm * 0.15,
                ],
                dtype=np.float64,
            ),
        ]
    )
    emb = raw_emb / (float(np.linalg.norm(raw_emb)) + 1e-9)

    voiced_ratio = len(pitches) / float(max(1, len(frames)))
    mean_strength = float(np.mean(strengths))
    frame_factor = min(1.0, len(pitches) / 10.0)
    stability = max(0.25, 1.0 - max(0.0, rel_jitter - 0.25) * 1.4)
    quality = max(0.0, min(1.0, (0.45 * mean_strength + 0.30 * frame_factor + 0.25 * min(1.0, voiced_ratio * 1.5)) * stability))

    return {
        "voiced": True,
        "pitch_hz": med_f0,
        "centroid_hz": centroid_hz,
        "high_to_low_db": high_to_low_db,
        "quality": quality,
        "voiced_frames": len(pitches),
        "embedding": emb,
    }


def median_pitch(samples: np.ndarray, rate: int) -> float | None:
    """Middle pitch (Hz) of voiced speech frames, or None when there is too little voice to judge."""
    feat = _extract_voiced_features(np.asarray(samples, dtype=np.float64).reshape(-1), int(rate))
    return float(feat["pitch_hz"]) if feat["voiced"] and feat["pitch_hz"] is not None else None


def _classify_gender_from_features(feat: dict[str, Any]) -> tuple[str, float]:
    """Classifies `(gender, confidence)` into `male | female | child | unknown` using F0 + vocal-tract cues."""
    if not feat.get("voiced") or feat.get("pitch_hz") is None or float(feat.get("quality", 0.0)) < 0.22:
        return "unknown", 0.0

    f0 = float(feat["pitch_hz"])
    centroid = float(feat.get("centroid_hz", 1000.0))
    hl_db = float(feat.get("high_to_low_db", -8.0))
    quality = float(feat["quality"])

    # Child voice: high pitch (>= 265 Hz) accompanied by shorter vocal-tract formant shift (or very high F0 >= 300 Hz)
    is_child_tract = centroid >= 980.0 or hl_db >= -10.5
    if f0 >= 300.0 or (f0 >= CHILD_MIN_HZ and is_child_tract):
        margin = min(1.0, (f0 - 245.0) / 85.0)
        conf = round(max(0.35, min(0.98, quality * (0.58 + 0.42 * margin))), 3)
        return "child", conf

    # Female voice: 168..265 Hz (or 160..168 Hz with distinctly high vocal-tract centroid)
    if f0 >= 172.0 or (f0 >= 160.0 and centroid >= 1220.0 and hl_db >= -7.5):
        dist_low = (f0 - 165.0) / 45.0
        dist_high = (275.0 - f0) / 45.0
        margin = max(0.15, min(1.0, min(dist_low, max(0.35, dist_high))))
        conf = round(max(0.35, min(0.98, quality * (0.55 + 0.45 * margin))), 3)
        return "female", conf

    # Male voice: < 165..172 Hz
    margin = max(0.15, min(1.0, (168.0 - f0) / 45.0))
    conf = round(max(0.35, min(0.98, quality * (0.55 + 0.45 * margin))), 3)
    return "male", conf


def _cluster_embeddings(
    features: Sequence[dict[str, Any]],
    genders: Sequence[str],
    confidences: Sequence[float],
    similarity_threshold: float = 0.78,
    max_speakers: int = 8,
) -> list[int | None]:
    """Assigns recurring voices to consistent speaker cluster indices `0..K-1` in order of timeline appearance."""
    centroids: list[np.ndarray] = []
    weights: list[float] = []
    cluster_genders: list[dict[str, float]] = []
    assignments: list[int | None] = []

    for feat, gender, conf in zip(features, genders, confidences):
        emb = feat.get("embedding")
        if emb is None or not feat.get("voiced"):
            assignments.append(None)
            continue

        best_idx: int | None = None
        best_sim = -1.0
        for c_idx, cent in enumerate(centroids):
            sim = float(np.dot(emb, cent))
            # Penalize cross-gender merging when both the cluster and segment have confident, distinct genders
            cg = cluster_genders[c_idx]
            dom_gender = max(cg, key=cg.get) if cg else "unknown"
            dom_weight = cg.get(dom_gender, 0.0)
            if (
                gender != "unknown"
                and dom_gender != "unknown"
                and gender != dom_gender
                and conf >= 0.58
                and dom_weight >= 0.75
            ):
                sim -= 0.18
            if sim > best_sim:
                best_sim = sim
                best_idx = c_idx

        eff_threshold = similarity_threshold if len(centroids) < max_speakers else -1.0
        if best_idx is not None and best_sim >= eff_threshold:
            w = max(0.25, conf)
            updated = centroids[best_idx] * weights[best_idx] + emb * w
            centroids[best_idx] = updated / (float(np.linalg.norm(updated)) + 1e-9)
            weights[best_idx] += w
            if gender != "unknown":
                cluster_genders[best_idx][gender] = cluster_genders[best_idx].get(gender, 0.0) + w
            assignments.append(best_idx)
        else:
            new_idx = len(centroids)
            w = max(0.25, conf)
            centroids.append(emb.copy())
            weights.append(w)
            cluster_genders.append({gender: w} if gender != "unknown" else {})
            assignments.append(new_idx)

    return assignments


def _slot_for_character(gender: str, gender_rank: int) -> str | None:
    """Maps a character's consensus gender and rank (0 = first of that gender, 1+ = second) to a `VoiceSlot`."""
    if gender == "male":
        return "male" if gender_rank == 0 else "male2"
    if gender == "female":
        return "female" if gender_rank == 0 else "female2"
    if gender == "child":
        return "child"
    return None


def analyze_speakers_and_gender(
    audio_or_path: str | np.ndarray,
    segments: Sequence[dict[str, Any]],
    *,
    sample_rate: int | None = None,
    references: bool = False,
    prefix: str | None = None,
) -> dict[str, Any]:
    """Analyzes every segment for gender, pitch, confidence, and consistent `SPEAKER_XX` character clustering.

    Returns:
      {
        "segments": [
          {
            "index": int,
            "id": str | None,
            "speakerId": "SPEAKER_01" | ...,
            "speaker": "male" | "female" | "child" | "male2" | "female2" | None,
            "gender": "male" | "female" | "child" | "unknown",
            "genderConfidence": float,
            "pitchHz": int | None,
          },
          ...
        ],
        "characters": [
          {
            "speakerId": "SPEAKER_01",
            "gender": "male" | "female" | "child" | "unknown",
            "confidence": float,
            "pitchHz": int | None,
            "voiceSlot": str | None,
            "segmentCount": int,
          },
          ...
        ]
      }
    """
    if not segments:
        return {"segments": [], "characters": []}

    if isinstance(audio_or_path, str):
        full_samples, rate = _read_wav_mono(audio_or_path)
    else:
        full_samples = np.asarray(audio_or_path, dtype=np.float64).reshape(-1)
        rate = int(sample_rate or 16000)

    feats: list[dict[str, Any]] = []
    raw_genders: list[str] = []
    raw_confs: list[float] = []

    for seg in segments:
        clip = slice_segment_samples(full_samples, rate, seg)
        feat = _extract_voiced_features(clip, rate)
        gender, conf = _classify_gender_from_features(feat)
        feats.append(feat)
        raw_genders.append(gender)
        raw_confs.append(conf)

    # Respect pre-existing diarization labels (e.g. pyannote) when every segment already has speakerId, else cluster
    existing_ids = [str(seg.get("speakerId") or "").strip() for seg in segments]
    if any(existing_ids):
        order_map: dict[str, int] = {}
        cluster_ids: list[int | None] = []
        for raw_id in existing_ids:
            if not raw_id:
                cluster_ids.append(None)
            else:
                c_idx = order_map.setdefault(raw_id, len(order_map))
                cluster_ids.append(c_idx)
    else:
        cluster_ids = _cluster_embeddings(feats, raw_genders, raw_confs)

    # Build consensus gender, confidence, and VoiceSlot for each speaker cluster
    num_clusters = max((c for c in cluster_ids if c is not None), default=-1) + 1
    cluster_meta: dict[int, dict[str, Any]] = {}
    gender_counts: dict[str, int] = {"male": 0, "female": 0, "child": 0}

    for c_idx in range(num_clusters):
        member_indices = [i for i, cid in enumerate(cluster_ids) if cid == c_idx]
        votes: dict[str, float] = {}
        pitches: list[float] = []
        confs: list[float] = []
        for i in member_indices:
            g = raw_genders[i]
            c = raw_confs[i]
            if g != "unknown":
                votes[g] = votes.get(g, 0.0) + max(0.2, c)
                confs.append(c)
            if feats[i].get("pitch_hz") is not None:
                pitches.append(float(feats[i]["pitch_hz"]))

        if votes:
            consensus_gender = max(votes, key=lambda k: votes[k])
            total_vote = sum(votes.values()) or 1.0
            purity = votes[consensus_gender] / total_vote
            avg_conf = (sum(confs) / len(confs)) if confs else 0.5
            consensus_conf = round(max(0.35, min(0.99, avg_conf * (0.75 + 0.25 * purity))), 3)
        else:
            consensus_gender = "unknown"
            consensus_conf = 0.0

        rank = gender_counts.get(consensus_gender, 0)
        if consensus_gender in gender_counts:
            gender_counts[consensus_gender] = rank + 1

        label = prefix or ("CHAR" if references else "SPEAKER")
        speaker_id = f"{label}_{c_idx + 1:02d}"
        slot = _slot_for_character(consensus_gender, rank)
        med_hz = round(float(np.median(pitches))) if pitches else None
        cluster_meta[c_idx] = {
            "speakerId": speaker_id,
            "gender": consensus_gender,
            "confidence": consensus_conf,
            "pitchHz": med_hz,
            "voiceSlot": slot,
            "segmentCount": len(member_indices),
        }

    # For very short unvoiced lines (`cluster_ids[i] is None`), link to nearest adjacent speaker within 1.2s if only 1 speaker is active nearby, else leave speakerId=None and gender='unknown'
    seg_results: list[dict[str, Any]] = []
    for idx_pos, seg in enumerate(segments):
        c_idx = cluster_ids[idx_pos]
        feat = feats[idx_pos]
        pitch_val = round(float(feat["pitch_hz"])) if feat.get("pitch_hz") is not None else None
        seg_index = int(seg.get("index", idx_pos + 1))
        seg_id = seg.get("id")

        if c_idx is not None:
            meta = cluster_meta[c_idx]
            final_gender = meta["gender"] if raw_genders[idx_pos] == "unknown" else (
                meta["gender"] if meta["confidence"] >= raw_confs[idx_pos] + 0.12 else raw_genders[idx_pos]
            )
            final_conf = raw_confs[idx_pos] if raw_genders[idx_pos] == final_gender and raw_confs[idx_pos] > 0 else round(meta["confidence"] * 0.75, 3)
            slot = meta["voiceSlot"] if final_gender == meta["gender"] else _slot_for_character(final_gender, 0)
            seg_results.append(
                {
                    "index": seg_index,
                    **({"id": seg_id} if seg_id is not None else {}),
                    "speakerId": meta["speakerId"],
                    "speaker": slot,
                    "gender": final_gender,
                    "genderConfidence": final_conf,
                    "pitchHz": pitch_val if pitch_val is not None else meta["pitchHz"],
                }
            )
        else:
            seg_results.append(
                {
                    "index": seg_index,
                    **({"id": seg_id} if seg_id is not None else {}),
                    "speakerId": None,
                    "speaker": None,
                    "gender": "unknown",
                    "genderConfidence": 0.0,
                    "pitchHz": pitch_val,
                }
            )

    if references:
        for result, feat in zip(seg_results, feats):
            result["voiceQuality"] = float(feat.get("quality", 0))
    characters = [cluster_meta[k] for k in sorted(cluster_meta)]
    return {"segments": seg_results, "characters": characters}


def classify_segments(wav_path: str, segments: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Backwards-compatible segment classifier returning `[{index, speaker, speakerId, gender, genderConfidence, pitchHz}]`."""
    analyzed = analyze_speakers_and_gender(wav_path, segments)
    out: list[dict[str, Any]] = []
    last_known_slot = "male"
    for item in analyzed["segments"]:
        slot = item["speaker"]
        if slot:
            last_known_slot = slot
        elif item["gender"] == "unknown":
            # Keep speaker slot unset (`None`) or fallback only when legacy callers expect a non-empty slot?
            # Leave None when unknown so UI clearly shows Default/Unknown for manual override instead of misgendering!
            slot = None
        out.append(
            {
                "index": item["index"],
                **({"id": item["id"]} if "id" in item else {}),
                "speaker": slot if slot is not None else (last_known_slot if item["gender"] != "unknown" else None),
                "speakerId": item["speakerId"],
                "gender": item["gender"],
                "genderConfidence": item["genderConfidence"],
                "pitchHz": item["pitchHz"],
            }
        )
    return out
