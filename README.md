# Cutline Studio

A timeline video editor for Windows with a Claude assistant built in. Edit by hand on a
multi-track timeline, or describe the edit ("put a title over the first three seconds", "zoom
in whenever I say *important*") and let Claude make it with the editor's own tools. Every change
it makes is an ordinary, undoable edit you can see on the timeline.

**Status: 0.1.0, early.** It works end to end on the machine it was built on (see
[What has been tested](#what-has-been-tested)). Expect rough edges.

## What it does

- **Multi-track timeline**: video, text and audio tracks; move, trim and split clips; drag
  between tracks; snapping; zoom with Ctrl + wheel; mute, hide and lock tracks; undo / redo.
- **Keyframes**: position, scale, rotation and opacity, with linear, smooth or hold (jump)
  easing. Set them in the inspector, with the K key, or by dragging the clip in the preview while
  keyframes exist.
- **Preview**: drag a clip to move it, drag its corner to scale it, scroll to zoom it. Large or
  non-browser media (4K, ProRes, .mov) get small preview copies in the background; video with
  transparency gets a transparent preview copy.
- **Text**: title, caption, lower-third and plain styles; outline, box, shadow; `*word*` shows
  a word in the accent colour. What you see in the preview is exactly what is exported.
- **Filters, LUTs and effects, each with a strength**: 18 built-in filters (Teal & orange,
  Cinematic, Film fade, Noir…), your own 3D LUTs (`.cube`), Adjust (exposure, contrast,
  highlights, shadows, saturation, vibrance, temperature, tint, fade), Colour wash, Blur, Motion
  blur, RGB split, Vignette, Film grain, Sharpen and Glow. Put them on a clip, or on an **effect
  clip** on an effect track, which changes everything below it for as long as it lasts (fade it
  in and out, set its mix). The preview draws with WebGL using the same maths as the export.
- **Transitions**: 24, including cross dissolve, dip to black, flash, whip, push, zoom, wipes,
  circle and clock wipes, pixel dissolve. Drag one onto a cut, or pick it in the Inspector; set
  its length. They use ffmpeg's xfade formulas in both the preview and the export.
- **Media panel like CapCut's**: thumbnails and waveforms; click a file to play it in the viewer,
  mark in and out (I / O), and add just that part to the timeline.
- **Claude assistant**: chat in the side panel. It can read the project, find when something is
  said (from caption text), add text and media, move, trim, split and delete clips, set
  keyframes, add punch-in zooms, add and adjust effects, filters and transitions, and look at a
  frame to judge placement. The conversation is saved with the project.
- **Export**: MP4 (H.264 + AAC) at the project size, 1080p or 720p, from the original files.
  Uses the NVIDIA hardware encoder when there is one. Optional loudness levelling to −14 LUFS.
- **Send to CapCut or DaVinci Resolve** (*Send to…*, or the File menu), to carry on editing
  there. Clips keep their trims, speed, volume and fades; position, scale and rotation keep
  their keyframes. **CapCut**: a new CapCut project appears at the top of CapCut's list, with
  text as editable CapCut text; transitions become CapCut transitions you have already
  downloaded, where one matches. **Resolve**: an FCPXML timeline to import (*File › Import ›
  Timeline*, with *Use sizing information* ticked), text as transparent full-frame pictures,
  transitions as cross dissolves. Neither app can read Cutline's filters, LUTs, effects or
  effect clips, so by default they are **baked** into copies of the affected clips (in a
  `<project> - for CapCut` or `- for Resolve` folder next to the project); sending again reuses
  them. For Resolve without baking, each clip's colour comes as a `.cube` LUT and a small script
  (*Workspace › Scripts*) puts it back on the clip's first node.
- **Home page**: recent work with a thumbnail of each project, and a **scan of this computer**
  that finds AI-assisted projects already on it: Cutline projects, talking-head pipeline projects
  (one click to import), Hyperframes projects and folders worked on with Claude Code. The scan
  only reads; it skips system, program and cache folders.
- **Picks up where you left off**: autosaves a second after every change and reopens the last
  project, playhead and chat when you start it again.
- **Imports talking-head-editor projects**: a video made with the
  talking-head-editor skill pipeline (a Claude Code skill, not yet published) opens as an
  editable timeline: the source cut into its kept stretches, every graphic as a clip,
  picture-in-picture and backgrounds as their own layers, zooms as keyframes, captions as text
  clips, sound effects as audio clips.

## New in 0.2

- **Auto captions, made on this computer.** Captions tab › choose the spoken language (English, Hindi /
  Hinglish, Marathi, Bengali, Urdu, Tamil, Telugu, Gujarati, Punjabi or automatic) and the writing system
  (as spoken, Roman Hinglish or native script; never translated) › *Caption*. Speech is turned into
  word-timed captions with whisper.cpp (installed from the Captions tab on first use) or faster-whisper if
  you have it. Captions land on their own caption track.
- **13 animated caption styles,** including word-by-word pop, karaoke fill, bubbles, glow, and three
  two-tier "keyword" styles (Story Glow, Serif Glow, Lyrical Stack). Keywords are picked automatically and
  can be switched per word.
- **Caption editing in the Inspector:** click a word to jump to it, double-click to fix it, make it a
  keyword, add an emoji, start a new caption at a word or join captions, change font, size, height and
  colours, switch Devanagari ↔ Roman. Save SRT, WebVTT or styled ASS.
- **Export includes captions,** drawn by the same engine as the preview.
- **CapCut-style workspace:** icon library (Media, Audio, Text, Captions, Effects, Transitions, Filters),
  filmstrips and waveforms on timeline clips, a toolbar with delete-left / delete-right of the playhead (Q /
  W) and ripple delete (Shift + Delete), tabbed Inspector (Text / Video / Audio / Speed / Effects), canvas
  ratio menu (9:16, 16:9, 1:1, 4:5, 3:4, 21:9), full-screen preview and a hold-to-compare *Before* button.
- **Project format 2:** media paths are also stored relative to the project, so a project folder can move
  to another drive or computer. Older projects open and are upgraded; a project from a newer version is
  refused rather than damaged.

## Install

There is no published installer yet: the first release is waiting on code signing (see
[docs/SIGNING.md](docs/SIGNING.md)). Until then, build it yourself (below); `npm run dist`
produces `release/Cutline-Studio-Setup-0.1.0.exe`. An unsigned build makes Windows SmartScreen
warn about an unknown publisher: choose *More info → Run anyway*. The installer is per-user and
lets you pick the folder.

## Use the assistant

1. Create an API key at [console.anthropic.com](https://console.anthropic.com) (API keys).
2. In Cutline Studio: ⚙ Settings → paste the key → Save key.
3. Open the **✦ Assistant** tab and describe the edit.

The key is encrypted with Windows' own data protection (DPAPI, via Electron's `safeStorage`)
and stored only on your computer. It is sent only to Anthropic's API. Using the assistant is
billed to your Anthropic account; Settings lets you choose Claude Opus 5.5 (default, most
capable), Sonnet 5.5 (faster, cheaper) or Haiku 5.5 (cheapest), and how hard it thinks.
`ANTHROPIC_API_KEY` in the environment also works.

What it cannot do: hear the audio, generate new footage or motion graphics, or export for you
(export is always your click).

## Keyboard

| Key | Does |
|---|---|
| Space | Play / pause |
| ← / → | One frame back / forward (Shift: one second) |
| S | Split at the playhead |
| Delete | Delete the selected clip |
| K | Keyframe every property of the selected clip at the playhead |
| Ctrl + Z / Ctrl + Shift + Z | Undo / redo |
| Ctrl + S, Ctrl + E | Save, export |
| Ctrl + H | Home |
| Ctrl + wheel | Zoom the timeline |
| In the media viewer: Space, I, O, Enter, Esc | Play, mark in, mark out, add to the timeline, back |

## Files

- A project is one `.cutline` file (JSON). Media stays where it is; the project points to it.
- *Send to CapCut* writes a project folder in CapCut's own projects folder
  (`%LOCALAPPDATA%\CapCut\User Data\Projects\com.lveditor.draft`) and adds it to CapCut's list
  of projects; the list's previous version is kept once as `root_meta_info.json.before-cutline`.
- Preview copies and export scratch files go in a `<project>.cutline-cache` folder next to it.
  You can delete that folder at any time; preview copies are made again when needed.
- Settings (window size, recent projects, the encrypted key) live in
  `%APPDATA%\Cutline Studio\settings.json`.

## What has been tested

On Windows 11 (RTX 4060 Laptop, 16 GB RAM):

- Importing a 20-minute 4K talking-head project: 1,512 clips on 14 tracks, 134 media files.
- Editing by mouse (move, trim, drag in the preview) and every assistant tool, called directly.
- Closing and reopening: the project, edits and playhead come back.
- Exports of short ranges at 1080p and 720p, checked frame by frame against the original edit;
  loudness measured.
- The home page: thumbnails, and a scan of three drives (37,860 folders in about 9 seconds).
- The installer: a silent install into a chosen folder, the installed app opening the last
  project and exporting with its bundled ffmpeg.
- Effects and transitions: a 32-second vertical reel rebuilt with LUTs, cut blurs, RGB split, a
  flash, sharpen, vignette and grain, compared frame by frame with the same reel rendered
  directly with ffmpeg (preview and export); whip, circle and from-nothing text transitions,
  glow and vignette on text, exported and compared with the preview.

Not tested yet:

- **The assistant against the live API.** The tools were exercised directly; a full chat needs
  an API key.
- A full-length 20-minute export (short ranges only). In the busiest stretch, export ran about
  3.5 times slower than real time at 720p.
- Other Windows machines, machines without an NVIDIA GPU, and anything by ear.
- **Opening a sent timeline in DaVinci Resolve 21.** The FCPXML is checked by tests (lanes,
  whole-frame storylines, positions, keyframes, speed, transitions, volume), but has not been
  imported into Resolve yet, and Resolve's import of FCPXML transforms and keyframes is known to
  vary. (A sent go-karting reel did open in CapCut 9.6 and was edited further there; CapCut's
  text size scale is estimated, so sent text may need a size nudge.)

## Known limits

- Windows only.
- Opacity keyframes play in the preview but are not exported yet (fades and constant opacity are).
- Effect strength is set per effect, not animated with keyframes (fade an effect clip instead).
- No frame blending or motion-interpolated slow motion; speed changes repeat or drop frames.
- Preview copies of long 4K files take minutes; clips play slowly until theirs is ready.
- Text uses fonts installed on your computer.

## Repository layout

```
src/, electron/          the desktop app (React renderer, Electron main process)
packages/engine          @cutline/engine: timeline model, effects, captions, project migrations (TypeScript)
packages/captions        @captioner/core: caption grouping, layout, animation, styles, SRT/VTT/ASS
packages/captioner-node  the stand-alone `captioner` CLI and local companion (see docs/CAPTIONER.md)
apps/captioner-web       the captioner web editor
services/transcribe      the faster-whisper helper (Python)
docs/ASSESSMENT.md       technical assessment and roadmap
```

`npm test` runs every package's tests; `npm run typecheck` checks the TypeScript packages.

## Build from source

```bash
npm install
npm run dev:app      # build the page and start the app
npm run dist         # build the Windows installer into release/
```

Electron 44, React 19, Vite, the Anthropic TypeScript SDK, ffmpeg-static / ffprobe-static.

## Licence

MIT, see [LICENSE](LICENSE). The installer also ships ffmpeg and ffprobe, which are licensed
separately (GPL); see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
