"""Which lines each character's voice is copied from."""
import json
import shutil
import tempfile
import unittest
import wave
from pathlib import Path

import numpy as np

from character_voices import CLIP_RATE, TARGET_SECONDS, build_character_voices, voice_from_clips

RATE = 16000


def tone(seconds: float, hz: float) -> np.ndarray:
    """Speech-like: bursts of a tone with short quiet gaps."""
    t = np.arange(int(seconds * RATE)) / RATE
    return 0.3 * np.sin(2 * np.pi * hz * t) * ((t % 0.3) < 0.22)


def save(path: Path, samples: np.ndarray) -> None:
    with wave.open(str(path), "wb") as wav:
        wav.setparams((1, 2, RATE, 0, "NONE", ""))
        wav.writeframes((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())


def line(speaker: str, start: float, end: float) -> dict:
    return {"speakerId": speaker, "startSec": start, "endSec": end}


@unittest.skipUnless(shutil.which("ffmpeg"), "needs FFmpeg")
class BuildCharacterVoices(unittest.TestCase):
    def build(self, segments, voice, music=None, quality=1.0):
        folder = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, folder, True)
        save(folder / "vocals.wav", voice)
        bed = None
        if music is not None:
            save(folder / "music.wav", music)
            bed = str(folder / "music.wav")
        made = build_character_voices(segments, str(folder / "vocals.wav"), folder / "out",
                                      shutil.which("ffmpeg"), bed, lambda _s, _r: quality)
        return made, folder / "out"

    def test_writes_clips_a_joined_voice_and_a_manifest(self):
        made, out = self.build([line("CHAR_01", 0, 3), line("CHAR_02", 3.5, 6.5), line("CHAR_01", 7, 9)], tone(10, 180))
        self.assertEqual([v["speakerId"] for v in made["voices"]], ["CHAR_01", "CHAR_02"])
        first = made["voices"][0]
        self.assertEqual(len(first["references"]), 2)
        self.assertEqual(first["spans"], [[0, 3], [7, 9]])
        with wave.open(first["refWav"], "rb") as wav:
            self.assertEqual((wav.getframerate(), wav.getnchannels(), wav.getsampwidth()), (CLIP_RATE, 1, 2))
            samples = np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2") / 32768
        self.assertLessEqual(float(np.max(np.abs(samples))), 0.9)
        manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["sampleRate"], CLIP_RATE)
        self.assertEqual(len(manifest["characters"]), 2)

    def test_leaves_out_overlapping_and_clipped_lines(self):
        voice = tone(20, 180)
        voice[8 * RATE:11 * RATE] = np.sign(voice[8 * RATE:11 * RATE])
        made, _ = self.build([line("CHAR_01", 0, 4), line("CHAR_02", 3, 7), line("CHAR_03", 8, 11)], voice)
        self.assertEqual(made["voices"], [])
        self.assertEqual(made["reasons"], {"CHAR_01": "overlap", "CHAR_02": "overlap", "CHAR_03": "clipped peaks"})

    def test_leaves_out_lines_the_music_leaks_into(self):
        voice = tone(6, 180)
        made, _ = self.build([line("CHAR_01", 0, 4)], voice, music=voice * 0.8)
        self.assertEqual(made["reasons"], {"CHAR_01": "music bleed"})

    def test_keeps_no_more_than_a_voice_model_needs(self):
        made, _ = self.build([line("CHAR_01", i * 7, i * 7 + 6) for i in range(5)], tone(36, 180))
        self.assertLessEqual(made["voices"][0]["seconds"], TARGET_SECONDS + 0.5)

    def test_a_song_gets_no_khmer_voice_in_the_mix(self):
        from translator_worker import voiced_clips

        here = str(Path(__file__))
        spoken = {"startSec": 1, "audioPath": here}
        sung = [{"startSec": 2, "audioPath": here, "singing": True}, {"startSec": 3, "audioPath": here, "originalText": "\u266a la"}]
        self.assertEqual(voiced_clips([spoken, *sung]), [(1.0, here)])

    def test_never_copies_a_voice_from_singing(self):
        sung = {**line("CHAR_01", 0, 4), "singing": True}
        noted = {**line("CHAR_02", 5, 9), "originalText": "\u266a la la"}
        made, _ = self.build([sung, noted], tone(10, 180))
        self.assertEqual(made["reasons"], {"CHAR_01": "singing", "CHAR_02": "singing"})

    def test_measures_clips_and_rebuilds_from_the_ones_kept(self):
        made, out = self.build([line("CHAR_01", i * 7, i * 7 + 6) for i in range(5)], tone(36, 180))
        voice = made["voices"][0]
        self.assertTrue(voice["spare"])
        self.assertEqual(sorted(voice["clips"][0]), ["durationSec", "path", "score", "snrDb", "startSec"])
        again = voice_from_clips([voice["spare"][0]["path"]], "CHAR_01", out / "chosen", shutil.which("ffmpeg"))
        self.assertEqual(again["sampleRate"], CLIP_RATE)
        self.assertGreater(again["clips"][0]["durationSec"], 2)
        self.assertGreater(again["clips"][0]["snrDb"], 12)
        with self.assertRaises(ValueError):
            voice_from_clips([], "CHAR_01", out / "chosen", shutil.which("ffmpeg"))

    def test_skips_a_character_with_too_little_speech(self):
        made, _ = self.build([line("CHAR_01", 0, 1.2)], tone(3, 180))
        self.assertEqual(made["skipped"], ["CHAR_01"])


if __name__ == "__main__":
    unittest.main()
