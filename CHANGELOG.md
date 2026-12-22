# Changelog

All notable changes to Cutline Studio. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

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

[Unreleased]: https://github.com/vaibhavhariramani/cutline-studio/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/vaibhavhariramani/cutline-studio/releases/tag/v0.3.0
