"""Quality control on isolated speech, then export only reviewed character assignments."""
import json
import re
import sys
import wave
from pathlib import Path

import numpy as np

from speech_timing import SAMPLE_RATE as RATE, window_rms_db


def read_slice(wav, start, end):
    if (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) != (RATE, 1, 2):
        raise ValueError("Expected isolated mono 16 kHz PCM16 stems")
    wav.setpos(start)
    return np.frombuffer(wav.readframes(end - start), dtype="<i2").astype(float) / 32768


def score_slice(voice, bed, segment, quality):
    start, end = (round(segment[k] * RATE) for k in ("startSec", "endSec"))
    if start < 0 or end > min(voice.getnframes(), bed.getnframes()):
        return {"reject": "outside stem"}
    if not RATE <= end - start <= 15 * RATE:
        return {"reject": "duration"}
    if segment.get("mixedSpeakers"):
        return {"reject": "multiple speakers"}
    if segment.get("lowConfidence") or (segment.get("noSpeechProb") or 0) > .5:
        return {"reject": "uncertain transcript"}
    x = read_slice(voice, start, end)
    if np.count_nonzero(np.abs(x) >= .998) >= 3:
        return {"reject": "clipped peaks"}
    frame = RATE // 50
    frames = x[:len(x) // frame * frame].reshape(-1, frame)
    levels = np.sqrt(np.mean(frames ** 2, axis=1))
    loud = np.percentile(levels, 95)
    active = np.flatnonzero(levels >= max(.005, loud * .1))
    if len(active) < 35 or quality < .46:
        return {"reject": "weak speech"}
    contrast = 20 * np.log10(loud / max(1e-6, np.percentile(levels, 10)))
    if contrast < 7:
        return {"reject": "noisy or sustained sound"}
    y = read_slice(bed, start, end)
    correlation = abs(float(np.sum(x * y))) / (np.linalg.norm(x) * np.linalg.norm(y) + 1e-9)
    if correlation > .32:
        return {"reject": "music bleed"}
    left = max(0, (int(active[0]) - 4) * frame)
    right = min(len(x), (int(active[-1]) + 5) * frame)
    words = segment.get("words") or []
    if words:
        first, last = words[0], words[-1]
        if (first["startSec"] < segment["startSec"] - .02 or last["endSec"] > segment["endSec"] + .02
                or any(w["endSec"] - w["startSec"] < .03 for w in (first, last))):
            return {"reject": "clipped word"}
        # Estimated word boundaries can include the entire quiet lead-in and tail.
        # Retain 80 ms around activity instead of restoring those silent frames.
    length = (right - left) / RATE
    score = .45 * quality + .2 * min(1, contrast / 30) + .2 * min(1, length / 4) + .15 * (1 - correlation)
    return {"score": round(float(score), 4), "startFrame": start + left, "endFrame": start + right,
            "contrastDb": round(float(contrast), 2), "bleedCorrelation": round(correlation, 3)}


def evaluate(segments, voice_path, bed_path):
    ordered = sorted(segments, key=lambda s: s["startSec"])
    previous_end = 0
    with wave.open(str(voice_path)) as voice, wave.open(str(bed_path)) as bed:
        for i, s in enumerate(ordered):
            overlaps = s["startSec"] < previous_end or (
                i + 1 < len(ordered) and ordered[i + 1]["startSec"] < s["endSec"])
            previous_end = max(previous_end, s["endSec"])
            quality = s.pop("voiceQuality", 0)
            s["reference"] = {"reject": "overlap"} if overlaps else score_slice(voice, bed, s, quality)


def write_clip(voice, ref, output):
    samples = read_slice(voice, ref["startFrame"], ref["endFrame"])
    rms = window_rms_db(samples, 0, len(samples) / RATE)
    gain = min(10 ** ((-20 - rms) / 20), .89 / max(1e-6, np.max(np.abs(samples))))
    with wave.open(str(output), "wb") as wav:
        wav.setparams((1, 2, RATE, 0, "NONE", ""))
        wav.writeframes(np.rint(samples * gain * 32767).astype("<i2").tobytes())


def export(job, assignments, output):
    segments = job["segments"]
    if len(segments) != len(assignments) or not segments:
        raise ValueError("Review assignments do not match this transcript")
    groups = {}
    for s, speaker in zip(segments, assignments):
        if not re.fullmatch(r"CHAR_[0-9]{2,8}", speaker):
            raise ValueError("Assign all segments to characters first")
        groups.setdefault(speaker, []).append(s)
    profiles = []
    with wave.open(job["sttAudioPath"]) as voice:
        for speaker, lines in groups.items():
            votes = {}
            for s in lines:
                gender = s.get("gender") or "unknown"
                votes[gender] = votes.get(gender, 0) + (s.get("genderConfidence") or 0)
            gender = max(votes, key=votes.get)
            candidates = [s for s in lines if "score" in s["reference"]]
            best = sorted(candidates, key=lambda s: -s["reference"]["score"])[:3]
            files = []
            for n, s in enumerate(best, 1):
                name = f"{speaker}_{n:02d}.wav"
                write_clip(voice, s["reference"], output / name)
                files.append(name)
                s["reference"]["file"] = name
            profiles.append({"speakerId": speaker, "gender": gender, "confidence": round(votes[gender] / len(lines), 3),
                             "segmentCount": len(lines), "references": files})
    manifest = {"sampleRate": RATE, "channels": 1, "format": "PCM16", "targetRmsDb": -20,
                "source": job["referenceSource"], "characters": profiles,
                "segments": [{**s, "speakerId": speaker} for s, speaker in zip(segments, assignments)]}
    (output / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf8")
    return profiles


if __name__ == "__main__":
    data = json.loads(Path(sys.argv[1]).read_text(encoding="utf8"))
    result = export(data, json.load(sys.stdin), Path(sys.argv[2]))
    print(json.dumps(result))
