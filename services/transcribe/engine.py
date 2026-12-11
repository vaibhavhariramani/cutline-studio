"""Whisper transcription engine (faster-whisper) with word timestamps and optional WhisperX alignment.

Shared by the CLI (`transcribe_cli.py`, spawned by the Node app) and the HTTP service (`service.py`).
"""
from __future__ import annotations

import glob
import os
import sys
import threading

# On Windows, CUDA libraries installed via pip (nvidia-cublas-cu12, nvidia-cudnn-cu12) live in
# site-packages/nvidia/*/bin and must be added to the DLL search path before ctranslate2 loads them.
if sys.platform == "win32":
    for _p in sys.path:
        for _bin in glob.glob(os.path.join(_p, "nvidia", "*", "bin")):
            os.add_dll_directory(_bin)
            os.environ["PATH"] = _bin + os.pathsep + os.environ.get("PATH", "")
from dataclasses import dataclass, field
from typing import Callable, Optional

# Short Roman-Hinglish primer. Whisper continues in the style of the prompt, which steers Hindi/English
# code-mixed speech toward Roman script instead of Devanagari. It does not translate.
HINGLISH_ROMAN_PROMPT = (
    "Haan toh dosto, aaj hum baat karenge ki yeh kaise kaam karta hai. "
    "Main honestly bolun toh it was really amazing, bilkul next level."
)
HINDI_NATIVE_PROMPT = "नमस्ते दोस्तों, आज हम बात करेंगे कि यह कैसे काम करता है।"


class Cancelled(Exception):
    pass


@dataclass
class Options:
    model: str = os.environ.get("WHISPER_MODEL", "small")
    language: Optional[str] = None  # None = auto-detect
    script: str = "auto"  # auto | roman | native
    device: str = os.environ.get("WHISPER_DEVICE", "auto")  # auto | cuda | cpu
    compute_type: Optional[str] = os.environ.get("WHISPER_COMPUTE_TYPE") or None
    vad: bool = True
    beam_size: int = 5
    align: str = "none"  # none | whisperx
    initial_prompt: Optional[str] = None


_models: dict = {}
_lock = threading.Lock()


def _pick_device(requested: str) -> str:
    if requested != "auto":
        return requested
    try:
        import ctranslate2

        return "cuda" if ctranslate2.get_cuda_device_count() > 0 else "cpu"
    except Exception:
        return "cpu"


def load_model(name: str, device: str, compute_type: Optional[str]):
    from faster_whisper import WhisperModel

    key = (name, device, compute_type)
    with _lock:
        if key not in _models:
            ct = compute_type or ("float16" if device == "cuda" else "int8")
            _models[key] = WhisperModel(name, device=device, compute_type=ct)
        return _models[key]


def transcribe(
    audio_path: str,
    opts: Options,
    on_progress: Callable[[float, str], None] = lambda f, m: None,
    cancel: Optional[threading.Event] = None,
) -> dict:
    """Return {language, language_probability, duration, words:[{word,start,end,probability}], provider}."""
    device = _pick_device(opts.device)
    on_progress(0.0, f"Loading model {opts.model} on {device}")
    try:
        model = load_model(opts.model, device, opts.compute_type)
        return _run(model, audio_path, opts, device, on_progress, cancel)
    except Cancelled:
        raise
    except Exception as e:  # CUDA libraries missing / OOM: fall back to CPU once
        if device == "cuda":
            on_progress(0.0, f"GPU failed ({type(e).__name__}: {e}); falling back to CPU")
            model = load_model(opts.model, "cpu", None)
            return _run(model, audio_path, opts, "cpu", on_progress, cancel)
        raise


def _run(model, audio_path, opts: Options, device, on_progress, cancel) -> dict:
    prompt = opts.initial_prompt
    if prompt is None and opts.language in (None, "hi") and opts.script == "roman":
        prompt = HINGLISH_ROMAN_PROMPT
    elif prompt is None and opts.language == "hi" and opts.script == "native":
        prompt = HINDI_NATIVE_PROMPT
    segments, info = model.transcribe(
        audio_path,
        language=opts.language,
        word_timestamps=True,
        vad_filter=opts.vad,
        beam_size=opts.beam_size,
        initial_prompt=prompt,
        condition_on_previous_text=False,  # reduces repetition loops on long audio
    )
    duration = float(info.duration or 0)
    on_progress(0.02, f"Detected language {info.language} ({info.language_probability:.2f})")
    out_segments = []
    for seg in segments:  # generator: decoding happens as we iterate, so we can report real progress and cancel
        if cancel is not None and cancel.is_set():
            raise Cancelled()
        words = [
            {"word": w.word, "start": float(w.start), "end": float(w.end), "probability": float(w.probability)}
            for w in (seg.words or [])
        ]
        out_segments.append({"start": float(seg.start), "end": float(seg.end), "text": seg.text, "words": words})
        if duration > 0:
            on_progress(min(0.99, float(seg.end) / duration), "Transcribing")
    result = {
        "language": info.language,
        "language_probability": float(info.language_probability),
        "duration": duration,
        "segments": out_segments,
        "provider": f"faster-whisper:{opts.model}:{device}",
    }
    if opts.align == "whisperx":
        result = align_whisperx(audio_path, result, device, on_progress)
    on_progress(1.0, "Done")
    return result


def align_whisperx(audio_path: str, result: dict, device: str, on_progress) -> dict:
    """Optional forced alignment with WhisperX (wav2vec2) for tighter word boundaries."""
    try:
        import whisperx  # type: ignore
    except ImportError:
        on_progress(0.99, "whisperx not installed; keeping Whisper word timestamps")
        return result
    on_progress(0.99, "Aligning words with WhisperX")
    audio = whisperx.load_audio(audio_path)
    model_a, metadata = whisperx.load_align_model(language_code=result["language"], device=device)
    segs = [{"start": s["start"], "end": s["end"], "text": s["text"]} for s in result["segments"]]
    aligned = whisperx.align(segs, model_a, metadata, audio, device, return_char_alignments=False)
    result["segments"] = [
        {
            "start": s.get("start"),
            "end": s.get("end"),
            "text": s.get("text", ""),
            "words": [
                {"word": w.get("word", ""), "start": w.get("start"), "end": w.get("end"), "probability": w.get("score")}
                for w in s.get("words", [])
            ],
        }
        for s in aligned["segments"]
    ]
    result["provider"] += "+whisperx"
    return result
