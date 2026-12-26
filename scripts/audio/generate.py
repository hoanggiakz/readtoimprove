"""Makes the English audio of one article with Kokoro-82M.

Input: a JSON file of the article's sentences in reading order,
    [{"id": "...", "en": "..."}, ...]
Output, in --out:
    article.mp3    mono MP3, 64 kbps CBR
    timings.json   [{"id", "start", "end"}, ...] in seconds, one per sentence

Runs on its own: no database, no network except the first download of the
model and voice from Hugging Face. Needs ffmpeg and espeak-ng on PATH.

    python scripts/audio/generate.py sentences.json --voice af_heart --out out

The functions are used by the queue worker too (scripts/audio/worker.py), which
loads the model once for many articles.
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
import soundfile as sf

SAMPLE_RATE = 24_000
# Silence between two sentences: a breath, and room for the player to stop
# at a sentence's end without cutting the next one.
GAP_SECONDS = 0.4
BITRATE = "64k"
# Kokoro's voice names start with their language: a = American, b = British English.
LANG_CODES = {"a", "b"}
DEFAULT_VOICE = "af_heart"
# The MP3 may differ from the last timing by the encoder's padding, never by more.
MAX_DRIFT_SECONDS = 1.0


class AudioError(Exception):
    """A problem with one article's input or audio; the worker reports it and moves on."""


def load_sentences(path: Path) -> list[dict[str, str]]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise AudioError(f"Cannot read {path}: {error}") from error
    return check_sentences(data)


def check_sentences(data: object) -> list[dict[str, str]]:
    """The sentences as given, or AudioError: a non-empty list of unique ids with English text."""
    if not isinstance(data, list) or not data:
        raise AudioError("Expected a non-empty list of sentences")
    seen: set[str] = set()
    sentences = []
    for i, item in enumerate(data):
        if not isinstance(item, dict):
            raise AudioError(f"Sentence {i} is not an object")
        sid, text = item.get("id"), item.get("en")
        if not isinstance(sid, str) or not sid.strip():
            raise AudioError(f"Sentence {i} has no id")
        if sid in seen:
            raise AudioError(f"Sentence id {sid} appears twice")
        if not isinstance(text, str) or not text.strip():
            raise AudioError(f"Sentence {sid} has no English text")
        seen.add(sid)
        sentences.append({"id": sid, "en": text.strip()})
    return sentences


def lang_code(voice: str) -> str:
    code = voice[:1]
    if code not in LANG_CODES:
        raise AudioError(f"Voice {voice} is not an English voice (af_*, am_*, bf_*, bm_*)")
    return code


def make_pipeline(voice: str):
    """Loads Kokoro for the voice's language. Slow (seconds): load once, use for many articles."""
    from kokoro import KPipeline

    return KPipeline(lang_code=lang_code(voice), repo_id="hexgrad/Kokoro-82M")


def synthesize(pipeline, sentences: list[dict[str, str]], voice: str) -> tuple[np.ndarray, list[dict]]:
    """All sentences read one after another, GAP_SECONDS apart, and where each one starts and ends."""
    gap = np.zeros(int(SAMPLE_RATE * GAP_SECONDS), dtype=np.float32)
    chunks: list[np.ndarray] = []
    timings: list[dict] = []
    pos = 0
    for i, sentence in enumerate(sentences):
        parts = [
            np.asarray(result.audio, dtype=np.float32)
            for result in pipeline(sentence["en"], voice=voice)
            if result.audio is not None
        ]
        if not parts:
            raise AudioError(f"No audio for sentence {sentence['id']}")
        audio = np.concatenate(parts)
        if i > 0:
            chunks.append(gap)
            pos += len(gap)
        timings.append({
            "id": sentence["id"],
            "start": round(pos / SAMPLE_RATE, 3),
            "end": round((pos + len(audio)) / SAMPLE_RATE, 3),
        })
        chunks.append(audio)
        pos += len(audio)
    return np.concatenate(chunks), timings


def encode_mp3(samples: np.ndarray, mp3_path: Path) -> None:
    """Mono MP3 at BITRATE, constant bit rate, through ffmpeg."""
    wav_path = mp3_path.with_suffix(".wav")
    sf.write(wav_path, samples, SAMPLE_RATE, subtype="PCM_16")
    try:
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav_path),
             "-ac", "1", "-codec:a", "libmp3lame", "-b:a", BITRATE, str(mp3_path)],
            check=True,
        )
    finally:
        wav_path.unlink(missing_ok=True)


def mp3_duration(mp3_path: Path) -> float:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(mp3_path)],
        check=True, capture_output=True, text=True,
    )
    return float(out.stdout.strip())


def check_result(timings: list[dict], sentences: list[dict[str, str]], duration: float) -> None:
    """One timing per sentence, in order, none overlapping, and the file as long as the last one."""
    if [t["id"] for t in timings] != [s["id"] for s in sentences]:
        raise AudioError("Timings do not match the sentences")
    previous_end = 0.0
    for t in timings:
        if not (previous_end <= t["start"] < t["end"]):
            raise AudioError(f"Timing of {t['id']} overlaps or is empty")
        previous_end = t["end"]
    drift = abs(duration - timings[-1]["end"])
    if drift >= MAX_DRIFT_SECONDS:
        raise AudioError(f"MP3 lasts {duration:.2f}s but the last sentence ends at {timings[-1]['end']:.2f}s")


def generate(pipeline, sentences: list[dict[str, str]], voice: str, out_dir: Path) -> dict:
    """Writes article.mp3 and timings.json to out_dir; returns what was made."""
    out_dir.mkdir(parents=True, exist_ok=True)
    started = time.perf_counter()
    samples, timings = synthesize(pipeline, sentences, voice)
    synth_seconds = time.perf_counter() - started

    mp3_path = out_dir / "article.mp3"
    started = time.perf_counter()
    encode_mp3(samples, mp3_path)
    encode_seconds = time.perf_counter() - started

    duration = mp3_duration(mp3_path)
    check_result(timings, sentences, duration)
    (out_dir / "timings.json").write_text(json.dumps(timings), encoding="utf-8")
    return {
        "voice": voice,
        "sentences": len(timings),
        "duration": round(duration, 3),
        "lastEnd": timings[-1]["end"],
        "bytes": mp3_path.stat().st_size,
        "synthSeconds": round(synth_seconds, 1),
        "encodeSeconds": round(encode_seconds, 1),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("input", type=Path, help="JSON file: [{\"id\", \"en\"}, ...]")
    parser.add_argument("--voice", default=DEFAULT_VOICE)
    parser.add_argument("--out", type=Path, default=Path("out"))
    args = parser.parse_args()

    for tool in ("ffmpeg", "ffprobe"):
        if shutil.which(tool) is None:
            print(f"{tool} is not on PATH", file=sys.stderr)
            return 1
    try:
        sentences = load_sentences(args.input)
        started = time.perf_counter()
        pipeline = make_pipeline(args.voice)
        load_seconds = time.perf_counter() - started
        summary = generate(pipeline, sentences, args.voice, args.out)
    except AudioError as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1
    summary["loadSeconds"] = round(load_seconds, 1)
    print(json.dumps(summary))
    return 0


if __name__ == "__main__":
    sys.exit(main())
