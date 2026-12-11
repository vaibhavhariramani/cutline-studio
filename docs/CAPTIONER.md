# captioner

Animated, word-by-word captions for Reels, Shorts and TikTok: the bold, popping, highlighted style creators use, not static subtitles.
You can use it three ways:

- **Web editor** (`captioner serve`): upload, transcribe, fix the transcript, pick a preset, tweak, preview in real time and export.
- **CLI** (`captioner caption video.mp4`): one command from video to captioned MP4, with `--json` output for scripts.
- **Claude Code skill**: ask Claude to "caption this talking-head video" and it runs the CLI for you.

It renders MP4s with burned-in captions, transparent ProRes 4444 / VP9 overlays, SRT, VTT (optionally word-timed), ASS and a timeline JSON.
CapCut, DaVinci Resolve and Cutline Studio can use these outputs.

```
apps/web               React editor (Vite, Tailwind, Zustand)
packages/core          caption engine: words, grouping, layout, animation, presets, renderer, edits, SRT/VTT/ASS
packages/node          FFmpeg export, transcription providers, job queue, HTTP API, CLI
services/transcribe    Python faster-whisper engine (+ optional WhisperX), CLI and FastAPI microservice
.claude/skills         Claude Code skill
```

## Online editor + local companion

You can put the editor online without running servers that do the work.
The hosted page is static files. Every transcription, render and file stays on the user's own computer, inside `captioner serve`, the **companion**.

```
https://your-editor.site  (static files)  ──fetch──▶  http://127.0.0.1:5180  (captioner serve on the user's PC: Whisper, FFmpeg, files)
```

1. **Build and host the page:** run `npm run build:hosted`, then upload `apps/web/dist-hosted/` to any static host (Netlify, Vercel, GitHub Pages, Cloudflare Pages).
   It uses relative paths and hash routing, so any sub-path works.
2. **The user runs the companion**, allowing your site:

   ```bash
   captioner serve --allow-origin https://your-editor.site
   ```

   Or set `CAPTIONER_ALLOWED_ORIGINS`.
3. **The user pairs once.** The page finds the companion and shows **Pair**. A 6-digit code appears in the companion's terminal, the user types it into the page, and the page receives a token. Later visits connect automatically.
   - `captioner pairings` lists paired sites.
   - `captioner pairings --revoke <origin|all>` removes them.
   - The **×** on the "Your computer" chip unpairs the browser.

Security:
- **Rebinding:** only loopback `Host` headers are accepted, which blocks DNS-rebinding attacks.
- **CORS:** only allowlisted origins get CORS headers, including Chrome's Private Network Access preflight.
- **Cross-site requests** need a token bound to the origin it was issued to. This covers fetches, form posts and `<video>` loads. A token copied to another site does nothing.
- **Codes** are single-use, expire after 5 minutes, and are voided after 5 wrong tries.
- **Storage:** tokens live in `~/.captioner/pairings.json` (mode 600).
- **Local use is unaffected:** the editor served by the companion itself and CLI calls need no pairing.

Browser support:
- **Chrome / Edge:** allow `https://` → `http://127.0.0.1`. Chrome may show a "wants to access devices on your local network" prompt; the user must allow it.
- **Firefox:** works.
- **Safari:** blocks this mixed-content request. Safari users should open the editor at `http://127.0.0.1:5180` instead (the companion serves it too).

## Quick start

```bash
npm install
npm run build:web
npm run captioner -- doctor
npm run captioner -- serve
```

Then open http://127.0.0.1:5180.

`ffmpeg`/`ffprobe` come from `ffmpeg-static` / `ffprobe-static`. If npm reports that `ffmpeg-static`'s install script was skipped, run `node node_modules/ffmpeg-static/install.js`, or set `FFMPEG_PATH` and `FFPROBE_PATH`.

For a global `captioner` command:

```bash
npm link -w @captioner/node
```

### Transcription (Whisper)

Local transcription uses [faster-whisper](https://github.com/SYSTRAN/faster-whisper) in its own venv at `~/.captioner/venv`.
The venv lives at a short path on purpose: Windows can't load the native DLLs from deeply nested folders.

```bash
py -3.11 -m venv ~/.captioner/venv
~/.captioner/venv/Scripts/python -m pip install -r services/transcribe/requirements.txt
~/.captioner/venv/Scripts/python -m pip install nvidia-cublas-cu12 "nvidia-cudnn-cu12==9.*"
```

The last line is optional and adds NVIDIA GPU support.
On macOS/Linux use `python3 -m venv` and `bin/python`.
Models download from Hugging Face on first use. `small` is the default. Use `--model large-v3` for the best accuracy, or `base` for speed.
If the GPU fails (for example missing CUDA libraries), the engine falls back to CPU and says so in the provider name (`faster-whisper:small:cpu`).

Providers, selected with `--provider`, `CAPTIONER_TRANSCRIBER` or the web UI:

| Provider | What it does |
|---|---|
| `local` | faster-whisper subprocess with word timestamps, VAD and real progress. This is the default when the venv exists. |
| `service` | The FastAPI microservice. Run `uvicorn service:app --port 8765` in `services/transcribe` and set `TRANSCRIBE_SERVICE_URL` (and optionally `TRANSCRIBE_API_KEY`). Use this to put the GPU on another machine. |
| `openai` | Hosted Whisper with `timestamp_granularities=word`. Long media is split into 10-minute chunks and re-offset. Needs `OPENAI_API_KEY` on the server, never in the browser. |
| `import` | Reuse an existing `.json` (faster-whisper, WhisperX, OpenAI or captioner format), `.srt` or `.vtt` file. SRT/VTT word timings are estimated. |
| `mock` | Spreads given text across the clip, for CI and demos. It is labelled `mock` and carries no confidence values. |

`--align whisperx` runs WhisperX forced alignment for tighter word boundaries, if `whisperx` is installed in the venv.

### Hindi, Hinglish and Indian languages

- **Detection:** the language is auto-detected, or set it with `--language hi|mr|bn|ur|ta|te|gu|pa|en`.
- **Script choice:** `--script roman` steers Whisper toward Roman Hinglish with a Roman-script prompt, then transliterates any remaining Devanagari words.
  `--script native` asks for Devanagari.
  In the editor, **Roman Hinglish / देवनागरी** switches script after transcription, and the original text is kept so you can switch back.
- **No translation:** the transcript is never translated. Transliteration changes only the script.
  It is rule-based (Hinglish conventions such as `nahi`, `hota`, `samajh`), so English loanwords written in Devanagari can come out phonetic (`स्टार्टअप` → `startap`). Fix those in the transcript editor.
- **Layout:** line length is counted in grapheme clusters and measured with the real font, so Devanagari conjuncts don't break lines early.
  Every preset falls back to Noto Sans Devanagari for Hindi text.

## Presets

The first ten are single-tier: Clean Creator, Dynamic Pop, Bubble, Glow, Clean Shadow, Center Punch, Karaoke, Subtitle Pro, Minimal Editorial and Desi Creator.

The last three are **two-tier keyword styles**:

- **Story Glow:** small clean words build up mid-frame. One keyword drops below, uppercase, huge and glowing, with the colour changing per keyword.
- **Serif Glow:** delicate italic serif narration (Instrument Serif) with a huge condensed keyword (Anton) in deep red glow.
- **Lyrical Stack:** lowercase Poppins stacked in a tight, left-aligned block. Key words are big and yellow, filler words small and white beside them. Best at 16:9 and for song or intro sequences.

Keywords are picked automatically: function words in English and Hinglish are skipped, and longer content words and numbers are preferred. The pick is spread evenly and is deterministic.
Mark a keyword with **E** in the editor, or `--emphasis` in the CLI. Switching off an auto-picked keyword sticks.

Other options:
- **Emojis:** the transcribe panel or `--emojis` adds a matching emoji to at most one word per caption. Edit or remove it per word.
- **Audio enhancement:** the transcribe panel or `--enhance` runs a high/low-pass filter, FFT denoise and loudness normalisation on the audio fed to Whisper only. The exported video keeps the original audio.

## CLI

```bash
captioner caption talk.mp4 --preset dynamic-pop --emphasis "money,never" --subs srt,ass --json
captioner caption vlog.mp4 --language hi --script roman --preset desi-creator
captioner transcribe talk.mp4 -o talk.transcript.json --model large-v3
captioner render talk.captioner.json --input talk.mp4 -o out.mp4 --preset karaoke
captioner overlay talk.captioner.json -o captions.mov
captioner subs talk.captioner.json --format ass -o talk.ass
captioner still talk.captioner.json --at 3.2 -o frame.png
captioner presets
captioner doctor
```

`--style '<json>'` deep-merges overrides into the preset, for example `'{"colors":{"active":"#FFD400"},"layout":{"y":0.6,"maxWords":3}}'`.

### Using it from Claude Code

The skill lives at `.claude/skills/captioner/SKILL.md`. It is active automatically when Claude Code runs inside this repo.
To use it from any folder, copy it to `~/.claude/skills/captioner/` and run `npm link -w @captioner/node`.
Then ask something like *"caption ~/Videos/talk.mp4 like a Reel, highlight the key words"*.
Claude picks a preset, renders, checks stills and fixes mistranscriptions.

## Using the output in other editors

| Editor | Best option |
|---|---|
| **DaVinci Resolve** | Export **Transparent overlay (.mov, ProRes 4444)** and drop it on a track above the video. It keeps every animation. Or import the **SRT** as a subtitle track if you want editable text, without the animation. |
| **CapCut** | Use the burned-in **MP4**, or the transparent overlay on a layer above (check that your CapCut version keeps the alpha channel). Or use CapCut's caption import with the **SRT**. |
| **Cutline Studio** | **Timeline JSON** ([schema](docs/timeline-json.md)) has every word timing and the full style. Reuse `@captioner/core`'s `CaptionRenderer` to draw identical captions in Cutline's canvas. |
| **Players / YouTube** | SRT, WebVTT (word-timed VTT available), or ASS for styled playback in mpv/VLC. |

## How it works

- **One renderer for preview and export.** `CaptionRenderer` draws to a Canvas 2D context: the browser canvas in the editor, `@napi-rs/canvas` on the server.
  Every animation (pop, spring, bounce, slide-up, fade, typewriter, karaoke wipe, active-word scale and colour, emphasis) is a pure function of the video timestamp.
  So seeking, pausing and replay are deterministic, and the MP4 matches the preview.
  The preview lays captions out in the export frame's coordinate space and scales them to the display.
- **Export.** Caption frames are rendered at the output size and piped as raw RGBA into FFmpeg.
  FFmpeg scales and crops the source, overlays the captions, encodes H.264 and AAC, and muxes.
  A frame whose visual state matches the previous one reuses its pixels, so still stretches cost almost nothing.
  Progress is real (frames written) and includes an ETA.
- **Layout.** Captions are grouped by sentence ends, pauses, a word budget, a character budget and clause boundaries, with orphan merging.
  Lines are balanced to minimise the widest line and shrink to fit, leaving room for the biggest pop scale.
  The caption block is clamped to the safe area.
- **Editing.** All edits are pure functions over the project with undo and redo.
  Word text changes keep the timing and the original text. Caption splits and merges switch grouping to manual breaks, which survive preset changes.
- **Jobs.** An in-process queue with de-duplication of identical in-flight requests, cancellation (kills ffmpeg or Python), bounded automatic retry and manual retry.
  Progress stays `null` unless it is actually measured.

## API

Set `CAPTIONER_USERS="alice:token1,bob:token2"` to require bearer tokens.
Without it, the server runs in single-user local mode. It binds to 127.0.0.1 by default, so keep it there.

| Method | Path | |
|---|---|---|
| GET | `/api/projects` | the caller's projects |
| POST | `/api/projects` | multipart `file`. Validated by extension and ffprobe, and builds a preview proxy when needed. |
| GET / PUT / DELETE | `/api/projects/:id` (`PUT …/doc`) | read / save (validated) / delete |
| GET | `/api/projects/:id/media` | source or proxy, with range requests |
| POST | `/api/projects/:id/transcribe` | `{provider, language, script, model}` → job |
| POST | `/api/projects/:id/export` | `{format: mp4\|mov\|webm\|srt\|vtt\|vtt-words\|ass\|json, resolution, fps, crf}` → job |
| GET | `/api/projects/:id/exports/:file` | download |
| GET / POST | `/api/jobs/:id`, `/cancel`, `/retry` | job status and control |

Other users' projects return 404. Mutations are rate-limited per user (`rateLimit`, default 120/min).
Limits: `CAPTIONER_MAX_UPLOAD_MB` (4096), `CAPTIONER_MAX_DURATION_SEC` (10800). Data lives in `CAPTIONER_DATA_DIR` (default `~/.captioner/data`).

## Tests

```bash
npm test
npm run typecheck
CAPTIONER_TEST_WHISPER=1 CAPTIONER_TEST_SPEECH=clip.mp4 npm test
```

The last command adds an optional test against the real Whisper model.

What the suites cover:

- **Core:** word-timestamp parsing (faster-whisper, OpenAI, WhisperX, SRT), script detection and graphemes, transliteration, grouping, layout and safe areas, animation determinism, seeking, transcript edits and undo, preset switching, and SRT/VTT/ASS output.
- **Pipeline:** a full integration test (sample video → transcribe → animated MP4). It checks that the file exists, decodes cleanly, has the right duration, size and audio, and that caption pixels match the renderer. It also covers transparent ProRes, cancellation and subtitle files.
- **Server:** auth, cross-user isolation, upload validation, the full API workflow, path traversal, parameter validation and rate limiting.

## Status and known gaps

Built and verified locally on Windows 11 with an RTX 4060: GPU Whisper, the CLI, the web editor (transcribe → edit → preset → export), hosted editor ↔ local companion pairing, 74 tests.

Not done yet:

- **Server-side processing for online users** is deliberately out of scope: the online editor uses each user's own machine through the local companion. There is no Dockerfile or cloud queue.
- **Resumable uploads.** Uploads are a single multipart request with byte-level progress. tus or S3 multipart would be the next step.
- **Waveform in the timeline, multi-speaker labels in the UI, and ESLint.** Typechecking is strict `tsc` only.
- **Real Hindi audio.** The Hindi/Hinglish path is tested with unit tests and rendered output, not with real Hindi speech (no Hindi TTS voice was available).
