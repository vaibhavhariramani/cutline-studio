# Changelog

All notable changes to Cutline Studio. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.6.0]

- **Green screen.** A new effect makes a green, blue or other plain background see-through, with the colour picked from the picture. The preview and the export do the same sums. It comes across from CapCut and goes back to it.
- **Play from Home.** Every project's picture has a play button that plays it in place, without opening it. The first time takes a moment while a small video is made; after that it starts at once until the project changes.
- **Fix:** one damaged sound file stopped a whole export. Its readable parts are now used, or it is left out with a note.

## [0.5.0] - 2026-12-29

- **Bring your CapCut projects in.** The Home page has a new *CapCut projects* tab that lists the drafts CapCut keeps on this computer and turns each timeline into a Cutline project: clips, cuts, speeds, positions, zooms, text, captions, sound and the transitions Cutline has. CapCut's own files are only read.
- Importing again brings in what changed in CapCut and leaves alone any project you have edited in Cutline since.
- Compound clips are opened up into their parts, and footage that moved to another drive is looked for by its folder and name.
- Footage that was sorted into other folders is found by its name, folder and length, and importing again looks for what was missing.
- Each project lists what could not come across, such as masks, stickers and text templates.
- `node scripts/import-capcut.cjs <folder>` does the same from a terminal.
- Clips and photos taken upright on a phone or drone are framed upright. They were taken as lying down, which left black strips or squeezed the picture.
- Text uses its own font as soon as that has loaded. The first frames, and sometimes an export could show a stand-in font.
- Text can carry its own line spacing (`lineHeight`), which is kept when a project is sent to CapCut.

## [0.4.0] - 2026-12-29

### Added

- A new workspace: library, viewer, Inspector and assistant side by side above the timeline, in dark or light. Panes
  resize and hide. The look follows [OpenFilm](https://github.com/openfilm/openfilm) (MIT).
- Point at anything and ask: a clip, a moment, a stretch of time, words, a file or a part of the picture (Ctrl+K, @).
- Agents you already use can edit the open project over MCP, such as Claude Code and Codex. Off until you turn it on.
- Watch changes land: what an agent changes lights up on the timeline, and it is told what you changed.
- Edit by transcript: select words and cut them from the video, or cut every long pause or filler sound at once.
- Rough cut: pauses out and captions on in one click, without an API key.
- Motion graphics: six animated templates, or any page of HTML and CSS, as clips with a clear background.
- Versions: save one by name, or go back to before any request.
- Describe a film on the home page to start it. Rotate and scale from every corner in the viewer.

### Changed

- Track buttons are in one "Add a track" menu, and clips have a right-click menu.
- *Caption* leaves out clips that look like music.

## [0.3.0] - 2026-12-22

### Added

- Remove silences: find the pauses in a clip and cut them out in one step.
- Beat markers, and markers of your own (M), that clips snap to.
- Freeze frame, mirror, upside down, copy, paste and duplicate.
- Light theme, in Settings.
- A browser demo with a sample project, and a container image for Captioner.
- Assistant: newer models, five new tools, and search inside auto captions.

### Changed

- New installs use the newest Opus model for the assistant. A model you already chose stays.
- Slowing a clip down moves later clips on its track to make room.
- Dependencies updated, with security fixes.

### Fixed

- Opacity keyframes are exported.
- Exporting no longer fails when a fade crosses a ten-second mark.
- Splitting or trimming captions keeps each word with its sound.
- Held keyframes stay held after a split.
- The preview plays audio fades.
- A reply that is cut off no longer breaks the assistant's conversation.

## [0.2.0]

- Auto captions on your own computer, 13 animated styles, caption editing, SRT, WebVTT and ASS.
- A new workspace, Send to CapCut and DaVinci Resolve, and project format 2.

## [0.1.0]

- First version: timeline, keyframes, effects, transitions, assistant and MP4 export.

[Unreleased]: https://github.com/vaibhavhariramani/cutline-studio/compare/v0.6.0...HEAD
[0.6.0]: https://github.com/vaibhavhariramani/cutline-studio/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/vaibhavhariramani/cutline-studio/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/vaibhavhariramani/cutline-studio/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/vaibhavhariramani/cutline-studio/releases/tag/v0.3.0
