#!/usr/bin/env python3
"""Neural Text-to-Speech worker (Edge TTS primary with gTTS fallback).

Supports both single-utterance synthesis and high-speed concurrent batch
synthesis for generating synchronized audio tracks from timeline subtitles.
Also captures word-level boundary timestamps from Edge TTS when available.
"""

from __future__ import annotations

import argparse
import asyncio
import contextlib
import json
import subprocess
import shutil
import os
import sys
import time
from pathlib import Path
from typing import Any

_VOX_MODEL = None
_VOX_MODEL_PATH = None
_VOX_DEVICE = 'cpu'


def map_vox_error(exc: BaseException) -> str:
    message = str(exc).lower()
    if isinstance(exc, (FileNotFoundError, ModuleNotFoundError)) or any(x in message for x in ('not found', 'no such file', 'missing model', 'repository not found', 'could not locate')):
        return 'MODEL_MISSING'
    if any(x in message for x in ('out of memory', 'cuda oom', 'mps backend out of memory', 'not enough vram', 'insufficient vram', "can't allocate memory", 'cannot allocate memory')):
        return 'VRAM_INSUFFICIENT'
    return 'WORKER_CRASHED'


def _load_vox(model_path: str = '', device: str = 'auto', denoise: bool = False):
    global _VOX_MODEL, _VOX_MODEL_PATH, _VOX_DEVICE
    requested = model_path or os.environ.get('VOXCPM2_MODEL', 'openbmb/VoxCPM2')
    wanted = (requested, device, denoise)
    if _VOX_MODEL is not None and wanted == _VOX_MODEL_PATH:
        return _VOX_MODEL
    try:
        import torch  # type: ignore
        from voxcpm import VoxCPM  # type: ignore
    except (ImportError, ModuleNotFoundError) as exc:
        raise RuntimeError(f'MODEL_MISSING: VoxCPM2 runtime is not installed: {exc}') from exc
    if _VOX_MODEL is not None:
        _VOX_MODEL = None
        try: torch.cuda.empty_cache()
        except Exception: pass
    _VOX_DEVICE = 'cuda' if torch.cuda.is_available() else ('mps' if getattr(torch.backends, 'mps', None) and torch.backends.mps.is_available() else 'cpu')
    options: dict[str, Any] = {'load_denoiser': denoise}
    if device != 'auto':
        _VOX_DEVICE = device
        options['device'] = device
    try:
        with contextlib.redirect_stdout(sys.stderr):
            _VOX_MODEL = VoxCPM.from_pretrained(requested, **options)
        _VOX_MODEL_PATH = wanted
        return _VOX_MODEL
    except Exception as exc:
        code = map_vox_error(exc)
        if 'out of memory' in str(exc).lower():
            try:
                torch.cuda.empty_cache()
            except Exception:
                pass
        raise RuntimeError(f'{code}: {exc}') from exc


def synthesize_voxcpm2(req: dict[str, Any]) -> dict[str, Any]:
    text = str(req.get('text') or '').strip()
    if not text:
        return {'ok': False, 'errorCode': 'WORKER_CRASHED', 'error': 'Empty text.'}
    out = Path(str(req.get('out') or '')).resolve()
    if not str(req.get('out') or '').strip():
        return {'ok': False, 'errorCode': 'WORKER_CRASHED', 'error': 'Output path is missing.'}
    profile = req.get('voiceProfile') or {}
    mode = profile.get('mode') or 'preset'
    settings = req.get('generation') or {}
    style = str(settings.get('style') or '').strip()
    if mode == 'design' and profile.get('designPrompt'):
        text = f"({profile['designPrompt']}){text}"
    elif style and not str(profile.get('referenceTranscript') or '').strip():
        text = f"({style}){text}"
    try:
        model = _load_vox(str(req.get('modelPath') or ''), str(settings.get('device') or 'auto'), bool(settings.get('denoise')))
        kwargs: dict[str, Any] = {
            'text': text,
            'cfg_value': float(settings.get('cfgValue') or 2.0),
            'inference_timesteps': int(settings.get('steps') or 10),
            'normalize': bool(settings.get('normalize')),
            'denoise': bool(settings.get('denoise')),
            'retry_badcase': settings.get('retryBadcase') is not False,
        }
        ref = str(profile.get('referenceAudioPath') or '')
        if mode == 'clone' or profile.get('referenceAudioPath'):
            if not ref or not Path(ref).is_file():
                return {'ok': False, 'errorCode': 'MODEL_MISSING', 'error': 'Voice clone reference audio is missing.'}
            kwargs['reference_wav_path'] = ref
            transcript = str(profile.get('referenceTranscript') or '').strip()
            if transcript:
                kwargs['prompt_wav_path'] = ref
                kwargs['prompt_text'] = transcript
        with contextlib.redirect_stdout(sys.stderr):
            wav = model.generate(**kwargs)
        import numpy as np  # type: ignore
        import soundfile as sf  # type: ignore
        sample_rate = int(getattr(getattr(model, 'tts_model', None), 'sample_rate', 48000) or 48000)
        if sample_rate != 48000:
            try:
                import torch  # type: ignore
                import torchaudio.functional as AF  # type: ignore
                tensor = torch.as_tensor(wav).float().reshape(1, -1)
                wav = AF.resample(tensor, sample_rate, 48000).squeeze(0).cpu().numpy()
            except Exception as exc:
                raise RuntimeError(f'WORKER_CRASHED: Could not resample VoxCPM2 output to 48kHz: {exc}') from exc
            sample_rate = 48000
        out.parent.mkdir(parents=True, exist_ok=True)
        sf.write(str(out), np.asarray(wav).reshape(-1), 48000, subtype='PCM_16')
        duration = round(len(np.asarray(wav).reshape(-1)) / 48000, 3)
        return {'ok': True, 'out': str(out), 'durationSec': duration, 'sampleRate': 48000, 'device': _VOX_DEVICE}
    except Exception as exc:
        message = str(exc)
        code = next((c for c in ('MODEL_MISSING', 'VRAM_INSUFFICIENT', 'WORKER_CRASHED') if message.startswith(c + ':')), map_vox_error(exc))
        return {'ok': False, 'errorCode': code, 'error': message.split(': ', 1)[-1], 'device': _VOX_DEVICE}


def run_server(backend: str) -> int:
    for line in sys.stdin:
        request_id = None
        try:
            req = json.loads(line)
            request_id = req.get('id')
            if backend == 'voxcpm2':
                if req.get('op') == 'health':
                    model = _load_vox(str(req.get('modelPath') or ''))
                    result = {'ok': True, 'loaded': model is not None, 'device': _VOX_DEVICE, 'sampleRate': 48000}
                else:
                    result = synthesize_voxcpm2(req)
            else:
                result = {'ok': False, 'errorCode': 'WORKER_CRASHED', 'error': f'Unsupported backend: {backend}'}
        except Exception as exc:
            message = str(exc)
            result = {'ok': False, 'errorCode': next((c for c in ('MODEL_MISSING','VRAM_INSUFFICIENT','WORKER_CRASHED') if message.startswith(c + ':')), map_vox_error(exc)), 'error': message}
        print(json.dumps({'id': request_id, **result}, ensure_ascii=False), flush=True)
    return 0


def format_rate(speed: float) -> str:
    clamped = max(0.5, min(2.0, float(speed)))
    return f"{round((clamped - 1.0) * 100):+d}%"


def format_pitch(semitones: float) -> str:
    clamped = max(-12.0, min(12.0, float(semitones)))
    # Edge TTS expects Hz; ~180 Hz approximates a typical speaking fundamental.
    hz = round(180 * (2 ** (clamped / 12.0) - 1.0))
    return f"{hz:+d}Hz"


def infer_lang(voice: str, explicit_lang: str | None = None) -> str:
    if explicit_lang:
        return explicit_lang.split("-")[0].lower()
    if voice and "-" in voice:
        return voice.split("-")[0].lower()
    return "km"


TRIM_TAIL = "areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.08,areverse"


def trim_tail(audio_path: Path) -> None:
    """Cuts the second or so of silence online voices add after the words, which pushed later lines back.

    Only the end is cut, so word timings stay right. Without FFmpeg the file is left as it is.
    """
    ffmpeg = os.environ.get("FFMPEG_PATH") or shutil.which("ffmpeg")
    if not ffmpeg:
        return
    trimmed = audio_path.with_name(f"{audio_path.stem}.trim{audio_path.suffix}")
    try:
        done = subprocess.run(
            [ffmpeg, "-y", "-v", "error", "-i", str(audio_path), "-af", TRIM_TAIL, str(trimmed)],
            capture_output=True,
            timeout=60,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        # a file that is nearly empty means everything read as silence; keep the original then
        if done.returncode == 0 and (probe_duration_sec(trimmed) or 0) > 0.15:
            os.replace(trimmed, audio_path)
    except (OSError, subprocess.SubprocessError):
        pass
    finally:
        trimmed.unlink(missing_ok=True)


def probe_duration_sec(audio_path: Path) -> float | None:
    """Read exact audio duration using PyAV if available."""
    try:
        import av  # type: ignore

        with av.open(str(audio_path)) as container:
            if container.duration is not None and container.duration > 0:
                return round(float(container.duration) / float(av.time_base), 3)
            for stream in container.streams.audio:
                if stream.duration is not None and stream.time_base is not None:
                    return round(float(stream.duration * stream.time_base), 3)
    except Exception:
        pass
    return None


async def synthesize_edge(
    text: str,
    voice: str,
    speed: float,
    pitch: float,
    out_path: Path,
) -> tuple[bool, list[dict[str, Any]], str]:
    try:
        import edge_tts  # type: ignore
    except ImportError:
        return False, [], "edge-tts is not installed."

    rate = format_rate(speed)
    pitch_str = format_pitch(pitch)
    last_error = ""

    for attempt in range(3):
        try:
            communicate = edge_tts.Communicate(
                text=text,
                voice=voice,
                rate=rate,
                pitch=pitch_str,
                boundary="WordBoundary",
            )
            words: list[dict[str, Any]] = []
            audio_chunks = bytearray()
            async for chunk in communicate.stream():
                ctype = chunk.get("type")
                if ctype == "audio":
                    audio_chunks.extend(chunk["data"])
                elif ctype in ("WordBoundary", "SentenceBoundary"):
                    # Edge TTS offsets & durations are in 100-nanosecond ticks (1e7 ticks = 1 sec)
                    offset = float(chunk.get("offset", 0)) / 10_000_000.0
                    dur = float(chunk.get("duration", 0)) / 10_000_000.0
                    token = str(chunk.get("text", "")).strip()
                    if token:
                        words.append(
                            {
                                "word": token,
                                "start": round(offset, 3),
                                "end": round(offset + max(0.05, dur), 3),
                            }
                        )

            if not audio_chunks:
                raise RuntimeError("No audio data received from voice service.")

            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_bytes(bytes(audio_chunks))
            return True, words, ""
        except Exception as exc:
            last_error = str(exc).split(" See https")[0]
            await asyncio.sleep(attempt + 0.8)

    return False, [], last_error


def synthesize_gtts(text: str, lang: str, out_path: Path) -> tuple[bool, str]:
    try:
        from gtts import gTTS  # type: ignore
    except ImportError:
        return False, "gTTS is not installed."
    try:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        gTTS(text=text, lang=lang, slow=False).save(str(out_path))
        if out_path.exists() and out_path.stat().st_size > 0:
            return True, ""
        return False, "gTTS produced an empty file."
    except Exception as exc:
        return False, str(exc)


async def synthesize_one(
    text: str,
    voice: str,
    lang: str | None,
    speed: float,
    pitch: float,
    out_path: Path,
) -> dict[str, Any]:
    clean = text.strip()
    if not clean:
        return {"ok": False, "error": "Empty text.", "words": []}

    ok, words, err = await synthesize_edge(clean, voice, speed, pitch, out_path)
    if not ok:
        fallback_ok, fallback_err = synthesize_gtts(clean, infer_lang(voice, lang), out_path)
        if not fallback_ok:
            code = 3 if "not installed" in err and "not installed" in fallback_err else 4
            return {
                "ok": False,
                "code": code,
                "error": f"Could not generate speech. {err or fallback_err}",
                "words": [],
            }

    await asyncio.to_thread(trim_tail, out_path)
    duration = probe_duration_sec(out_path)
    if duration is None and words:
        duration = round(max(w["end"] for w in words), 3)

    return {
        "ok": True,
        "out": str(out_path),
        "durationSec": duration,
        "words": words,
    }


async def run_batch(manifest_path: Path, result_path: Path) -> int:
    payload = json.loads(manifest_path.read_text(encoding="utf-8"))
    items: list[dict[str, Any]] = payload.get("items", [])
    total = len(items)
    if total == 0:
        result_path.write_text(json.dumps({"results": []}, ensure_ascii=False), encoding="utf-8")
        return 0

    sem = asyncio.Semaphore(3)
    completed = 0
    results: list[dict[str, Any] | None] = [None] * total

    async def worker(idx: int, item: dict[str, Any]) -> None:
        nonlocal completed
        async with sem:
            res = await synthesize_one(
                text=str(item.get("text", "")),
                voice=str(item.get("voice", "km-KH-PisethNeural")),
                lang=item.get("lang"),
                speed=float(item.get("speed", 1.0)),
                pitch=float(item.get("pitch", 0.0)),
                out_path=Path(str(item["out"])).resolve(),
            )
            res["id"] = item.get("id", str(idx))
            results[idx] = res
            completed += 1
            print(f"PROGRESS {completed} {total} {res['id']}", file=sys.stderr, flush=True)

    await asyncio.gather(*(worker(i, item) for i, item in enumerate(items)))
    final_results = [r for r in results if r is not None]
    result_path.parent.mkdir(parents=True, exist_ok=True)
    result_path.write_text(
        json.dumps({"results": final_results}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    if any(r.get("ok") for r in final_results):
        return 0
    # Propagate missing package exit code 3 if all failed for that reason
    if all(r.get("code") == 3 for r in final_results):
        return 3
    return 4


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--text", default="")
    parser.add_argument("--voice", default="km-KH-PisethNeural")
    parser.add_argument("--lang", default="")
    parser.add_argument("--speed", type=float, default=1.0)
    parser.add_argument("--pitch", type=float, default=0.0, help="semitones")
    parser.add_argument("--out", default="")
    parser.add_argument("--timings-out", default="")
    parser.add_argument("--batch", default="", help="Path to batch manifest JSON.")
    parser.add_argument("--result-out", default="", help="Path to write batch result JSON.")
    parser.add_argument('--backend', choices=['edge_tts', 'voxcpm2'], default='edge_tts')
    parser.add_argument('--model-path', default='')
    parser.add_argument('--server', action='store_true', help='Keep one worker process alive and read JSON requests from stdin.')
    args = parser.parse_args()

    if args.server:
        return run_server(args.backend)

    if args.backend == 'voxcpm2':
        req = {'text': args.text, 'out': args.out, 'modelPath': args.model_path}
        result = synthesize_voxcpm2(req)
        if not result.get('ok'):
            print(json.dumps(result, ensure_ascii=False), file=sys.stderr)
            return 4
        if args.timings_out:
            Path(args.timings_out).resolve().write_text(json.dumps({'durationSec': result.get('durationSec'), 'words': []}), encoding='utf-8')
        return 0

    if args.batch:
        manifest = Path(args.batch).resolve()
        result_out = Path(args.result_out or (str(manifest) + ".result.json")).resolve()
        return asyncio.run(run_batch(manifest, result_out))

    if not args.text.strip() or not args.out:
        print("Both --text and --out are required in single mode.", file=sys.stderr)
        return 2

    res = asyncio.run(
        synthesize_one(
            text=args.text,
            voice=args.voice,
            lang=args.lang or None,
            speed=args.speed,
            pitch=args.pitch,
            out_path=Path(args.out).resolve(),
        )
    )
    if not res.get("ok"):
        print(res.get("error", "Voice generation failed."), file=sys.stderr)
        return int(res.get("code", 4))

    if args.timings_out:
        Path(args.timings_out).resolve().write_text(
            json.dumps(
                {"durationSec": res.get("durationSec"), "words": res.get("words", [])},
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
