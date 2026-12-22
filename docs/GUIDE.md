# Cutline Studio guide

The details behind the [README](../README.md): every feature, the keyboard, where files live, what has been
tested and what is known not to work.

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
- **AI assistant**: chat in the side panel, with your own Anthropic API key (choose the model and effort in
  Settings). It can read the project, find when something is
  said (from the captions), add text and media, move, trim, split and delete clips, set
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
  (one click to import), Hyperframes projects and folders worked on with AI coding tools. The scan
  only reads; it skips system, program and cache folders.
- **Picks up where you left off**: autosaves a second after every change and reopens the last
  project, playhead and chat when you start it again.
- **Imports talking-head-editor projects**: a video made with the
  talking-head-editor pipeline (not yet published) opens as an
  editable timeline: the source cut into its kept stretches, every graphic as a clip,
  picture-in-picture and backgrounds as their own layers, zooms as keyframes, captions as text
  clips, sound effects as audio clips.

## New in 0.3

- **Remove silences:** finds the pauses in a clip (you set how quiet, how long, and how much to keep around the
  speech), says how much would go, and cuts them out. Captions and overlays stay in step; music is moved, not
  chopped.
- **Beat markers:** *Find beats* on a clip with sound marks every beat on the ruler. Clips snap to markers. Press M
  for a marker of your own.
- **Freeze frame,** **mirror** and **upside down**, **copy, paste and duplicate**.
- **Light theme** (Settings › Appearance).
- **The assistant** can use all of these, finds words inside auto captions, and offers newer models.
- **Fixed:** opacity keyframes are now exported; an export no longer fails when a fade crosses a ten-second mark;
  splitting or trimming captions keeps each word with its sound; held keyframes stay held after a split; slowing a
  clip down makes room for it; the preview plays audio fades.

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

## Keyboard

| Key | Does |
|---|---|
| Space | Play / pause |
| ← / → | One frame back / forward (Shift: one second) |
| S | Split at the playhead |
| Q / W | Delete left / right of the playhead |
| Delete | Delete the selected clip |
| Shift + Delete | Delete and close the gap |
| Ctrl + C, Ctrl + V, Ctrl + D | Copy, paste at the playhead, duplicate |
| M | Add or remove a marker |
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
- Freeze frames are pictures in a `<project> - freeze frames` folder next to the project. Keep it: the project
  uses them.
- Preview copies and export scratch files go in a `<project>.cutline-cache` folder next to it.
  You can delete that folder at any time; preview copies are made again when needed.
- Settings (window size, recent projects, the encrypted key) live in
  `%APPDATA%\Cutline Studio\settings.json`.

## What has been tested

On Linux (version 0.3, in a virtual display with software rendering): opening the sample project, copy, paste,
duplicate, markers, undo, silence removal, beats, freeze frame, mirror and a full 28-second export; five exported
frames compared with the preview. The assistant's loop runs against a stand-in for the API in the tests.

On Windows 11 (RTX 4060 Laptop, 16 GB RAM, version 0.2 and earlier):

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

- **Version 0.3 on Windows**, beyond the automated tests.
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

- The installer is for Windows. The app also starts and exports from source on Linux; macOS is untested.
- *Mirror* is carried to CapCut but not to DaVinci Resolve (flip the clip there).
- Beats are found by a steady tempo; music that speeds up or slows down a lot may be marked wrong.
- Effect strength is set per effect, not animated with keyframes (fade an effect clip instead).
- No frame blending or motion-interpolated slow motion; speed changes repeat or drop frames.
- Preview copies of long 4K files take minutes; clips play slowly until theirs is ready.
- Text uses fonts installed on your computer.
