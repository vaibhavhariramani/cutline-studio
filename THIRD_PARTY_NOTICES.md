# Third-party software

Cutline Studio's own code is MIT-licensed. The installer also contains the following, each under
its own licence.

| Component | Licence | Source |
|---|---|---|
| ffmpeg (Windows build shipped by the `ffmpeg-static` package; "essentials" build by gyan.dev) | GPL v3 (the build includes GPL components) | https://ffmpeg.org/download.html, https://www.gyan.dev/ffmpeg/builds/ ; its licence text ships next to the binary as `ffmpeg.exe.LICENSE` |
| ffprobe (from the `ffprobe-static` package) | GPL / LGPL, as built | https://ffmpeg.org |
| Electron and Chromium | MIT and the Chromium licences | https://github.com/electron/electron ; `LICENSES.chromium.html` in the install folder |
| @anthropic-ai/sdk | MIT | https://github.com/anthropics/anthropic-sdk-typescript |
| React, React DOM | MIT | https://github.com/facebook/react |

ffmpeg and ffprobe run as separate programs; Cutline Studio does not link to them. If you
redistribute the installer, the GPL's terms for those binaries apply to that redistribution,
including making their source available (the links above).
