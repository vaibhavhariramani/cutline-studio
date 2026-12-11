import { parseArgs } from "node:util";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import {
  CaptionRenderer, PRESETS, applyAutoEmojis, applyPreset, createProject, getGroups, getPreset, toggleEmphasis, validateProject,
  type CaptionProject, type CaptionStyle, type Ctx2D,
} from "@captioner/core";
import { exportSubtitles, exportVideo, resolveFrame, type Resolution, type SubtitleFormat } from "./export";
import { registerFonts, loadedFonts } from "./fonts";
import { ffmpegPath, ffprobePath, probe, run } from "./media";
import { DEFAULT_VENV, defaultProvider, transcribe, type ProviderName } from "./transcribe";
import { aspectFor, createServer } from "./server";
import { PairingStore, parseOrigins } from "./companion";

const HELP = `captioner — animated word-level captions for short-form video

Usage:
  captioner caption <video> [options]      transcribe + style + render MP4 in one step
  captioner transcribe <media> -o t.json   transcribe only (word timestamps)
  captioner render <project.json> --input <video> -o out.mp4
  captioner overlay <project.json> -o captions.mov|.webm   transparent caption layer
  captioner subs <project.json> --format srt|vtt|vtt-words|ass|json -o file
  captioner still <project.json> --at <sec> -o frame.png    render one caption frame (visual check)
  captioner presets [--json]
  captioner serve [--port 5180] [--allow-origin https://your-editor.site]
                                           run the local companion (and the editor at http://127.0.0.1:5180)
  captioner pairings [--revoke <origin|all>]  list or revoke websites paired with this computer
  captioner doctor

Common options:
  --preset <id>          caption style (see "captioner presets"), default dynamic-pop
  --provider <p>         local | service | openai | mock | import   (default: auto)
  --language <code>      en, hi, mr, bn, ur, ta, te, gu, pa ... (default: auto-detect)
  --script <s>           auto | roman | native   (Hindi/Hinglish output script; never translates)
  --model <name>         Whisper model (tiny, base, small, medium, large-v3, turbo)
  --transcript <file>    reuse a transcript (.json/.srt/.vtt) instead of transcribing
  --text <text>          mock provider text
  --emphasis <w1,w2>     words to emphasise (case-insensitive match)
  --enhance              clean up noisy audio before transcribing
  --emojis               add matching emojis automatically (max one per caption)
  --style <json>         deep-merge style overrides, e.g. '{"colors":{"active":"#ff0"},"layout":{"y":0.6}}'
  --resolution <r>       original | 1080x1920 | 1920x1080 | 1080x1080 | WxH
  --fps <n> --crf <n>    output frame rate / quality (default source fps, crf 18)
  --subs <list>          also write srt,vtt,ass,json next to the output
  --save-project <file>  save the editable project JSON (open it in the web editor or re-render later)
  -o, --output <file>
  --json                 machine-readable output (for scripts and Claude Code)
`;

function deepMerge<T>(a: T, b: unknown): T {
  if (!b || typeof b !== "object" || Array.isArray(b)) return (b ?? a) as T;
  const out: Record<string, unknown> = { ...(a as Record<string, unknown>) };
  for (const [k, v] of Object.entries(b)) out[k] = v && typeof v === "object" && !Array.isArray(v) ? deepMerge(out[k], v) : v;
  return out as T;
}

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    output: { type: "string", short: "o" },
    preset: { type: "string" },
    provider: { type: "string" },
    language: { type: "string" },
    script: { type: "string" },
    model: { type: "string" },
    align: { type: "string" },
    transcript: { type: "string" },
    text: { type: "string" },
    emphasis: { type: "string" },
    style: { type: "string" },
    resolution: { type: "string" },
    fps: { type: "string" },
    crf: { type: "string" },
    subs: { type: "string" },
    "save-project": { type: "string" },
    input: { type: "string" },
    format: { type: "string" },
    at: { type: "string" },
    port: { type: "string" },
    host: { type: "string" },
    "allow-origin": { type: "string", multiple: true },
    revoke: { type: "string" },
    json: { type: "boolean" },
    enhance: { type: "boolean" },
    emojis: { type: "boolean" },
    help: { type: "boolean", short: "h" },
  },
});

const asJson = !!o.json;
const log = (...a: unknown[]) => {
  if (!asJson) console.error(...a);
};
const out = (data: Record<string, unknown>) => {
  if (asJson) console.log(JSON.stringify(data, null, 2));
  else for (const [k, v] of Object.entries(data)) console.log(`${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`);
};

let lastPct = -1;
function bar(label: string, f: number | null, extra = "") {
  if (asJson || !process.stderr.isTTY) return;
  if (f == null) return void process.stderr.write(`\r${label} ${extra}`.padEnd(80));
  const pct = Math.floor(f * 100);
  if (pct === lastPct) return;
  lastPct = pct;
  const n = Math.round(f * 30);
  process.stderr.write(`\r${label} [${"#".repeat(n)}${".".repeat(30 - n)}] ${pct}% ${extra}`.padEnd(100));
  if (f >= 1) process.stderr.write("\n");
}

function loadProject(p: string): CaptionProject {
  if (!p || !existsSync(p)) throw new Error(`Project file not found: ${p}`);
  return validateProject(JSON.parse(readFileSync(p, "utf8")));
}

function styled(p: CaptionProject): CaptionProject {
  let q = p;
  if (o.preset) q = applyPreset(q, getPreset(o.preset));
  if (o.style) q = applyPreset(q, deepMerge<CaptionStyle>(q.style, JSON.parse(o.style)));
  if (o.emojis) q = applyAutoEmojis(q);
  if (o.emphasis) {
    const targets = new Set(o.emphasis.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
    for (const w of q.transcript.words) {
      if (targets.has(w.text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""))) q = toggleEmphasis(q, w.id, true);
    }
  }
  return q;
}

async function doTranscribe(input: string) {
  const provider = (o.transcript ? "import" : o.provider ?? defaultProvider()) as ProviderName;
  log(`Transcribing with ${provider}${o.model ? ` (${o.model})` : ""}…`);
  const tr = await transcribe({
    input,
    provider,
    language: o.language,
    script: (o.script as "auto" | "roman" | "native") ?? "auto",
    model: o.model,
    align: (o.align as "none" | "whisperx") ?? "none",
    text: o.text,
    enhance: !!o.enhance,
    importPath: o.transcript,
    onProgress: (f, m) => bar("transcribe", f, m),
  });
  if (!asJson && process.stderr.isTTY) process.stderr.write("\n");
  return tr;
}

function writeSubs(p: CaptionProject, base: string, frame?: { width: number; height: number }) {
  const files: string[] = [];
  for (const f of (o.subs ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
    const ext = f === "vtt-words" ? "words.vtt" : f;
    files.push(exportSubtitles(p, f as SubtitleFormat, `${base}.${ext}`, frame));
  }
  return files;
}

async function main() {
  const [cmd, arg] = positionals;
  if (!cmd || o.help) return void console.log(HELP);
  switch (cmd) {
    case "presets": {
      if (asJson) console.log(JSON.stringify(PRESETS.map((p) => ({ id: p.id, name: p.name, description: p.description })), null, 2));
      else for (const p of PRESETS) console.log(`${p.id.padEnd(18)} ${p.name.padEnd(18)} ${p.description}`);
      return;
    }
    case "transcribe": {
      if (!arg) throw new Error("transcribe needs a media file");
      const tr = await doTranscribe(arg);
      const dest = o.output ?? `${arg.replace(/\.[^.]+$/, "")}.transcript.json`;
      writeFileSync(dest, JSON.stringify(tr, null, 2));
      out({ transcript: resolve(dest), words: tr.words.length, language: tr.language, script: tr.script, provider: tr.provider });
      return;
    }
    case "caption": {
      if (!arg) throw new Error("caption needs a video file");
      const info = await probe(arg);
      const tr = await doTranscribe(arg);
      let p = createProject({ name: basename(arg, extname(arg)), transcript: tr, media: info, aspect: aspectFor(info), presetId: o.preset });
      p = styled(p);
      const output = o.output ?? `${arg.replace(/\.[^.]+$/, "")}.captioned.mp4`;
      const base = output.replace(/\.[^.]+$/, "");
      const projFile = o["save-project"] ?? `${base}.captioner.json`;
      writeFileSync(projFile, JSON.stringify(p, null, 2));
      log(`Rendering ${p.style.name} → ${output}`);
      const r = await exportVideo(p, {
        input: arg, output, resolution: o.resolution as Resolution, fps: o.fps ? Number(o.fps) : undefined, crf: o.crf ? Number(o.crf) : undefined,
        onProgress: (x) => bar("render", x.fraction, x.etaSec != null ? `eta ${Math.round(x.etaSec)}s` : ""),
      });
      const subs = writeSubs(p, base, r.frame);
      out({ output: resolve(output), project: resolve(projFile), preset: p.style.id, words: p.transcript.words.length, captions: getGroups(p).length, language: tr.language, provider: tr.provider, duration: r.duration, frame: r.frame, subtitles: subs.map((s) => resolve(s)) });
      return;
    }
    case "render": {
      const p = styled(loadProject(arg ?? ""));
      const input = o.input;
      if (!input) throw new Error("render needs --input <video>");
      const output = o.output ?? `${input.replace(/\.[^.]+$/, "")}.captioned.mp4`;
      const r = await exportVideo(p, { input, output, resolution: o.resolution as Resolution, fps: o.fps ? Number(o.fps) : undefined, crf: o.crf ? Number(o.crf) : undefined, onProgress: (x) => bar("render", x.fraction) });
      if (o["save-project"]) writeFileSync(o["save-project"], JSON.stringify(p, null, 2));
      out({ output: resolve(output), duration: r.duration, frames: r.frames, frame: r.frame, subtitles: writeSubs(p, output.replace(/\.[^.]+$/, ""), r.frame) });
      return;
    }
    case "overlay": {
      const p = styled(loadProject(arg ?? ""));
      const output = o.output ?? "captions.mov";
      const r = await exportVideo(p, { output, transparent: true, duration: p.media?.duration, resolution: o.resolution as Resolution, fps: o.fps ? Number(o.fps) : undefined, onProgress: (x) => bar("overlay", x.fraction) });
      out({ output: resolve(output), duration: r.duration, frame: r.frame });
      return;
    }
    case "subs": {
      const p = styled(loadProject(arg ?? ""));
      const format = (o.format ?? "srt") as SubtitleFormat;
      const output = o.output ?? `${(arg ?? "captions").replace(/\.captioner\.json$|\.json$/, "")}.${format === "vtt-words" ? "vtt" : format}`;
      exportSubtitles(p, format, output, resolveFrame(o.resolution as Resolution, p.media, p.aspect));
      out({ output: resolve(output), format });
      return;
    }
    case "still": {
      registerFonts();
      const p = styled(loadProject(arg ?? ""));
      const frame = resolveFrame(o.resolution as Resolution, p.media, p.aspect);
      const cv = createCanvas(frame.width, frame.height);
      const ctx = cv.getContext("2d");
      ctx.fillStyle = "#3a4250";
      ctx.fillRect(0, 0, frame.width, frame.height);
      const layer = createCanvas(frame.width, frame.height);
      new CaptionRenderer({ words: p.transcript.words, groups: getGroups(p), style: p.style }).draw(layer.getContext("2d") as unknown as Ctx2D, Number(o.at ?? 1), frame);
      ctx.drawImage(layer, 0, 0);
      const output = o.output ?? "still.png";
      mkdirSync(dirname(resolve(output)), { recursive: true });
      writeFileSync(output, cv.toBuffer("image/png"));
      out({ output: resolve(output), at: Number(o.at ?? 1) });
      return;
    }
    case "serve": {
      const allowedOrigins = [...parseOrigins(process.env.CAPTIONER_ALLOWED_ORIGINS), ...(o["allow-origin"] ?? []).flatMap((x) => parseOrigins(x))];
      const { app } = createServer({ companion: { allowedOrigins } });
      const port = Number(o.port ?? process.env.PORT ?? 5180);
      const host = o.host ?? process.env.HOST ?? "127.0.0.1";
      app.listen(port, host, () => {
        console.log(`captioner companion running at http://${host === "0.0.0.0" ? "localhost" : host}:${port}`);
        if (allowedOrigins.length) console.log(`hosted editors allowed to pair: ${allowedOrigins.join(", ")}`);
        console.log("Keep this window open while editing. Pairing codes appear here.");
      });
      return;
    }
    case "pairings": {
      const store = new PairingStore();
      if (o.revoke) {
        out({ revoked: store.revoke(o.revoke) });
        return;
      }
      const list = store.list();
      if (asJson) console.log(JSON.stringify(list, null, 2));
      else if (!list.length) console.log("No websites are paired with this computer.");
      else for (const p of list) console.log(`${p.origin.padEnd(40)} paired ${p.createdAt}${p.lastUsedAt ? `, last used ${p.lastUsedAt}` : ""}`);
      return;
    }
    case "doctor": {
      registerFonts();
      const checks: Record<string, unknown> = {};
      try {
        checks.ffmpeg = (await run(ffmpegPath(), ["-version"]).done).stdout.split("\n")[0];
      } catch (e) {
        checks.ffmpeg = `MISSING: ${(e as Error).message}`;
      }
      try {
        checks.ffprobe = (await run(ffprobePath(), ["-version"]).done).stdout.split("\n")[0];
      } catch (e) {
        checks.ffprobe = `MISSING: ${(e as Error).message}`;
      }
      const py = process.env.CAPTIONER_PYTHON ?? join(DEFAULT_VENV, process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
      try {
        checks.whisper = (await run(py, ["-c", "import faster_whisper, ctranslate2; print('faster-whisper', faster_whisper.__version__, 'cuda devices', ctranslate2.get_cuda_device_count())"]).done).stdout.trim();
      } catch {
        checks.whisper = `not installed (expected python at ${py}); see README › Transcription`;
      }
      checks.openai = process.env.OPENAI_API_KEY ? "OPENAI_API_KEY set" : "not configured";
      checks.defaultProvider = defaultProvider();
      checks.fonts = `${loadedFonts.length} font files`;
      out(checks);
      return;
    }
    default:
      throw new Error(`Unknown command "${cmd}". Run captioner --help`);
  }
}

main().catch((e) => {
  if (asJson) console.log(JSON.stringify({ error: (e as Error).message }));
  else console.error(`error: ${(e as Error).message}`);
  process.exit(1);
});
