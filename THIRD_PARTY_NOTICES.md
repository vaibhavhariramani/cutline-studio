# Third-party software

Cutline Studio's own code is MIT-licensed. The installer also contains the following, each under
its own licence.

| Component | Licence | Source |
|---|---|---|
| ffmpeg (Windows build shipped by the `ffmpeg-static` package; "essentials" build by gyan.dev) | GPL v3 (the build includes GPL components) | https://ffmpeg.org/download.html, https://www.gyan.dev/ffmpeg/builds/ ; its licence text ships next to the binary as `ffmpeg.exe.LICENSE` |
| ffprobe (from the `ffprobe-static` package) | GPL / LGPL, as built | https://ffmpeg.org |
| Electron and Chromium | MIT and the Chromium licences | https://github.com/electron/electron ; `LICENSES.chromium.html` in the install folder |
| @anthropic-ai/sdk | Apache-2.0 | https://github.com/anthropics/anthropic-sdk-typescript |
| React, React DOM | MIT | https://github.com/facebook/react |
| Caption fonts bundled with the app: Inter, Montserrat, Poppins, Anton, Playfair Display, Instrument Serif, Noto Sans Devanagari (via `@fontsource`) | SIL Open Font License 1.1 | https://fontsource.org , https://fonts.google.com |

Downloaded only when you ask for it (Captions › Speech engine), not part of the installer:

| Component | Licence | Source |
|---|---|---|
| whisper.cpp (`whisper-cli`) | MIT | https://github.com/ggml-org/whisper.cpp |
| Whisper model weights converted for whisper.cpp (`ggml-*.bin`) | MIT (OpenAI Whisper) | https://huggingface.co/ggerganov/whisper.cpp |

Used if you set it up yourself: faster-whisper (MIT, https://github.com/SYSTRAN/faster-whisper) through the
Python helper in `services/transcribe`.

ffmpeg and ffprobe run as separate programs; Cutline Studio does not link to them. If you
redistribute the installer, the GPL's terms for those binaries apply to that redistribution,
including making their source available (the links above).
