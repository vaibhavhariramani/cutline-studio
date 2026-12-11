# Cutline Studio: technical assessment and roadmap

Written 2026-12-09 against `main` at `c081187` plus the uncommitted "Send to CapCut / DaVinci Resolve" work in the
working tree. It answers the product brief (CapCut-style redesign, captions, interchange, AI, offline, desktop and mobile)
by looking at what the code does today, then proposes an order to build the rest in.

Nothing in this document has been implemented yet. It is the plan to agree on first.

---

## 1. What exists today

Cutline is further along than "early prototype": the editing core is real. What it lacks is polish, breadth and platforms.

| Area | State | Where |
|---|---|---|
| **Stack** | Electron 44, React 19, Vite 8, plain JavaScript (no TypeScript), hand-written CSS, ffmpeg-static / ffprobe-static, Anthropic SDK | `package.json` |
| **Project model** | One JSON `.cutline` file, `VERSION = 1`. Tracks (`video`, `text`, `effect`, `audio`), clips with in/out/speed/volume/opacity, transform, keyframes (linear/smooth/hold), fades, effects stack, transitions. Pure edit functions. | `src/shared/timeline.js` |
| **Undo/redo** | Snapshot history (150 steps), live-drag preview then commit | `src/store.js` |
| **Timeline** | Multi-track, move/trim/split, drag between tracks, snapping, zoom, mute/hide/lock tracks | `src/components/Timeline.jsx` |
| **Preview** | HTML video elements composited with WebGL; drag/scale in preview; proxy copies for heavy media | `src/components/Preview.jsx`, `src/lib/gl.js` |
| **Colour and effects** | 18 filters, `.cube` LUTs, Adjust (exposure…fade), colour wash, blur, motion blur, RGB split, vignette, grain, sharpen, glow, all with strength. Colour folds into one 3D LUT per clip; the same maths drives the preview and the export. Effect clips on effect tracks. | `src/shared/effects.js` |
| **Transitions** | 24, using ffmpeg xfade formulas in both the preview and the export | `effects.js`, `export.cjs` |
| **Text** | 4 presets (title, caption, lower third, plain), stroke/box/shadow, `*accent*` words. Rendered to images so the export matches the preview. | `src/lib/textRender.js` |
| **Export** | ffmpeg filtergraph in ~10 s chunks joined losslessly; NVENC when present; −14 LUFS option | `electron/export.cjs` |
| **AI** | Claude agent in the main process (key stays out of the page), ~15 tools executed by the editor as undoable edits, `get_frame` for vision, chat saved in the project | `electron/agent.cjs`, `src/agentTools.js` |
| **Interchange (export direction, uncommitted)** | "Send to CapCut" writes a CapCut desktop draft (trims, speed, volume, fades, transforms and keyframes, text, audio; colour and effects baked into clip files; transitions matched to ones CapCut already has). "Send to Resolve" writes FCPXML 1.10 plus a Lua placement script. | `electron/handoff/*` |
| **Interchange (import direction)** | Imports the talking-head pipeline, the older HTML reel editor and Hyperframes. No CapCut or Resolve import. | `electron/import-*.cjs`, `hyperframes.cjs` |
| **Home** | Recent projects with thumbnails; disk scan for AI-assisted projects | `src/components/Home.jsx`, `electron/scan.cjs` |
| **Packaging** | Windows NSIS installer and an MSIX/appx for the Microsoft Store; signing documented but not done | `package.json` › `build`, `docs/SIGNING.md` |
| **Tests** | **None.** No unit tests, no CI. | |

Size: about 3,400 lines of renderer code and 2,400 of main-process code. That's small and readable, which makes now a good
time to restructure before it grows.

### Partially done
- **Opacity keyframes** play in the preview but don't export. Effect strength isn't keyframable.
- **Speed** repeats or drops frames (no frame blending or optical flow); no speed curves; no reverse.
- **Text** has no in/out/loop animations and uses installed system fonts only. That breaks portability across machines, and it will be worse across platforms.
- **The handoff code** is written but uncommitted and untested against current CapCut/Resolve builds.
- **The agent** hasn't been tested against the live API (per the README).

### Missing (relative to the brief)
- **Transcription and captions:** nothing in Cutline yet. A separate engine was built in the `captioner` project (see §4).
- **CapCut-style shell:** left category rail with asset grids, clip filmstrips and audio waveforms on the timeline, a toolbar above the timeline, ripple delete, a magnetic main track, multi-select, tabbed inspector, multiple timelines per project.
- **Stickers,** text animations, VHS/glitch looks, chroma key, masks, crop, mirror, freeze frame, reverse, audio clean-up and ducking, before/after compare.
- **CapCut draft import,** Resolve import, OTIO.
- **MCP server and other AI providers:** ChatGPT/OpenAI, local models.
- **Platforms:** macOS, Linux, iOS, Android. CI, auto-update and crash logging.

### Needs refactoring before it scales
1. **The engine lives inside the Electron app.** `src/shared/` is already pure and shared with the exporter, which is the right instinct. It needs to become its own package so mobile, the MCP server, interchange and tests can use it without the UI.
2. **Three places will draw the same picture.** WebGL draws the preview, an ffmpeg filtergraph draws the export, and a mobile renderer would be a third. Keeping "same maths in two languages" in step is the biggest long-term correctness risk (see the decision in §3).
3. **No types and no tests on the data model.** A file format meant to move between Windows, iPhone and Android needs a schema, migrations and round-trip tests.
4. **Media paths are absolute.** Cross-device projects need relative paths, relinking and an optional bundle (project plus media).
5. **Agent tools are defined twice:** schemas in `agent.cjs`, behaviour in `agentTools.js`. One registry should feed the in-app agent, an MCP server and any other provider.

---

## 2. CapCut and DaVinci Resolve compatibility

**CapCut desktop drafts:**
- **Format:** on this machine (CapCut 6.5, schema `new_version 195.0.0`), `draft_content.json` is plain JSON.
  - It has `tracks[].segments` and `materials.{videos,audios,texts,effects,speeds,canvases,material_animations,…}`. Times are in microseconds.
  - One draft holds several timelines (`Timelines/<id>/draft_content.json`, ordered by `timeline_layout.json`). Those are the "Reel 1 / Reel 2" tabs.
- **Encryption:** some CapCut/JianYing builds and regions encrypt drafts. Detect that and stop with a clear message; don't attempt to decrypt.
- **What carries over cleanly:** media clips with trims, speed (constant), volume, position/scale/rotation/opacity and their keyframes, text content, audio tracks, track order, canvas size and fps.
- **What carries over approximately:** text styling, by mapping the basics (font name, size, colour, stroke, shadow). Fonts that came from CapCut's store won't exist outside CapCut.
- **What doesn't carry over:**
  - CapCut filters, effects, transitions, stickers and text animations are downloaded, licensed CapCut assets identified by resource ids. We can't render them, and we must not copy those assets into Cutline exports.
  - Map known names to the nearest Cutline equivalent (e.g. "Mix" → cross dissolve) and list the rest in an import report.
  - Speed curves get sampled to a constant speed or a set of segments. Masks, chroma key, AI cutouts and "smart" features are listed as unsupported.
- **Safety:** import reads a copy. Never write into `com.lveditor.draft`; Send-to-CapCut already writes a new draft folder.
- **Version drift:** CapCut changes this schema without notice. Keep a fixture of real drafts per CapCut version and run the importer against them in tests.
- **Legal:** reading and writing the user's own project files for interoperability is reasonable. Bypassing CapCut Pro, DRM or encryption, or redistributing CapCut's assets, is not. The plan does none of these.

**DaVinci Resolve:**
- **`.drp` project files and the project database** are proprietary. Don't target them.
- **Interchange formats:** Resolve imports and exports **FCPXML** (already written by Send to Resolve), **EDL**, **AAF** and **OpenTimelineIO** (`.otio`, native since Resolve 18.5).
- **Plan:**
  - Import FCPXML and OTIO, covering timelines, tracks, clips, trims, speed, transforms, cross dissolves and markers.
  - Export OTIO alongside FCPXML. OTIO is plain JSON with a stable schema, so it can be written from JS without the C++ library.
- **What doesn't carry over:** Resolve colour grades (node trees), Fusion compositions, Fairlight effects and Resolve titles appear as unsupported in the report.
  - Where needed, the existing Lua script route (Workspace › Scripts, which works in the free version) can add placement details FCPXML loses.

**Deliverable:** a written compatibility matrix (supported / approximate / unsupported per feature and per format) shipped
with the importers and shown in each import report.

---

## 3. Key technical decisions

### 3.1 Speech-to-text engine (evaluated, not assumed)

| Engine | Accuracy | Word timestamps | Languages (incl. Hindi/Hinglish) | Runs on | Licence | Fit |
|---|---|---|---|---|---|---|
| **whisper.cpp** (Whisper large-v3 / turbo, small, base) | Same models as below, near-identical accuracy | Token-level, plus DTW alignment option | 99, Hindi yes; Hinglish as Whisper does it | **C/C++, one binary: CPU, CUDA, Vulkan, Metal, Core ML; builds for iOS and Android** | MIT | **Recommended default everywhere.** No Python to bundle; the same engine on all five platforms. |
| faster-whisper (CTranslate2) | Same models, fastest on NVIDIA | Yes (cross-attention) | 99 | Python plus CTranslate2; CUDA/CPU | MIT | Best desktop speed on NVIDIA, but bundling Python plus CUDA libraries in an installer is heavy (hundreds of MB to GBs). Keep it as an optional "GPU power" backend through the captioner companion. |
| WhisperX | Whisper plus wav2vec2 forced alignment | **Best word boundaries** | Alignment models exist for ~30 languages; Hindi yes | Python, PyTorch | BSD-2 (alignment models vary; pyannote diarization is gated) | Optional refinement pass on desktop. Too heavy to bundle. |
| NVIDIA Parakeet TDT 0.6B (v2/v3) | Excellent for English and European languages | Yes, very good | v2 English; v3 25 European languages. **No Hindi.** | NeMo / ONNX via sherpa-onnx | CC-BY-4.0 | Fast English option later. Not a default for an Indian creator audience. |
| Moonshine, Distil-Whisper | Good for English, very fast | Yes | English only | ONNX / CT2 | MIT | Possible on-device "quick draft" for English on phones. |
| AI4Bharat IndicConformer / Indic models | Strong on Indian languages | Varies | Indian languages | NeMo / ONNX | Check per model | Worth benchmarking for Hindi accuracy. |
| Vosk | Lower | Yes | Many, small models | Everywhere | Apache-2.0 | Fallback for very weak devices only. |
| Meta MMS | Good, broad | CTC | 1,100+ | PyTorch | **CC-BY-NC (non-commercial)** | Excluded by licence. |

**Recommendation:**
- **Default:** whisper.cpp with `large-v3-turbo` on capable machines, `small` on CPUs and phones.
- **Optional:** faster-whisper / WhisperX through the existing captioner companion for NVIDIA desktops.
- **Hinglish:** keep the captioner's output-script handling (Roman prompt plus transliteration).
- **Before locking this in:** run a 30-minute benchmark on real Hinglish clips: word error rate, timestamp error and speed per backend.

### 3.2 One renderer or three? (needs your decision)
- **Today:** WebGL draws the preview, and an ffmpeg filtergraph draws the export, using the same formulas written twice.
- **Mobile can't use either export path as-is.** ffmpeg-kit was retired in 2025. GPL ffmpeg also conflicts with App Store terms.
- **Option A (recommended, after a spike): one WebGL/WebGPU renderer for both preview and export.**
  - Frames are encoded with **WebCodecs** (hardware H.264/HEVC) and muxed in JS, e.g. with mediabunny.
  - It runs the same in Electron, Android WebView/Chrome and iOS WKWebView.
  - Preview equals export by construction, and the captioner's canvas renderer drops straight in.
  - Desktop keeps ffmpeg for decoding odd formats, proxies, loudness and audio mixing.
  - **Risks:** 4K/long exports in a WebView on iOS (memory, encoder availability). The spike must prove a 60 s 1080p export on a mid-range iPhone and Android phone.
- **Option B: keep ffmpeg export on desktop, and write native exporters on mobile** (AVFoundation custom compositor on iOS, Media3 Transformer with GL effects on Android).
  - It's proven technology, but it means three implementations of every effect and transition to keep identical.

### 3.3 Mobile stack
- **Recommended: Capacitor** (the same React/TypeScript codebase in a native shell) **with a separate touch-first, VN-style UI.**
  - The engine, effects maths, captions, AI tools and interchange code are all shared.
  - Native plugins cover file and media access, whisper.cpp and (if Option B) export.
- **Rejected options:**
  - **Flutter:** it would mean rewriting the engine in Dart, so nothing would be shared.
  - **React Native:** it shares the engine but not the DOM/WebGL preview, so it's more work than Capacitor for this app.
- **Risk:** WebView video decoding performance with many layers on low-end Android. Mitigate with proxies (already a concept) and a per-device layer cap.

### 3.4 AI integration
1. **One tool registry,** in the engine package: JSON schemas plus pure handlers over the project. The in-app agent, MCP and tests all use it.
2. **Provider interface for the in-app chat:**
   - Anthropic (exists).
   - OpenAI (Responses API with function calling). This is how ChatGPT users get in-app editing.
   - Optional local models through Ollama/LM Studio, for offline use (weaker, but free).
3. **MCP server shipped with the desktop app** (stdio, plus local HTTP on 127.0.0.1 with the pairing model proven in captioner).
   - Claude Desktop and Claude Code can then edit the open project.
   - ChatGPT's MCP connectors expect a remote HTTPS server, so for ChatGPT the in-app OpenAI provider is the practical route. Document that honestly.
4. **Higher-level tools the brief asks for:**
   - `transcribe`, `remove_silences` (ffmpeg silencedetect plus transcript gaps), `find_moments` (transcript search), `auto_reel` (hook selection from the transcript, then cuts to a target length), `apply_caption_style`, `apply_lut`, `beat_markers`.
   - Each one produces ordinary, undoable edits.
5. **AI stays optional.** Nothing in core editing requires a key or a network.

### 3.5 Captions: reuse the captioner engine
The `captioner` project (built separately) already has:
- Word-level transcript models and editing (split/merge/retime/undo).
- Script-aware grouping and layout.
- A deterministic canvas animation engine (pop, spring, bounce, karaoke wipe, typewriter, hero keywords with glow).
- 13 presets, including three modelled on Kalakar-style reference videos.
- SRT/VTT/ASS export and auto emojis.
- 40+ unit tests.

Bring it in as a package rather than rewriting it. A **caption track** holds caption clips whose words come from a
transcript; the preview and export draw them with `CaptionRenderer`.

---

## 4. Roadmap

Ordered by impact, dependencies and risk. Sizes are relative (S ≈ days, M ≈ 1–2 weeks, L ≈ 3–5 weeks for one developer
working with Claude). Every phase ends with tests passing and its features working end to end, not just visible in the UI.

| # | Phase | Size | Why now | Done when |
|---|---|---|---|---|
| **0** | **Foundations.** Land the Send-to work. Monorepo with `packages/engine` (timeline, effects, edits, tool registry), TypeScript for the engine, Vitest, GitHub Actions (test plus Windows build). Format v2 with migrations: relative media paths, `timelines[]` for multiple timelines, and a `captions` track kind; v1 files still open. | M | Everything else depends on it; cheapest while the code is small. | Old `.cutline` files open unchanged; engine has round-trip tests; CI green. |
| **1** | **CapCut-style desktop shell.** Left icon rail (Media, Audio, Text, Captions, Stickers, Effects, Transitions, Filters, Adjust, LUTs) with visual asset grids and live previews. Toolbar above the timeline (split, delete, ripple delete, freeze, reverse, crop, mirror). Clip filmstrips and waveforms. Magnetic main track, multi-select, ripple. Tabbed inspector (Video / Audio / Speed / Animation / Adjust). Timeline tabs. Aspect-ratio and quality menus and before/after in the preview. Design tokens and a small component kit. | L | Biggest visible gap; mostly UI over an engine that already works. | Side-by-side walkthrough of a full reel edit matching the CapCut workflow; every control changes the export. |
| **2** | **Captions.** Captioner engine as a package; caption track in timeline and export. Bundled whisper.cpp (model download on first use, CPU fallback). Captions panel: generate, edit words, retime, split/merge, keyword and emoji controls, preset gallery. SRT/VTT/ASS export. Hinglish benchmark. | L | Highest-priority feature in the brief, and the engine already exists. | A real Hinglish talking-head clip goes from transcription to styled captions to an exported MP4 offline; preview matches the export. |
| **3** | **AI everywhere.** Single tool registry; OpenAI provider; MCP server; new tools (transcribe, remove silences, auto reel, caption style, LUT). Live API tests with recorded fixtures. | M | Core to the vision; cheap once Phase 0 exists. | The brief's "30-second cinematic reel" prompt produces an editable timeline through both Claude and OpenAI; Claude Desktop edits the open project over MCP. |
| **4** | **Interchange.** CapCut draft import (copy, map, report, choose timeline). FCPXML and OTIO import. OTIO export. Compatibility matrix. Fixtures from real drafts. | M | Requested; feasible because drafts are plain JSON here. | Your `mathura-vrindavan` draft opens with all clips, trims, keyframes and text; Resolve round-trips through OTIO; unsupported items are listed, never silently dropped. |
| **5** | **Creative toolkit.** Text in/out/loop animations and title presets. Open-licence stickers (OpenMoji / Twemoji and Lottie). VHS, glitch, chroma key, masks, crop. Speed curves and reverse; optional frame interpolation. Keyframable effect strength and opacity export. Audio: denoise, ducking, beat markers. More LUT packs (with clear licences). | L | Breadth after the core is solid. | Each feature is covered by a preview/export parity test. |
| **6** | **Desktop platforms and release.** macOS (universal DMG, signed and notarised) and Linux (AppImage, deb, rpm) builds. Per-platform ffmpeg binaries. electron-updater. Crash reporting to a local log (opt-in upload). Release workflow with notes. | M | Can start in parallel with Phase 1; mostly configuration and testing. | Clean installs launch and export on Windows 11, macOS (Apple Silicon and Intel) and Ubuntu; releases are built by CI from a tag. |
| **7** | **Renderer spike, then mobile.** Prove Option A or B on real phones. Capacitor apps with a VN-style UI (home, big preview, compact timeline, scrolling tool bar, pinch zoom). whisper.cpp plugin. Exports at 720p–4K and 24/30/60 fps where the device allows. Signed APK/AAB and a TestFlight build. | L+ (spike S) | Largest and riskiest; depends on Phases 0–2. | The same project edits on Windows and an iPhone; exports match; installers are produced by CI. |
| **8** | **Moving projects between devices.** Portable `.cutlinepkg` bundles (project plus media or proxies), relinking, sync through a user-chosen folder (iCloud Drive, Google Drive, Dropbox, USB). Optional cloud later. | M | Needed once mobile exists. | A project started on Android finishes on macOS without missing media. |

**Running alongside throughout:** keep the README's "what has been tested" honest per release, and keep the
compatibility matrix and the licence notices (ffmpeg GPL on desktop, model licences, sticker and LUT pack licences) current.

---

## 5. Risks and constraints

| Risk | Effect | Mitigation |
|---|---|---|
| CapCut changes or encrypts its draft format | Import breaks without warning | Versioned fixtures; detect and explain; Send-to stays usable |
| Preview/export drift (two or three renderers) | "Looks different after export" bugs | Renderer decision §3.2; frame-diff parity tests in CI |
| GPL ffmpeg on app stores | iOS (and possibly Microsoft Store) rejection | No ffmpeg in mobile builds; native or WebCodecs encode; keep the desktop ffmpeg as a separate executable with source notice |
| Apple signing | Can't ship macOS/iOS without it | Apple Developer Program ($99/yr) and macOS CI runners |
| Large models in installers | Huge downloads | Download models on first use with a checksum; a small default model; works without them for non-caption editing |
| Low-end phones | Laggy preview | Proxies, layer limits, lower preview resolution |
| Fonts | Text differs across machines and platforms | Bundle a set of open fonts (OFL) and embed font references in projects |
| One developer, huge scope | Half-finished features | Phases ship independently; nothing merges as UI-only |

---

## 6. Decisions needed before Phase 0
1. **Monorepo merge:** fold `captioner` into this repo as `packages/captions` (recommended), or keep it as a dependency.
2. **TypeScript:** migrate the engine to TypeScript (recommended) or keep JS with JSDoc types.
3. **Mobile renderer path:** run the spike first (recommended) or commit now to native exporters.
4. **Apple Developer and Google Play accounts:** set up when Phase 6/7 starts.
5. **Priority:** after Phase 0, start with UI (Phase 1) or captions (Phase 2)?
