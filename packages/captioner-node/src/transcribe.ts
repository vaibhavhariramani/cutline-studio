import { mkdtempSync, readFileSync, rmSync, existsSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import {
  convertScript, detectScript, normalizeWords, parseSubtitleText, parseTranscriptJson, spreadText,
  type Transcript, type Word,
} from "@captioner/core";
import { CancelledError, compressAudio, extractAudio, probe } from "./media";

export type ProviderName = "local" | "service" | "openai" | "mock" | "import";

export interface TranscribeOptions {
  /** media file (video or audio) */
  input: string;
  provider?: ProviderName;
  /** ISO code, or undefined for auto-detect */
  language?: string;
  /** Hindi/Hinglish output script */
  script?: "auto" | "roman" | "native";
  model?: string;
  align?: "none" | "whisperx";
  /** clean up the audio (noise, rumble, loudness) before transcribing */
  enhance?: boolean;
  /** mock: text to spread across the audio; import: path to .json/.srt/.vtt */
  text?: string;
  importPath?: string;
  signal?: AbortSignal;
  /** fraction is null when the provider cannot report real progress */
  onProgress?: (fraction: number | null, message: string) => void;
}

const here = dirname(fileURLToPath(import.meta.url));
export const SERVICE_DIR = resolve(here, "../../../services/transcribe");

export function defaultProvider(): ProviderName {
  const p = process.env.CAPTIONER_TRANSCRIBER as ProviderName | undefined;
  if (p) return p;
  if (process.env.TRANSCRIBE_SERVICE_URL) return "service";
  if (existsSync(pythonPath())) return "local";
  if (process.env.OPENAI_API_KEY) return "openai";
  return "local";
}

/** Default venv lives at a short path: Windows cannot load native DLLs from deeply nested folders. */
export const DEFAULT_VENV = join(homedir(), ".captioner", "venv");

function pythonPath(): string {
  if (process.env.CAPTIONER_PYTHON) return process.env.CAPTIONER_PYTHON;
  const venv = join(DEFAULT_VENV, process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  return existsSync(venv) ? venv : "python";
}

/** Transcribe a media file to word-timestamped Transcript, then apply the requested script. */
export async function transcribe(opts: TranscribeOptions): Promise<Transcript> {
  const provider = opts.provider ?? defaultProvider();
  const report = opts.onProgress ?? (() => {});
  let tr: Transcript;
  switch (provider) {
    case "mock":
      tr = await mockTranscribe(opts);
      break;
    case "import":
      tr = importTranscript(opts.importPath ?? "", opts.language);
      break;
    case "openai":
      tr = await openaiTranscribe(opts, report);
      break;
    case "service":
      tr = await serviceTranscribe(opts, report);
      break;
    case "local":
      tr = await localTranscribe(opts, report);
      break;
    default:
      throw new Error(`Unknown transcription provider ${provider as string}`);
  }
  if (opts.script === "roman" && /[ऀ-ॿ]/.test(tr.words.map((w) => w.text).join(""))) tr = convertScript(tr, "roman");
  return tr;
}

export function importTranscript(path: string, language = "en"): Transcript {
  if (!path || !existsSync(path)) throw new Error(`Transcript file not found: ${path}`);
  const src = readFileSync(path, "utf8");
  if (/\.(srt|vtt)$/i.test(path)) return parseSubtitleText(src, language);
  return parseTranscriptJson(JSON.parse(src), language);
}

/**
 * Deterministic stand-in used by CI and demos: spreads the given text across the detected speech span.
 * Clearly labelled provider "mock" and carries no confidence values.
 */
async function mockTranscribe(opts: TranscribeOptions): Promise<Transcript> {
  const info = await probe(opts.input, opts.signal);
  const text = opts.text ?? "This is a mock transcript used for testing the captioning pipeline end to end.";
  const lead = Math.min(0.3, info.duration * 0.05);
  const words: Word[] = spreadText(text, lead, Math.max(lead + 0.5, info.duration - lead));
  return { language: opts.language ?? "en", script: detectScript(text), words: normalizeWords(words), provider: "mock" };
}

async function localTranscribe(opts: TranscribeOptions, report: NonNullable<TranscribeOptions["onProgress"]>): Promise<Transcript> {
  const py = pythonPath();
  const work = mkdtempSync(join(tmpdir(), "captioner-"));
  try {
    report(0, opts.enhance ? "Extracting and enhancing audio" : "Extracting audio");
    const wav = await extractAudio(opts.input, join(work, "audio.wav"), { signal: opts.signal, enhance: opts.enhance });
    const out = join(work, "result.json");
    const args = [join(SERVICE_DIR, "transcribe_cli.py"), "--audio", wav, "--out", out, "--script", opts.script ?? "auto", "--align", opts.align ?? "none"];
    if (opts.model) args.push("--model", opts.model);
    if (opts.language) args.push("--language", opts.language);
    const proc = spawn(py, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
    let stderr = "";
    let lastError = "";
    proc.stderr.on("data", (d: Buffer) => (stderr = (stderr + d.toString()).slice(-8000)));
    const onAbort = () => proc.kill("SIGKILL");
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    createInterface({ input: proc.stdout }).on("line", (line) => {
      try {
        const ev = JSON.parse(line) as { event: string; fraction?: number; message?: string };
        if (ev.event === "progress") report(ev.fraction ?? null, ev.message ?? "");
        if (ev.event === "error") lastError = ev.message ?? "";
      } catch {
        /* non-JSON output from libraries */
      }
    });
    const code = await new Promise<number | null>((res, rej) => {
      proc.on("error", (e) =>
        rej(new Error(`Could not start Python (${py}): ${e.message}. Run services/transcribe/setup or set CAPTIONER_PYTHON.`)),
      );
      proc.on("close", res);
    });
    opts.signal?.removeEventListener("abort", onAbort);
    if (opts.signal?.aborted) throw new CancelledError();
    if (code !== 0 || !existsSync(out)) {
      const hint = /No module named 'faster_whisper'/.test(stderr) ? " (faster-whisper not installed: see README › Transcription)" : "";
      throw new Error(`Local Whisper failed${hint}: ${lastError || stderr.trim().split("\n").slice(-4).join(" ")}`);
    }
    return parseTranscriptJson(JSON.parse(readFileSync(out, "utf8")), opts.language);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

async function serviceTranscribe(opts: TranscribeOptions, report: NonNullable<TranscribeOptions["onProgress"]>): Promise<Transcript> {
  const base = (process.env.TRANSCRIBE_SERVICE_URL ?? "http://127.0.0.1:8765").replace(/\/$/, "");
  const headers: Record<string, string> = {};
  if (process.env.TRANSCRIBE_API_KEY) headers.authorization = `Bearer ${process.env.TRANSCRIBE_API_KEY}`;
  const work = mkdtempSync(join(tmpdir(), "captioner-"));
  try {
    report(0, opts.enhance ? "Extracting and enhancing audio" : "Extracting audio");
    const wav = await extractAudio(opts.input, join(work, "audio.wav"), { signal: opts.signal, enhance: opts.enhance });
    const fd = new FormData();
    fd.append("file", new Blob([readFileSync(wav)]), "audio.wav");
    if (opts.model) fd.append("model", opts.model);
    if (opts.language) fd.append("language", opts.language);
    fd.append("script", opts.script ?? "auto");
    fd.append("align", opts.align ?? "none");
    const r = await fetch(`${base}/v1/transcribe`, { method: "POST", body: fd, headers, signal: opts.signal });
    if (!r.ok) throw new Error(`Transcription service rejected upload: ${r.status} ${await r.text()}`);
    const { job_id } = (await r.json()) as { job_id: string };
    for (;;) {
      if (opts.signal?.aborted) {
        await fetch(`${base}/v1/jobs/${job_id}/cancel`, { method: "POST", headers }).catch(() => {});
        throw new CancelledError();
      }
      const s = (await (await fetch(`${base}/v1/jobs/${job_id}`, { headers })).json()) as {
        state: string; progress: number | null; message: string; result?: unknown; error?: string;
      };
      report(s.progress, s.message);
      if (s.state === "succeeded") return parseTranscriptJson(s.result, opts.language);
      if (s.state === "failed") throw new Error(`Transcription service failed: ${s.error}`);
      if (s.state === "cancelled") throw new CancelledError();
      await new Promise((res) => setTimeout(res, 1000));
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

const OPENAI_LIMIT = 24 * 1024 * 1024;
const CHUNK_SEC = 600;

/** OpenAI hosted Whisper with word timestamps; long media is chunked into 10-minute pieces and re-offset. */
async function openaiTranscribe(opts: TranscribeOptions, report: NonNullable<TranscribeOptions["onProgress"]>): Promise<Transcript> {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error("OPENAI_API_KEY is not set");
  const base = (process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "");
  const info = await probe(opts.input, opts.signal);
  const work = mkdtempSync(join(tmpdir(), "captioner-"));
  try {
    const chunks = Math.max(1, Math.ceil(info.duration / CHUNK_SEC));
    const all: unknown[] = [];
    let language = opts.language;
    for (let c = 0; c < chunks; c++) {
      report(c / chunks, `Uploading chunk ${c + 1}/${chunks}`);
      const file = await compressAudio(opts.input, join(work, `c${c}.mp3`), { signal: opts.signal, start: c * CHUNK_SEC, duration: CHUNK_SEC, enhance: opts.enhance });
      if (statSync(file).size > OPENAI_LIMIT) throw new Error("Audio chunk exceeds the API upload limit");
      const fd = new FormData();
      fd.append("file", new Blob([readFileSync(file)]), `c${c}.mp3`);
      fd.append("model", opts.model ?? process.env.OPENAI_TRANSCRIBE_MODEL ?? "whisper-1");
      fd.append("response_format", "verbose_json");
      fd.append("timestamp_granularities[]", "word");
      fd.append("timestamp_granularities[]", "segment");
      if (language) fd.append("language", language);
      if (opts.script === "roman") fd.append("prompt", "Haan toh dosto, aaj hum baat karenge ki yeh kaise kaam karta hai.");
      let res: Response | null = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        res = await fetch(`${base}/audio/transcriptions`, { method: "POST", headers: { authorization: `Bearer ${key}` }, body: fd, signal: opts.signal });
        if (res.ok || (res.status < 500 && res.status !== 429)) break;
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      }
      if (!res!.ok) throw new Error(`OpenAI transcription failed: ${res!.status} ${(await res!.text()).slice(0, 300)}`);
      const j = (await res!.json()) as { language?: string; words?: Array<{ word: string; start: number; end: number }> };
      language ??= normaliseLang(j.language);
      for (const w of j.words ?? []) all.push({ word: w.word, start: w.start + c * CHUNK_SEC, end: w.end + c * CHUNK_SEC });
    }
    report(1, "Done");
    return { ...parseTranscriptJson({ words: all, language: language ?? "en" }), provider: "openai" };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** OpenAI returns language names ("hindi"); map common ones to ISO codes. */
function normaliseLang(l?: string): string | undefined {
  if (!l) return undefined;
  const m: Record<string, string> = { english: "en", hindi: "hi", marathi: "mr", bengali: "bn", urdu: "ur", tamil: "ta", telugu: "te", gujarati: "gu", punjabi: "pa" };
  return m[l.toLowerCase()] ?? l;
}
