"""Standalone transcription microservice (FastAPI). Lets the GPU box run separately from the editor.

    uvicorn service:app --host 0.0.0.0 --port 8765

POST /v1/transcribe (multipart: file, model, language, script, align) -> {job_id}
GET  /v1/jobs/{id}        -> {state, progress, message, result?, error?}
POST /v1/jobs/{id}/cancel
Set TRANSCRIBE_API_KEY to require `Authorization: Bearer <key>`.
"""
from __future__ import annotations

import os
import shutil
import tempfile
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile

import engine

app = FastAPI(title="captioner-transcribe")
_pool = ThreadPoolExecutor(max_workers=int(os.environ.get("TRANSCRIBE_WORKERS", "1")))
_jobs: dict[str, dict] = {}
MAX_BYTES = int(os.environ.get("TRANSCRIBE_MAX_MB", "2048")) * 1024 * 1024


def auth(authorization: str | None = Header(default=None)):
    key = os.environ.get("TRANSCRIBE_API_KEY")
    if key and authorization != f"Bearer {key}":
        raise HTTPException(401, "Unauthorized")


@app.get("/healthz")
def health():
    return {"ok": True, "device": engine._pick_device("auto")}


@app.post("/v1/transcribe", dependencies=[Depends(auth)])
async def submit(
    file: UploadFile = File(...),
    model: str = Form(os.environ.get("WHISPER_MODEL", "small")),
    language: str | None = Form(None),
    script: str = Form("auto"),
    align: str = Form("none"),
):
    if script not in ("auto", "roman", "native") or align not in ("none", "whisperx"):
        raise HTTPException(400, "bad script/align")
    tmpdir = tempfile.mkdtemp(prefix="cap-tr-")
    path = os.path.join(tmpdir, "audio")
    size = 0
    with open(path, "wb") as fh:
        while chunk := await file.read(1 << 20):
            size += len(chunk)
            if size > MAX_BYTES:
                shutil.rmtree(tmpdir, ignore_errors=True)
                raise HTTPException(413, "File too large")
            fh.write(chunk)
    job_id = uuid.uuid4().hex
    cancel = threading.Event()
    job = {"state": "queued", "progress": None, "message": "", "cancel": cancel}
    _jobs[job_id] = job
    opts = engine.Options(model=model, language=language or None, script=script, align=align)

    def work():
        if cancel.is_set():
            job["state"] = "cancelled"
            return
        job["state"] = "running"

        def prog(f, m):
            job["progress"], job["message"] = f, m

        try:
            job["result"] = engine.transcribe(path, opts, prog, cancel)
            job["state"] = "succeeded"
        except engine.Cancelled:
            job["state"] = "cancelled"
        except Exception as e:
            job["state"], job["error"] = "failed", f"{type(e).__name__}: {e}"
        finally:
            shutil.rmtree(tmpdir, ignore_errors=True)

    _pool.submit(work)
    return {"job_id": job_id}


@app.get("/v1/jobs/{job_id}", dependencies=[Depends(auth)])
def status(job_id: str):
    job = _jobs.get(job_id)
    if not job:
        raise HTTPException(404, "No such job")
    return {k: v for k, v in job.items() if k != "cancel"}


@app.post("/v1/jobs/{job_id}/cancel", dependencies=[Depends(auth)])
def cancel(job_id: str):
    job = _jobs.get(job_id)
    if not job:
        raise HTTPException(404, "No such job")
    job["cancel"].set()
    return {"ok": True}
