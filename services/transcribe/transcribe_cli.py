"""Command-line entry used by the Node app. Emits JSON lines on stdout:
{"event":"progress","fraction":0.42,"message":"..."} ... then {"event":"done","output":"path"} or {"event":"error",...}
"""
import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import engine  # noqa: E402


def emit(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--audio", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--model", default=os.environ.get("WHISPER_MODEL", "small"))
    ap.add_argument("--language", default=None)
    ap.add_argument("--script", default="auto", choices=["auto", "roman", "native"])
    ap.add_argument("--device", default=os.environ.get("WHISPER_DEVICE", "auto"))
    ap.add_argument("--compute-type", default=None)
    ap.add_argument("--no-vad", action="store_true")
    ap.add_argument("--align", default="none", choices=["none", "whisperx"])
    ap.add_argument("--prompt", default=None)
    a = ap.parse_args()
    opts = engine.Options(
        model=a.model,
        language=a.language or None,
        script=a.script,
        device=a.device,
        compute_type=a.compute_type,
        vad=not a.no_vad,
        align=a.align,
        initial_prompt=a.prompt,
    )
    try:
        result = engine.transcribe(a.audio, opts, lambda f, m: emit({"event": "progress", "fraction": f, "message": m}))
        with open(a.out, "w", encoding="utf-8") as fh:
            json.dump(result, fh, ensure_ascii=False)
        emit({"event": "done", "output": a.out})
    except Exception as e:
        emit({"event": "error", "message": f"{type(e).__name__}: {e}"})
        sys.exit(1)


if __name__ == "__main__":
    main()
