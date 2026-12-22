<div align="center">

<img src="docs/banner.jpg" alt="Cutline Studio: the editor window and two vertical videos made with it" width="100%">

**A free, open-source video editor. Cut on a real timeline, or describe the edit in a chat and watch it happen as ordinary, undoable changes.**

[![CI](https://img.shields.io/github/actions/workflow/status/vaibhavhariramani/cutline-studio/ci.yml?branch=main&label=CI&color=22c3a6&labelColor=151b21)](https://github.com/vaibhavhariramani/cutline-studio/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/vaibhavhariramani/cutline-studio?label=release&color=22c3a6&labelColor=151b21)](https://github.com/vaibhavhariramani/cutline-studio/releases)
[![Downloads](https://img.shields.io/github/downloads/vaibhavhariramani/cutline-studio/total?label=downloads&color=22c3a6&labelColor=151b21)](https://github.com/vaibhavhariramani/cutline-studio/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-22c3a6?labelColor=151b21)](LICENSE)

[![Electron 44](https://img.shields.io/badge/Electron-44-8b5bd6?logo=electron&logoColor=white&labelColor=151b21)](https://www.electronjs.org)
[![React 19](https://img.shields.io/badge/React-19-8b5bd6?logo=react&logoColor=white&labelColor=151b21)](https://react.dev)
[![Platforms](https://img.shields.io/badge/platforms-Windows%20%7C%20web%20demo%20%7C%20Docker-8b5bd6?labelColor=151b21)](#-get-the-app)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-ff4d6d?labelColor=151b21)](CONTRIBUTING.md)
[![Stars](https://img.shields.io/github/stars/vaibhavhariramani/cutline-studio?label=stars&color=ff4d6d&labelColor=151b21)](https://github.com/vaibhavhariramani/cutline-studio/stargazers)

[![Try the web demo](https://img.shields.io/badge/Try_the_web_demo-22c3a6?style=for-the-badge&logo=googlechrome&logoColor=white)](https://vaibhavhariramani.github.io/cutline-studio/)
[![Download for Windows](https://img.shields.io/badge/Download_for_Windows-8b5bd6?style=for-the-badge)](https://github.com/vaibhavhariramani/cutline-studio/releases)
[![Run with Docker](https://img.shields.io/badge/Run_with_Docker-ff4d6d?style=for-the-badge&logo=docker&logoColor=white)](#-run-with-docker)

</div>

## ✨ Features

| | Feature | What it does for you |
|:-:|---|---|
| 🎞 | **Multi-track timeline** | Move, trim, split and snap video, text, captions, effects and sound, with filmstrips, waveforms and full undo. |
| 💬 | **Edit by asking** | Type "zoom in whenever I say *important*" and the assistant does it with the editor's own tools (bring your own Anthropic API key). |
| 🤫 | **Remove silences** | Find every pause in a talking clip and cut them all in one step, with captions and overlays kept in time. |
| 📝 | **Auto captions** | Word-by-word animated captions in 13 styles, made on your computer, including Hindi and Roman Hinglish. |
| 🥁 | **Beat markers** | Mark the beats of a song so your cuts snap to the music. |
| 🎨 | **Filters, LUTs and effects** | 18 looks, your own `.cube` files, blur, glow, grain and more, on one clip or across everything. |
| 🔀 | **24 transitions** | Dissolves, whips, wipes and circles that look the same in the preview and the export. |
| ❄️ | **Freeze, mirror and speed** | Hold a frame, flip a shot or run it from 0.25× to 4×, and later clips make room. |
| ◆ | **Keyframes** | Animate position, scale, rotation and opacity by dragging in the preview. |
| 📤 | **Export or carry on elsewhere** | Save an MP4 at full quality, or send the timeline to CapCut or DaVinci Resolve. |

Everything in detail: [the guide](docs/GUIDE.md).

## 📸 Screenshots

| Edit on the timeline | Cut out every pause |
|:-:|:-:|
| ![The editor with a travel video open](docs/screenshots/editor-light.jpg) | ![Remove silences found five pauses](docs/screenshots/silences-light.jpg) |
| **Animated captions** | **Filters and effects** |
| ![The captions panel and word list](docs/screenshots/captions-light.jpg) | ![The filter library and effect settings](docs/screenshots/filters-light.jpg) |
| **Snap cuts to the beat** | **Pick up where you left off** |
| ![Beat markers on the ruler](docs/screenshots/beats-light.jpg) | ![The home page with recent projects](docs/screenshots/home-light.jpg) |

<details>
<summary><b>🌙 Dark mode</b></summary>
<br>

| Editor | Transitions |
|:-:|:-:|
| ![The editor in the dark theme](docs/screenshots/editor-dark.jpg) | ![The transition library in the dark theme](docs/screenshots/night-dark.jpg) |

</details>

<details>
<summary><b>🖥 Captioner, the caption editor in your browser</b></summary>
<br>

![Captioner with a vertical video and karaoke captions](docs/screenshots/captioner.jpg)

</details>

<sub>Taken from the running app. The sample video was drawn, spoken and scored for this project.</sub>

## 📲 Get the app

| Platform | How | Notes |
|---|---|---|
| 🪟 **Windows 10 / 11** | [Download the installer](https://github.com/vaibhavhariramani/cutline-studio/releases) | Not signed yet, so Windows may warn: choose *More info → Run anyway*. |
| 🌐 **Any browser** | [Open the web demo](https://vaibhavhariramani.github.io/cutline-studio/) | The real editor with a sample project. Your files stay in the tab. Export and the assistant need the desktop app. |
| 🐳 **Docker** | [Run Captioner](#-run-with-docker) | The caption editor only: upload a video, caption it, download an MP4. |
| 🐧 **Linux** | [Build from source](#-build-from-source) | Editing and exporting work from source. No package yet. |
| 🍎 **macOS** | [Build from source](#-build-from-source) | Not tested yet. Reports are welcome. |

## 🐳 Run with Docker

```bash
docker run --rm -p 127.0.0.1:5180:5180 -v captioner:/data ghcr.io/vaibhavhariramani/cutline-studio
```

Open <http://localhost:5180>. This runs **Captioner**, the caption editor that shares its engine with Cutline Studio. The speech model downloads the first time you transcribe, then stays in the `captioner` volume.

## 🛠 Build from source

You need [Node.js 24](https://nodejs.org).

```bash
git clone https://github.com/vaibhavhariramani/cutline-studio.git
cd cutline-studio
npm install
npm run dev:app        # build the page and start the desktop app
```

| Command | Does |
|---|---|
| `npm test` | Run every package's tests |
| `npm run typecheck` | Check the TypeScript packages |
| `npm run dist` | Build the Windows installer into `release/` |
| `npm run build:demo` | Build the web demo into `dist-demo/` |

If npm skipped install scripts, run `node node_modules/electron/install.js` and `node node_modules/ffmpeg-static/install.js` once.

## 🧭 How it works

```mermaid
flowchart LR
  You([You]) --> UI[Editor<br/>React]
  You --> Chat[Assistant panel]
  Chat <--> API[(Anthropic API<br/>your key)]
  Chat -->|the same undoable edits| Model
  UI --> Model[Timeline model<br/>@cutline/engine]
  Model --> Preview[Preview<br/>WebGL]
  Model --> Export[Export<br/>ffmpeg]
  Speech[whisper.cpp<br/>on your computer] --> Captions[Caption engine<br/>@captioner/core]
  Captions --> Preview
  Captions --> Export
  Export --> MP4([MP4])
  Model --> Send([CapCut / Resolve])
```

```
cutline-studio
├── src/                      the editor's interface (React), and src/demo for the browser version
├── electron/                 the desktop side: files, export, speech, assistant, send to other editors
├── packages/
│   ├── engine/               the timeline model, effects and edits, in plain TypeScript
│   ├── captions/             caption grouping, layout, animation and subtitle files
│   └── captioner-node/       the captioner command line and local server
├── apps/captioner-web/       the captioner web editor
├── services/transcribe/      the faster-whisper helper (Python)
└── docs/                     guide, captioner manual, signing and store notes
```

**The clever part** is that the preview and the export never share a renderer, yet they match. The preview has to be instant, so it draws with WebGL. The export has to be exact, so it is an ffmpeg filter graph. Both are worked out from the same small model: colour effects are turned into one lookup table used by both, transitions use the same formulas on each side, and captions are drawn by the same code. The assistant goes through that model too. It never touches a file or a pixel, only calls the edits you could make by hand, so everything it does shows on the timeline and Ctrl + Z takes it back.

## 🗺 Roadmap

- [x] Multi-track timeline, keyframes, effects, LUTs and transitions
- [x] Auto captions on your own computer
- [x] Send to CapCut and DaVinci Resolve
- [x] Silence removal, beat markers and freeze frames
- [x] Light theme and web demo
- [ ] Signed Windows installer
- [ ] macOS and Linux packages
- [ ] Effect strength keyframes
- [ ] Smooth slow motion
- [ ] Export in the browser demo

Have an idea? [Open a feature request](https://github.com/vaibhavhariramani/cutline-studio/issues/new/choose).

## 🤝 Contributing

Bug reports, ideas and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) gets you from a clone to a pull request, and the [Code of Conduct](CODE_OF_CONDUCT.md) applies everywhere in the project.

## 🔐 Privacy & security

- No account, no analytics, no telemetry. Projects, media and exports stay on your computer.
- Captions are made locally. The speech engine is downloaded once, when you ask for it.
- The assistant is optional. When you use it, your message, facts about the project and sometimes a small picture of the frame go to Anthropic with your own API key. Your video files are not uploaded. The key is encrypted with your system's own data protection.

Read the [privacy policy](PRIVACY.md). To report a vulnerability, see [SECURITY.md](SECURITY.md).

## 📄 License

[MIT](LICENSE) © Vaibhav Hariramani. The installer also contains ffmpeg and ffprobe, which are licensed separately under the GPL: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

<div align="center">
<br>

**If Cutline Studio saves you an evening of editing, please ⭐ the repo. It helps other people find it.**

[Web demo](https://vaibhavhariramani.github.io/cutline-studio/) · [Releases](https://github.com/vaibhavhariramani/cutline-studio/releases) · [Guide](docs/GUIDE.md) · [Report a bug](https://github.com/vaibhavhariramani/cutline-studio/issues/new/choose)

</div>
