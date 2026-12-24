#!/usr/bin/env python3
"""Local voice cloning behind one interface: VoxCPM2, GPT-SoVITS, XTTS and RVC.

A request names a character, its reference clips, the words and where to write the WAV:

    {"characterId": "CHAR_01", "gender": "male", "referenceClips": ["a.wav"], "text": "...",
     "transcript": "", "language": "km", "out": "line.wav", "engine": "auto"}

Each engine first says whether it can run here. Nothing is downloaded or installed for the user.
"""
from __future__ import annotations

import argparse
import contextlib
import importlib.util
import json
import os
import sys
import tempfile
import urllib.error
import urllib.request
import wave
from pathlib import Path
from typing import Any

GPT_SOVITS_URL = "http://127.0.0.1:9880"
XTTS_MODEL = "tts_models/multilingual/multi-dataset/xtts_v2"
XTTS_LANGUAGES = {"en", "es", "fr", "de", "it", "pt", "pl", "tr", "ru", "nl", "cs", "ar", "zh", "ja", "hu", "ko", "hi"}
GPT_SOVITS_LANGUAGES = {"zh", "en", "ja", "ko", "yue"}


class CloneError(Exception):
    def __init__(self, message: str, code: str = "WORKER_CRASHED"):
        super().__init__(message)
        self.code = code


def _installed(module: str) -> bool:
    return importlib.util.find_spec(module) is not None


def _seconds(path: str) -> float | None:
    try:
        with wave.open(path, "rb") as wav:
            return wav.getnframes() / float(wav.getframerate())
    except (OSError, EOFError, wave.Error):
        return None


class Adapter:
    id = ""
    #: None means any language.
    languages: set[str] | None = None
    needs_reference = True

    def check(self, request: dict[str, Any]) -> str | None:
        """What is missing before this engine can run, or None when it is ready."""
        raise NotImplementedError

    def synthesize(self, request: dict[str, Any]) -> str:
        """Writes request['out'] and returns the id of the model used."""
        raise NotImplementedError

    def refusal(self, request: dict[str, Any]) -> CloneError | None:
        language = str(request.get("language") or "km").lower().split("-")[0]
        if self.languages is not None and language not in self.languages:
            return CloneError(f"{self.id} cannot speak '{language}'. For Khmer use VoxCPM2, or RVC.", "MODEL_MISSING")
        problem = self.check(request)
        return CloneError(problem, "MODEL_MISSING") if problem else None


class VoxCpmAdapter(Adapter):
    id = "voxcpm2"

    def check(self, request):
        if _installed("voxcpm") and _installed("torch"):
            return None
        return "VoxCPM2 is not installed in this Python. Run `pip install voxcpm` there, or set the VoxCPM2 Python path on the Translate page."

    def synthesize(self, request):
        from tts_worker import synthesize_voxcpm2

        clips = request.get("referenceClips") or []
        profile: dict[str, Any] = {"mode": "clone", "referenceAudioPath": clips[0]} if clips else {
            "mode": "design", "designPrompt": f"A {request.get('gender') or 'clear'} voice"}
        if request.get("transcript"):
            profile["referenceTranscript"] = request["transcript"]
        result = synthesize_voxcpm2({
            "text": request["text"], "out": request["out"], "voiceProfile": profile,
            "modelPath": request.get("modelPath"), "generation": request.get("generation"),
        })
        if not result.get("ok"):
            raise CloneError(str(result.get("error")), str(result.get("errorCode") or "WORKER_CRASHED"))
        return str(request.get("modelPath") or "openbmb/VoxCPM2")


class GptSoVitsAdapter(Adapter):
    """Talks to a GPT-SoVITS `api_v2.py` server the user started."""

    id = "gpt-sovits"
    languages = GPT_SOVITS_LANGUAGES

    @staticmethod
    def url(request) -> str:
        return str(request.get("gptSovitsUrl") or os.environ.get("KDMV_GPT_SOVITS_URL") or GPT_SOVITS_URL).rstrip("/")

    @staticmethod
    def reference(request) -> str | None:
        # the server copies best from a clip of 3 to 10 seconds
        for clip in request.get("referenceClips") or []:
            length = _seconds(clip)
            if length is None or 3 <= length <= 10:
                return clip
        return None

    def check(self, request):
        url = self.url(request)
        try:
            urllib.request.urlopen(f"{url}/control", timeout=3).close()
        except urllib.error.HTTPError:
            pass  # it answered, so it is running
        except (OSError, ValueError):
            return f"No GPT-SoVITS server answers at {url}. Start it with `python api_v2.py` in the GPT-SoVITS folder, or set its address in Settings."
        if request.get("text") and not self.reference(request):
            return "GPT-SoVITS needs a reference clip of 3 to 10 seconds, and this character has none."
        return None

    def synthesize(self, request):
        language = str(request.get("language")).split("-")[0]
        body = {
            "text": request["text"], "text_lang": language, "ref_audio_path": str(Path(self.reference(request)).resolve()),
            "prompt_lang": language, "prompt_text": str(request.get("transcript") or ""), "media_type": "wav",
        }
        call = urllib.request.Request(f"{self.url(request)}/tts", json.dumps(body).encode("utf-8"), {"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(call, timeout=600) as response:
                audio = response.read()
        except urllib.error.HTTPError as error:
            raise CloneError(f"GPT-SoVITS refused the line: {error.read().decode('utf-8', 'replace')[:300]}") from error
        Path(request["out"]).write_bytes(audio)
        return "gpt-sovits:api_v2"


class XttsAdapter(Adapter):
    id = "xtts"
    languages = XTTS_LANGUAGES
    _model = None

    def check(self, request):
        if not _installed("TTS"):
            return "XTTS is not installed. Run `pip install coqui-tts` in the voice Python environment."
        if not os.environ.get("KDMV_XTTS_MODEL_DIR") and os.environ.get("COQUI_TOS_AGREED") != "1":
            return ("XTTS weights are under the Coqui Public Model License. Read it, then set COQUI_TOS_AGREED=1 "
                    "to download them, or set KDMV_XTTS_MODEL_DIR to a folder you already have.")
        return None

    def synthesize(self, request):
        import torch  # type: ignore
        from TTS.api import TTS  # type: ignore

        folder = os.environ.get("KDMV_XTTS_MODEL_DIR")
        if XttsAdapter._model is None:
            with contextlib.redirect_stdout(sys.stderr):
                model = TTS(model_path=folder, config_path=str(Path(folder) / "config.json")) if folder else TTS(XTTS_MODEL)
                XttsAdapter._model = model.to("cuda" if torch.cuda.is_available() else "cpu")
        language = str(request.get("language")).split("-")[0]
        with contextlib.redirect_stdout(sys.stderr):
            XttsAdapter._model.tts_to_file(text=request["text"], speaker_wav=list(request["referenceClips"]),
                                           language="zh-cn" if language == "zh" else language, file_path=request["out"])
        return folder or XTTS_MODEL


class RvcAdapter(Adapter):
    """Changes existing speech into the character's voice. Needs a model trained for that character."""

    id = "rvc"
    needs_reference = False
    _engine = None
    _loaded = ""

    @staticmethod
    def model_for(request) -> Path | None:
        folder = str(request.get("rvcModelsDir") or os.environ.get("KDMV_RVC_MODELS") or "")
        name = "".join(c for c in str(request.get("characterId") or "") if c.isalnum() or c in "_-")
        path = Path(folder) / f"{name}.pth" if folder and name else None
        return path if path and path.is_file() else None

    def check(self, request):
        if not _installed("rvc_python"):
            return "RVC is not installed. Run `pip install rvc-python` in the voice Python environment."
        if request.get("characterId") and not self.model_for(request):
            return f"No RVC model for {request['characterId']}. Train one and save it as {request['characterId']}.pth in the RVC models folder set in Settings."
        if request.get("text") and not request.get("sourceAudio") and VoxCpmAdapter().check(request):
            return "RVC only changes existing speech, and VoxCPM2 is not available to speak the words first."
        return None

    def synthesize(self, request):
        import torch  # type: ignore
        from rvc_python.infer import RVCInference  # type: ignore

        model = self.model_for(request)
        with tempfile.TemporaryDirectory(prefix="kdmv_rvc_") as work:
            source = request.get("sourceAudio")
            if not source:
                # spoken on this computer first, so the words never leave it
                source = str(Path(work) / "base.wav")
                VoxCpmAdapter().synthesize({**request, "out": source, "referenceClips": [], "transcript": ""})
            with contextlib.redirect_stdout(sys.stderr):
                if RvcAdapter._engine is None:
                    RvcAdapter._engine = RVCInference(device="cuda:0" if torch.cuda.is_available() else "cpu")
                if RvcAdapter._loaded != str(model):
                    RvcAdapter._engine.load_model(str(model))
                    RvcAdapter._loaded = str(model)
                RvcAdapter._engine.infer_file(source, request["out"])
        return f"rvc:{model.name}"


#: "auto" takes the first one that can run, in this order.
ADAPTERS: list[Adapter] = [VoxCpmAdapter(), RvcAdapter(), GptSoVitsAdapter(), XttsAdapter()]


def capabilities(request: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    report = []
    for adapter in ADAPTERS:
        problem = adapter.check(request or {})
        report.append({"id": adapter.id, "ready": problem is None, "problem": problem,
                       "languages": sorted(adapter.languages) if adapter.languages else None})
    return report


def synthesize(request: dict[str, Any]) -> dict[str, Any]:
    text = str(request.get("text") or "").strip()
    out = str(request.get("out") or "").strip()
    if not text or not out:
        raise CloneError("Text and an output WAV path are both required.")
    request = {**request, "text": text, "out": str(Path(out).resolve()), "language": request.get("language") or "km"}
    clips = [str(c) for c in request.get("referenceClips") or []]
    wanted = str(request.get("engine") or "auto")
    choices = ADAPTERS if wanted == "auto" else [a for a in ADAPTERS if a.id == wanted]
    if not choices:
        raise CloneError(f"Unknown voice engine '{wanted}'.")
    refusals: list[CloneError] = []
    for adapter in choices:
        if adapter.needs_reference and (not clips or not all(Path(c).is_file() for c in clips)):
            refusals.append(CloneError("The character's reference clips are missing. Build its voice again.", "MODEL_MISSING"))
            continue
        refusal = adapter.refusal(request)
        if refusal:
            refusals.append(refusal)
            continue
        Path(request["out"]).parent.mkdir(parents=True, exist_ok=True)
        model = adapter.synthesize({**request, "referenceClips": clips})
        if not Path(request["out"]).is_file():
            raise CloneError(f"{adapter.id} produced no audio.")
        length = _seconds(request["out"])
        return {"ok": True, "out": request["out"], "engine": adapter.id, "modelId": model,
                "durationSec": round(length, 3) if length else None}
    raise CloneError(" | ".join(dict.fromkeys(str(r) for r in refusals)), refusals[0].code)


def handle(request: dict[str, Any]) -> dict[str, Any]:
    try:
        if request.get("op") == "health":
            return {"ok": True, "engines": capabilities(request)}
        return synthesize(request)
    except CloneError as error:
        return {"ok": False, "errorCode": error.code, "error": str(error)}
    except Exception as error:  # a broken engine must not take the worker down
        code = "VRAM_INSUFFICIENT" if "out of memory" in str(error).lower() else "WORKER_CRASHED"
        return {"ok": False, "errorCode": code, "error": str(error)}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--server", action="store_true", help="Read one JSON request per line from stdin.")
    parser.add_argument("--request", help="Path to one request as JSON.")
    parser.add_argument("--health", action="store_true")
    parser.add_argument("--backend", help=argparse.SUPPRESS)
    args = parser.parse_args()
    for stream in (sys.stdin, sys.stdout):
        stream.reconfigure(encoding="utf-8")
    if args.server:
        for line in sys.stdin:
            request: dict[str, Any] = {}
            try:
                request = json.loads(line)
                result = handle(request)
            except ValueError as error:
                result = {"ok": False, "errorCode": "WORKER_CRASHED", "error": str(error)}
            print(json.dumps({"id": request.get("id"), **result}, ensure_ascii=False), flush=True)
        return 0
    if args.health:
        print(json.dumps(handle({"op": "health"}), ensure_ascii=False))
        return 0
    if not args.request:
        parser.error("--server, --health or --request is required")
    result = handle(json.loads(Path(args.request).read_text(encoding="utf-8")))
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result["ok"] else 4


if __name__ == "__main__":
    raise SystemExit(main())
