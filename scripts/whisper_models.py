"""Lists and downloads the faster-whisper speech models. Prints one JSON object per line."""

from __future__ import annotations

import json
import sys
import threading
from pathlib import Path

MODELS = ["tiny", "base", "small", "medium", "large-v3-turbo", "large-v3"]
FILES = ["config.json", "preprocessor_config.json", "model.bin", "tokenizer.json", "vocabulary.*"]
REQUIRES_128_MEL_CONFIG = {"large-v3", "large-v3-turbo"}


def is_complete_model_dir(model_dir: Path, name: str = "") -> bool:
    """Checks that a cached CTranslate2 Whisper directory has weights, config, vocabulary/tokenizer, and mel config."""
    if not model_dir.is_dir():
        return False
    if not (model_dir / "model.bin").is_file() or (model_dir / "model.bin").stat().st_size <= 0:
        return False
    if not (model_dir / "config.json").is_file():
        return False
    has_vocab = (
        (model_dir / "tokenizer.json").is_file()
        or (model_dir / "vocabulary.json").is_file()
        or (model_dir / "vocabulary.txt").is_file()
        or any(model_dir.glob("vocabulary.*"))
    )
    if not has_vocab:
        return False
    # large-v3 / large-v3-turbo use 128 mel bins defined in preprocessor_config.json (missing it falls back to 80 mel!)
    if name in REQUIRES_128_MEL_CONFIG and not (model_dir / "preprocessor_config.json").is_file():
        return False
    return True


def emit(data: dict) -> None:
    print(json.dumps(data), flush=True)


def downloaded(name: str) -> bool:
    from faster_whisper.utils import download_model

    try:
        model_dir = Path(download_model(name, local_files_only=True))
        return is_complete_model_dir(model_dir, name)
    except Exception:
        return False


def download(name: str) -> None:
    from faster_whisper.utils import _MODELS, download_model
    from huggingface_hub import HfApi, constants

    repo = _MODELS.get(name)
    total = 0
    blobs: Path | None = None
    if repo:
        blobs = Path(constants.HF_HUB_CACHE) / f"models--{repo.replace('/', '--')}" / "blobs"
        try:
            info = HfApi().model_info(repo, files_metadata=True)
            total = sum(
                f.size or 0
                for f in info.siblings
                if f.rfilename.startswith(("model.bin", "tokenizer", "vocabulary", "config", "preprocessor"))
            )
        except Exception:
            total = 0

    done = threading.Event()

    def report() -> None:
        while not done.wait(0.7):
            have = sum(f.stat().st_size for f in blobs.glob("*") if f.is_file()) if (blobs and blobs.is_dir()) else 0
            emit({"percent": min(99, int(have * 100 / total)) if total else 0})

    threading.Thread(target=report, daemon=True).start()
    try:
        download_model(name)
    finally:
        done.set()


def main() -> int:
    try:
        if sys.argv[1:2] == ["download"] and sys.argv[2:3] and sys.argv[2] in MODELS:
            download(sys.argv[2])
        emit({"models": [{"name": m, "downloaded": downloaded(m)} for m in MODELS]})
        return 0
    except ImportError:
        emit({"error": "faster-whisper is not installed."})
    except Exception as exc:
        emit({"error": str(exc)})
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
