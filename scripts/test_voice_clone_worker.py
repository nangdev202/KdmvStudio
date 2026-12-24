"""The local voice engines behind one interface."""
import shutil
import tempfile
import unittest
import wave
from pathlib import Path
from unittest import mock

import voice_clone_worker as worker


class Fake(worker.Adapter):
    def __init__(self, name, problem=None, languages=None):
        self.id, self.problem, self.languages = name, problem, languages

    def check(self, request):
        return self.problem

    def synthesize(self, request):
        with wave.open(request["out"], "wb") as wav:
            wav.setparams((1, 2, 16000, 0, "NONE", ""))
            wav.writeframes(b"\0\0" * 16000)
        return f"{self.id}-model"


class VoiceCloneWorker(unittest.TestCase):
    def setUp(self):
        self.folder = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.folder, True)
        clip = self.folder / "a.wav"
        clip.write_bytes(b"x")
        self.request = {"characterId": "CHAR_01", "gender": "male", "referenceClips": [str(clip)],
                        "text": "សួស្តី", "out": str(self.folder / "out.wav")}

    def run_with(self, adapters, **change):
        with mock.patch.object(worker, "ADAPTERS", adapters):
            return worker.handle({**self.request, **change})

    def test_auto_takes_the_first_engine_that_can_speak_the_language(self):
        result = self.run_with([Fake("english", languages={"en"}), Fake("missing", "not installed"), Fake("ready")])
        self.assertEqual((result["ok"], result["engine"], result["modelId"], result["durationSec"]), (True, "ready", "ready-model", 1.0))

    def test_says_what_to_set_up_when_no_engine_can_run(self):
        result = self.run_with([Fake("a", "Install A."), Fake("b", "Install B.")])
        self.assertEqual((result["ok"], result["errorCode"]), (False, "MODEL_MISSING"))
        self.assertIn("Install A.", result["error"])
        self.assertIn("Install B.", result["error"])

    def test_refuses_missing_clips_and_unknown_engines(self):
        self.assertIn("reference clips are missing", self.run_with([Fake("a")], referenceClips=["gone.wav"])["error"])
        self.assertIn("Unknown voice engine", self.run_with([Fake("a")], engine="other")["error"])

    def test_engines_without_khmer_say_so(self):
        for engine in (worker.XttsAdapter(), worker.GptSoVitsAdapter()):
            self.assertIn("cannot speak 'km'", str(engine.refusal(self.request)))

    def test_reports_every_engine_and_its_setup(self):
        with mock.patch.object(worker, "_installed", lambda _module: False), \
                mock.patch.object(worker.urllib.request, "urlopen", side_effect=OSError):
            report = {e["id"]: e for e in worker.capabilities()}
        self.assertEqual(set(report), {"voxcpm2", "rvc", "gpt-sovits", "xtts"})
        self.assertTrue(all(not e["ready"] and e["problem"] for e in report.values()))

    def test_rvc_needs_a_model_for_that_character(self):
        with mock.patch.object(worker, "_installed", lambda _module: True):
            self.assertIn("No RVC model for CHAR_01", worker.RvcAdapter().check({**self.request, "rvcModelsDir": str(self.folder)}))
            (self.folder / "CHAR_01.pth").write_bytes(b"x")
            self.assertIsNone(worker.RvcAdapter().check({**self.request, "rvcModelsDir": str(self.folder)}))


if __name__ == "__main__":
    unittest.main()
