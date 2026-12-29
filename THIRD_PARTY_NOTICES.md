# Third-party software

Cutline Studio's own code is MIT-licensed. The installer also contains the following, each under
its own licence.

| Component | Licence | Source |
|---|---|---|
| ffmpeg (Windows build shipped by the `ffmpeg-static` package; "essentials" build by gyan.dev) | GPL v3 (the build includes GPL components) | https://ffmpeg.org/download.html, https://www.gyan.dev/ffmpeg/builds/ ; its licence text ships next to the binary as `ffmpeg.exe.LICENSE` |
| ffprobe (from the `ffprobe-static` package) | GPL / LGPL, as built | https://ffmpeg.org |
| Electron and Chromium | MIT and the Chromium licences | https://github.com/electron/electron ; `LICENSES.chromium.html` in the install folder |
| @anthropic-ai/sdk | Apache-2.0 | https://github.com/anthropics/anthropic-sdk-typescript |
| @modelcontextprotocol/server | Apache-2.0 | https://github.com/modelcontextprotocol/typescript-sdk |
| lucide icons (`lucide-react`) | ISC | https://github.com/lucide-icons/lucide |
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

## OpenFilm

The layout of the workspace and its colours follow OpenFilm (https://github.com/openfilm/openfilm). Cutline Studio is
not affiliated with or endorsed by the OpenFilm project. OpenFilm's licence:

```
MIT License

Copyright (c) 2026 OpenFilm contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
