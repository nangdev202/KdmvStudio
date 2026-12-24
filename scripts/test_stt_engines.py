"""Unit tests for the fallback engines and the second pass. No model or network is used."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

import numpy as np  # noqa: E402

from stt_engines import Engine, fallback_engines, second_pass, uncovered_speech  # noqa: E402


def engine(name, answer, cloud=False):
    def run(_samples, _language):
        if isinstance(answer, Exception):
            raise answer
        return answer

    return Engine(name, run, cloud)


AUDIO = (np.sin(np.arange(16000 * 10) / 8) * 0.2).astype(np.float32)


def line(start, end, text, confidence=0.9):
    return {"id": text, "startSec": start, "endSec": end, "text": text, "words": [], "confidence": confidence}


def run(segments, regions, engines, **extra):
    return second_pass(AUDIO, segments, regions, engines, language="km", primary="faster-whisper:test", **extra)


class SecondPass(unittest.TestCase):
    def test_uncovered_speech_ignores_padding_sized_edges(self):
        self.assertEqual(uncovered_speech([(0.0, 6.0)], [line(0.3, 2.0, "a"), line(3.5, 5.7, "b")]), [(2.0, 3.5)])

    def test_gap_is_filled_and_recorded_without_moving_other_lines(self):
        segments, records, _ = run([line(0, 2, "a")], [(0.0, 2.0), (4.0, 6.0)], [engine("local", ("សួស្តី", 0.8))])
        self.assertEqual([(s["startSec"], s["endSec"]) for s in segments], [(0, 2), (4.0, 6.0)])
        self.assertEqual(records[1]["engine"], "local")
        self.assertTrue(records[1]["gap"] and records[1]["fallbackReason"])
        self.assertEqual(records[0]["engine"], "faster-whisper:test")

    def test_failing_engine_hands_over_to_the_next(self):
        engines = [engine("local", ("", None)), engine("broken", OSError("secret")), engine("gemini:x", ("ok", None), True)]
        segments, records, problems = run([], [(1.0, 3.0)], engines)
        self.assertEqual(records[0]["engine"], "gemini:x")
        self.assertTrue(segments[0]["lowConfidence"])
        self.assertEqual(problems, ["broken failed: OSError"])

    def test_unreadable_speech_is_reported_not_invented(self):
        segments, records, _ = run([], [(1.0, 3.0)], [engine("local", ("", None))])
        self.assertEqual(segments, [])
        self.assertIsNone(records[0]["engine"])
        self.assertTrue(records[0]["gap"])

    def test_doubtful_line_keeps_timing_and_only_a_surer_local_reading_replaces_it(self):
        kept, _, _ = run([line(1, 3, "old", 0.3)], [(1.0, 3.0)], [engine("local", ("worse", 0.2))])
        self.assertEqual(kept[0]["text"], "old")
        better, records, _ = run([line(1, 3, "old", 0.3)], [(1.0, 3.0)], [engine("local", ("new", 0.7))])
        self.assertEqual((better[0]["text"], better[0]["startSec"], better[0]["endSec"]), ("new", 1, 3))
        self.assertEqual(records[0]["previousText"], "old")

    def test_invented_text_is_recorded_but_not_captioned(self):
        for answer in ("中文字幕志愿者 李宗盛", "好"):
            segments, records, _ = run([], [(0.0, 8.0)], [engine("local", (answer, 0.5))])
            self.assertEqual(segments, [])
            self.assertIn(answer, records[0]["fallbackReason"])

    def test_credit_from_the_first_pass_is_kept_and_flagged(self):
        segments, records, _ = run([line(1, 3, "中文字幕志愿者")], [(1.0, 3.0)], [])
        self.assertEqual(len(segments), 1)
        self.assertTrue(records[0]["suspect"] and segments[0]["lowConfidence"])

    def test_new_line_takes_the_time_of_its_words(self):
        segments, _, _ = run([], [(2.0, 8.0)], [engine("local", ("hello there", 0.8, (1.0, 2.5)))])
        self.assertEqual((segments[0]["startSec"], segments[0]["endSec"]), (2.8, 4.3))

    def test_speech_past_a_line_is_marked_clipped(self):
        _, records, _ = run([line(1, 2, "a")], [(1.0, 4.0)], [engine("local", ("", None))])
        self.assertTrue(records[0]["clipped"])


class Chunks(unittest.TestCase):
    def test_overlapping_chunks_are_decoded_in_separate_groups(self):
        from translator_worker import non_overlapping_groups

        chunks = [{"start": 0, "end": 20}, {"start": 18, "end": 38}, {"start": 36, "end": 50}]
        self.assertEqual(non_overlapping_groups(chunks), [[chunks[0], chunks[2]], [chunks[1]]])


class Credits(unittest.TestCase):
    def test_sign_offs_are_recognised_and_ordinary_lines_are_not(self):
        from stt_engines import is_credit

        self.assertTrue(is_credit("感谢观看") and is_credit("中文字幕志愿者"))
        self.assertFalse(is_credit("奇怪了人怎么不见呢"))


class Engines(unittest.TestCase):
    def test_online_engines_only_when_configured(self):
        self.assertEqual([e.name for e in fallback_engines("tiny", env={})], ["faster-whisper:tiny"])
        cloud = json.dumps([{"provider": "gemini", "key": "k", "model": "m"}, {"provider": "openai", "key": "", "model": "n"}])
        self.assertEqual([e.name for e in fallback_engines(None, env={"KDMV_STT_CLOUD": cloud})], ["gemini:m"])

    def test_whisper_cpp_runs_the_configured_program(self):
        with tempfile.TemporaryDirectory() as folder:
            program = Path(folder) / "fake_cli.py"
            program.write_text(
                "import json, sys\n"
                "out = sys.argv[sys.argv.index('-of') + 1]\n"
                "open(out + '.json', 'w', encoding='utf-8').write(json.dumps({'transcription': [{'text': ' hi'}]}))\n",
                encoding="utf-8",
            )
            model = Path(folder) / "ggml-test.bin"
            model.write_bytes(b"x")
            env = {"KDMV_WHISPER_CPP_BIN": str(program), "KDMV_WHISPER_CPP_MODEL": os.fspath(model)}
            cpp = fallback_engines(None, env=env)[0]
            self.assertEqual(cpp.run(AUDIO[:16000], "en"), ("hi", None))


if __name__ == "__main__":
    unittest.main()
