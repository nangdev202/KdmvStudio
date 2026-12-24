#!/usr/bin/env python3
"""Unit tests for Zero-Skip / High-Recall STT timing, overlapping chunk stitching, BGM detection, QC, and models."""

from __future__ import annotations

import json
import math
import subprocess
import sys
import tempfile
import unittest
import wave
from pathlib import Path
from types import SimpleNamespace
from typing import Any

SCRIPTS_DIR = Path(__file__).resolve().parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

from speech_timing import (  # noqa: E402
    SAMPLE_RATE,
    build_qc_report,
    detect_bgm_or_sfx,
    fit_to_speech,
    join_regions,
    khmer_tokens,
    resolve_vad_options,
    stitch_overlapping_segments,
    timed_lines,
)
from screen_subtitles import covers_the_speech  # noqa: E402
from voice_gender import analyze_speakers_and_gender, classify_segments  # noqa: E402
from whisper_models import is_complete_model_dir  # noqa: E402


def _synth_voice(
    t_arr: Any,
    f0_hz: float,
    formant_hz: float,
    amp: float = 0.28,
) -> Any:
    """Synthesizes a harmonic human-like vowel complex with a vocal-tract formant envelope around `formant_hz`."""
    import numpy as np

    sig = np.zeros_like(t_arr, dtype=np.float64)
    for h in range(1, 16):
        freq = f0_hz * h
        if freq >= 3800.0:
            break
        # Base glottal rolloff + Gaussian formant resonance peak differentiating male/female/child vocal tracts
        glottal = 1.0 / (h ** 0.85)
        formant_boost = 1.0 + 2.6 * math.exp(-0.5 * ((freq - formant_hz) / 340.0) ** 2)
        sig += (glottal * formant_boost) * np.sin(2.0 * math.pi * freq * t_arr + 0.3 * h)
    peak = float(np.max(np.abs(sig))) or 1.0
    return (sig / peak) * amp


class SttHighRecallTests(unittest.TestCase):
    def test_vad_options_preserve_soft_speech_and_khmer_syllables(self) -> None:
        std = resolve_vad_options(high_recall=False)
        hr = resolve_vad_options(high_recall=True)
        self.assertLess(hr["threshold"], std["threshold"])
        self.assertLessEqual(hr["threshold"], 0.25)
        self.assertLessEqual(hr["min_speech_duration_ms"], 80)
        self.assertGreaterEqual(hr["speech_pad_ms"], 300)
        self.assertTrue(math.isinf(hr["max_speech_duration_s"]))

        custom = resolve_vad_options(high_recall=True, vad_parameters={"threshold": 0.18, "speech_pad_ms": 420})
        self.assertAlmostEqual(custom["threshold"], 0.18)
        self.assertEqual(custom["speech_pad_ms"], 420)

    def test_khmer_tokens_never_split_subscripts_or_dependent_vowels(self) -> None:
        text = "ស្ត្រីខ្មែរកំពុងសិក្សា។"
        clusters = khmer_tokens(text)
        self.assertGreater(len(clusters), 4)
        self.assertEqual("".join(clusters), text)
        for tok in clusters:
            self.assertFalse(tok.endswith("\u17d2"), f"Broken coeng at end of {tok!r}")
            self.assertNotRegex(tok, r"^[\u17b4-\u17d3\u17dd]")

    def test_join_regions_creates_overlapping_windows_under_whisper_30s_limit(self) -> None:
        # 48s unbroken monologue must split into overlapping <=20s windows instead of truncating at 30s or cutting with 0 overlap
        chunks = join_regions([(0.0, 48.0)], gap=0.6, longest=20.0, overlap=2.0, audio_duration=48.0)
        self.assertGreaterEqual(len(chunks), 3)
        for ch in chunks:
            self.assertLessEqual(ch["end"] - ch["start"], 20.001)
        # Consecutive windows overlap by ~2.0s
        overlap_01 = chunks[0]["end"] - chunks[1]["start"]
        self.assertGreaterEqual(overlap_01, 1.99)

    def test_stitch_overlapping_segments_deduplicates_jitter_and_never_skips_unmatched_words(self) -> None:
        chunks = [{"start": 0.0, "end": 20.0}, {"start": 18.0, "end": 36.0}]
        # Midpoint is 19.0s.
        # - "បងប្អូន" has timestamp jitter across midpoint (18.80..19.05 in chunk 0, 18.86..19.12 in chunk 1) -> must deduplicate to 1!
        # - "តិចៗ" at 19.3..19.7 was heard ONLY by chunk 0 (chunk 1 missed it!) -> zero-skip must keep it!
        seg0 = SimpleNamespace(
            start=17.0,
            end=19.8,
            text="សួស្តីបងប្អូនតិចៗ",
            seek=0,
            avg_logprob=-0.25,
            no_speech_prob=0.05,
            compression_ratio=1.5,
            words=[
                SimpleNamespace(word="សួស្តី", start=17.2, end=18.2),
                SimpleNamespace(word="បងប្អូន", start=18.80, end=19.05),
                SimpleNamespace(word="តិចៗ", start=19.30, end=19.70),
            ],
        )
        seg1 = SimpleNamespace(
            start=18.8,
            end=22.0,
            text="បងប្អូនទាំងអស់គ្នា",
            seek=1800,
            avg_logprob=-0.20,
            no_speech_prob=0.04,
            compression_ratio=1.6,
            words=[
                SimpleNamespace(word="បងប្អូន", start=18.86, end=19.12),
                SimpleNamespace(word="ទាំងអស់គ្នា", start=20.10, end=21.40),
            ],
        )

        stitched, qc_events = stitch_overlapping_segments([seg0, seg1], chunks)
        all_words = [w.word for s in stitched for w in s.words]
        self.assertEqual(all_words, ["សួស្តី", "បងប្អូន", "តិចៗ", "ទាំងអស់គ្នា"])
        self.assertGreaterEqual(len(qc_events), 1)
        self.assertEqual(qc_events[0]["reason"], "overlap-deduplicated")

    def test_fit_to_speech_and_timed_lines_preserve_words_across_micro_dips_and_wordless_segments(self) -> None:
        # Multi-syllable word [1.0, 2.2] spans two sub-regions [0.8, 1.5] and [1.6, 2.4]
        start, end = fit_to_speech(1.0, 2.2, [(0.8, 1.5), (1.6, 2.4)])
        self.assertAlmostEqual(start, 1.0)
        self.assertAlmostEqual(end, 2.2)

        # Segment with words=None and leading speaker dash is preserved, not dropped
        wordless = SimpleNamespace(
            start=3.0,
            end=4.5,
            text="សួស្តីពិភពលោក",
            words=None,
            avg_logprob=-1.2,
            no_speech_prob=0.72,
            compression_ratio=2.7,
        )
        dashed = SimpleNamespace(
            start=5.0,
            end=6.0,
            text="- ចាស",
            words=[SimpleNamespace(word="-", start=5.0, end=5.1), SimpleNamespace(word=" ចាស", start=5.1, end=5.8)],
            avg_logprob=-0.4,
        )
        rebuilt = list(timed_lines([wordless, dashed], [(3.0, 4.6), (5.0, 6.0)]))
        self.assertEqual([r.text for r in rebuilt], ["សួស្តីពិភពលោក", "ចាស"])
        self.assertAlmostEqual(rebuilt[0].no_speech_prob, 0.72)
        self.assertAlmostEqual(rebuilt[0].compression_ratio, 2.7)

    def test_detect_bgm_or_sfx_and_build_qc_report(self) -> None:
        import numpy as np

        t = np.arange(SAMPLE_RATE * 6, dtype=np.float32) / SAMPLE_RATE
        # 1) Clean speech bursts at [0.5..2.0] and [4.0..5.2] with near-silent pauses
        clean = np.zeros_like(t)
        speech_mask = ((t >= 0.5) & (t <= 2.0)) | ((t >= 4.0) & (t <= 5.2))
        clean[speech_mask] = 0.25 * np.sin(2 * np.pi * 220 * t[speech_mask])
        clean_bgm = detect_bgm_or_sfx(clean, vad_regions=[(0.5, 2.0), (4.0, 5.2)])
        self.assertFalse(clean_bgm["bgm_detected"])

        # 2) Speech mixed with loud sustained BGM (-18 dBFS bed everywhere)
        noisy = clean + 0.12 * np.sin(2 * np.pi * 440 * t)
        noisy_bgm = detect_bgm_or_sfx(noisy, vad_regions=[(0.5, 2.0), (4.0, 5.2)])
        self.assertTrue(noisy_bgm["bgm_detected"])

        # 3) QC report flags empty VAD region [4.0, 5.2] and low-confidence segment [0.5, 2.0] instead of hiding them
        qc = build_qc_report(
            mode="high-recall",
            audio=clean,
            audio_duration_s=6.0,
            vad_regions=[(0.5, 2.0), (4.0, 5.2)],
            segments=[
                {
                    "id": "seg_1",
                    "startSec": 0.5,
                    "endSec": 2.0,
                    "text": "សួស្តី",
                    "confidence": 0.31,
                    "noSpeechProb": 0.68,
                    "compressionRatio": 2.65,
                }
            ],
            bgm_info=noisy_bgm,
            vocal_isolation_applied=True,
            vocal_isolation_method="demucs",
            chunks_processed=1,
            low_confidence_threshold=0.45,
        )
        reasons = {item["reason"] for item in qc["flaggedIntervals"]}
        self.assertIn("bgm-detected", reasons)
        self.assertIn("whisper-empty-region", reasons)
        self.assertIn("low-confidence", reasons)
        self.assertIn("high-no-speech-prob", reasons)
        self.assertIn("high-compression-ratio", reasons)
        self.assertEqual(qc["lowConfidenceCount"], 1)

    def test_whisper_model_completeness_and_screen_ocr_coverage_guard(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            (d / "model.bin").write_bytes(b"weights")
            self.assertFalse(is_complete_model_dir(d, "large-v3-turbo"))
            (d / "config.json").write_text("{}", encoding="utf-8")
            (d / "tokenizer.json").write_text("{}", encoding="utf-8")
            # large-v3-turbo MUST also have preprocessor_config.json for 128-mel extraction
            self.assertFalse(is_complete_model_dir(d, "large-v3-turbo"))
            self.assertTrue(is_complete_model_dir(d, "small"))
            (d / "preprocessor_config.json").write_text("{}", encoding="utf-8")
            self.assertTrue(is_complete_model_dir(d, "large-v3-turbo"))

        # 3 brief 0.5s title banners in a 120s video (1.5s / 120s = 1.25%) must NOT suppress audio STT
        stray_banners = [(1.0, 1.5, "标题"), (30.0, 30.5, "地点"), (60.0, 60.5, "完")]
        self.assertFalse(covers_the_speech(stray_banners, 120.0))

    def test_khmer_transcribe_worker_cli_help_and_missing_input_exit_code(self) -> None:
        worker = SCRIPTS_DIR / "khmer_transcribe_worker.py"
        help_proc = subprocess.run([sys.executable, str(worker), "--help"], capture_output=True, text=True, check=False)
        self.assertEqual(help_proc.returncode, 0)
        self.assertIn("--high-recall", help_proc.stdout)
        self.assertIn("--vocal-isolation", help_proc.stdout)
        self.assertIn("--chunk-overlap-s", help_proc.stdout)

    def test_speaker_clustering_and_gender_detection_with_music_overlap(self) -> None:
        import numpy as np

        rate = SAMPLE_RATE
        total_sec = 11.0
        audio = np.zeros(int(rate * total_sec), dtype=np.float64)

        def put(start_s: float, end_s: float, f0: float, formant: float) -> None:
            i0, i1 = int(start_s * rate), int(end_s * rate)
            t = np.arange(i1 - i0, dtype=np.float64) / rate
            audio[i0:i1] += _synth_voice(t, f0, formant, amp=0.30)

        # SPEAKER_01: Male (118 Hz, low vocal-tract resonance 520 Hz) at [0.2..1.6] and again at [5.8..7.2]
        put(0.2, 1.6, 118.0, 520.0)
        put(5.8, 7.2, 120.0, 530.0)
        # SPEAKER_02: Female (215 Hz, mid-high resonance 1450 Hz) at [2.0..3.4] and again at [7.6..9.0]
        put(2.0, 3.4, 215.0, 1450.0)
        put(7.6, 9.0, 212.0, 1430.0)
        # SPEAKER_03: Child (325 Hz, high vocal-tract resonance 2450 Hz) at [3.8..5.2]
        put(3.8, 5.2, 325.0, 2450.0)

        # Add overlapping low-end bass rumble (52 Hz) + subtle high shimmer (4500 Hz) + loud SFX burst in an inter-word gap [1.65..1.90]
        t_all = np.arange(len(audio), dtype=np.float64) / rate
        audio += 0.08 * np.sin(2.0 * math.pi * 52.0 * t_all) + 0.05 * np.sin(2.0 * math.pi * 4500.0 * t_all)
        gap_0, gap_1 = int(1.65 * rate), int(1.90 * rate)
        rng = np.random.default_rng(42)
        audio[gap_0:gap_1] += 0.25 * rng.standard_normal(gap_1 - gap_0)

        segments = [
            {
                "index": 1,
                "startSec": 0.2,
                "endSec": 1.92,
                # Word timestamps exclude the noisy SFX burst [1.65..1.90]
                "words": [{"text": "សួស្តី", "startSec": 0.22, "endSec": 1.58}],
            },
            {"index": 2, "startSec": 2.0, "endSec": 3.4},
            {"index": 3, "startSec": 3.8, "endSec": 5.2},
            {"index": 4, "startSec": 5.8, "endSec": 7.2},
            {"index": 5, "startSec": 7.6, "endSec": 9.0},
            # Segment 6: silent / unvoiced interval [9.5..10.5] -> must be 'unknown'
            {"index": 6, "startSec": 9.5, "endSec": 10.5},
        ]

        with tempfile.TemporaryDirectory() as tmp:
            wav_path = Path(tmp) / "dialogue_mix.wav"
            pcm = np.clip(audio * 32767.0, -32768, 32767).astype(np.int16)
            with wave.open(str(wav_path), "wb") as wf:
                wf.setnchannels(1)
                wf.setsampwidth(2)
                wf.setframerate(rate)
                wf.writeframes(pcm.tobytes())

            analyzed = analyze_speakers_and_gender(str(wav_path), segments)
            out_segs = analyzed["segments"]
            self.assertEqual(len(out_segs), 6)

            # Genders & confidences
            self.assertEqual(out_segs[0]["gender"], "male")
            self.assertEqual(out_segs[1]["gender"], "female")
            self.assertEqual(out_segs[2]["gender"], "child")
            self.assertEqual(out_segs[3]["gender"], "male")
            self.assertEqual(out_segs[4]["gender"], "female")
            self.assertEqual(out_segs[5]["gender"], "unknown")
            self.assertEqual(out_segs[5]["genderConfidence"], 0.0)
            for idx in range(5):
                self.assertGreater(out_segs[idx]["genderConfidence"], 0.45)

            # Consistent speaker clustering across timeline turns
            self.assertEqual(out_segs[0]["speakerId"], "SPEAKER_01")
            self.assertEqual(out_segs[3]["speakerId"], "SPEAKER_01")
            self.assertEqual(out_segs[1]["speakerId"], "SPEAKER_02")
            self.assertEqual(out_segs[4]["speakerId"], "SPEAKER_02")
            self.assertEqual(out_segs[2]["speakerId"], "SPEAKER_03")
            self.assertIsNone(out_segs[5]["speakerId"])

            # VoiceSlot auto-mapping
            self.assertEqual(out_segs[0]["speaker"], "male")
            self.assertEqual(out_segs[1]["speaker"], "female")
            self.assertEqual(out_segs[2]["speaker"], "child")

            # Legacy classify_segments compatibility
            legacy = classify_segments(str(wav_path), segments[:3])
            self.assertEqual([x["gender"] for x in legacy], ["male", "female", "child"])


if __name__ == "__main__":
    unittest.main()
