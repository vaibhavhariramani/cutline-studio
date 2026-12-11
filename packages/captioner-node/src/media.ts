import { spawn, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import type { MediaInfo } from "@captioner/core";

const require = createRequire(import.meta.url);

export function ffmpegPath(): string {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  const p = require("ffmpeg-static") as string | null;
  if (p && existsSync(p)) return p;
  return "ffmpeg";
}

export function ffprobePath(): string {
  if (process.env.FFPROBE_PATH) return process.env.FFPROBE_PATH;
  const p = (require("ffprobe-static") as { path: string }).path;
  return existsSync(p) ? p : "ffprobe";
}

export class CancelledError extends Error {
  constructor() {
    super("Cancelled");
    this.name = "CancelledError";
  }
}

export interface RunOptions {
  signal?: AbortSignal;
  /** called with each stderr line */
  onStderr?: (line: string) => void;
  stdin?: boolean;
}

export interface Running {
  proc: ChildProcess;
  done: Promise<{ stdout: string; stderr: string }>;
}

/** Spawn a process; reject with its stderr tail on non-zero exit, kill it on abort. */
export function run(cmd: string, args: string[], opts: RunOptions = {}): Running {
  const proc = spawn(cmd, args, { stdio: [opts.stdin ? "pipe" : "ignore", "pipe", "pipe"], windowsHide: true });
  let stdout = "";
  let stderr = "";
  let partial = "";
  proc.stdout!.on("data", (d: Buffer) => (stdout += d.toString()));
  proc.stderr!.on("data", (d: Buffer) => {
    const s = d.toString();
    stderr = (stderr + s).slice(-20000);
    if (opts.onStderr) {
      partial += s;
      const lines = partial.split(/\r|\n/);
      partial = lines.pop() ?? "";
      for (const l of lines) if (l.trim()) opts.onStderr(l);
    }
  });
  const onAbort = () => proc.kill("SIGKILL");
  opts.signal?.addEventListener("abort", onAbort, { once: true });
  const done = new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    proc.on("error", (e) => reject(e));
    proc.on("close", (code) => {
      opts.signal?.removeEventListener("abort", onAbort);
      if (opts.signal?.aborted) return reject(new CancelledError());
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${cmd.split(/[\\/]/).pop()} exited with ${code}: ${stderr.trim().split("\n").slice(-6).join("\n")}`));
    });
  });
  return { proc, done };
}

interface ProbeStream {
  codec_type: string;
  codec_name?: string;
  width?: number;
  height?: number;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  tags?: Record<string, string>;
  side_data_list?: Array<{ rotation?: number }>;
}

/** Inspect media with ffprobe. Throws a readable error for unreadable or stream-less files. */
export async function probe(file: string, signal?: AbortSignal): Promise<MediaInfo> {
  let out: string;
  try {
    out = (await run(ffprobePath(), ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file], { signal }).done).stdout;
  } catch (e) {
    if (e instanceof CancelledError) throw e;
    throw new Error(`Could not read media file (corrupt or unsupported format): ${(e as Error).message.split("\n").pop()}`);
  }
  const j = JSON.parse(out) as { streams?: ProbeStream[]; format?: { duration?: string } };
  const streams = j.streams ?? [];
  const v = streams.find((s) => s.codec_type === "video" && s.codec_name !== "mjpeg" && s.codec_name !== "png");
  const a = streams.find((s) => s.codec_type === "audio");
  const duration = Number(j.format?.duration ?? 0);
  if (!v && !a) throw new Error("File has no audio or video stream");
  if (!(duration > 0)) throw new Error("Could not determine media duration");
  const rate = (r?: string) => {
    if (!r) return 0;
    const [n, d] = r.split("/").map(Number);
    return d ? n! / d : n ?? 0;
  };
  let fps = rate(v?.avg_frame_rate) || rate(v?.r_frame_rate) || 30;
  if (fps > 240 || fps < 1) fps = 30;
  let width = v?.width ?? 0;
  let height = v?.height ?? 0;
  const rot = Math.abs(Number(v?.tags?.rotate ?? v?.side_data_list?.find((s) => s.rotation != null)?.rotation ?? 0));
  if (rot === 90 || rot === 270) [width, height] = [height, width];
  return { duration, width, height, fps: Math.round(fps * 1000) / 1000, hasVideo: !!v, hasAudio: !!a, codec: v?.codec_name ?? a?.codec_name };
}

/** Parse ffmpeg's "time=00:00:12.34" progress lines. */
export function parseFfmpegTime(line: string): number | null {
  const m = /time=(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(line);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
}

/**
 * Speech clean-up before transcription: cut rumble and hiss, reduce broadband noise, even out loudness.
 * Helps Whisper on phone recordings, fans, traffic and quiet speakers. Only affects the transcription input.
 */
export const ENHANCE_FILTER = "highpass=f=80,lowpass=f=7800,afftdn=nf=-25:tn=1,dynaudnorm=f=150:g=15:p=0.9,loudnorm=I=-18:TP=-2:LRA=11";

/** 16 kHz mono WAV — the format Whisper models expect. */
export async function extractAudio(input: string, out: string, opts: { signal?: AbortSignal; start?: number; duration?: number; enhance?: boolean; onProgress?: (sec: number) => void } = {}) {
  const args = ["-y", "-hide_banner"];
  if (opts.start != null) args.push("-ss", String(opts.start));
  args.push("-i", input);
  if (opts.duration != null) args.push("-t", String(opts.duration));
  args.push("-vn");
  if (opts.enhance) args.push("-af", ENHANCE_FILTER);
  args.push("-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", out);
  await run(ffmpegPath(), args, { signal: opts.signal, onStderr: (l) => { const t = parseFfmpegTime(l); if (t != null) opts.onProgress?.(t); } }).done;
  return out;
}

/** Compressed mono audio for hosted APIs with upload limits. */
export async function compressAudio(input: string, out: string, opts: { signal?: AbortSignal; start?: number; duration?: number; enhance?: boolean } = {}) {
  const args = ["-y", "-hide_banner"];
  if (opts.start != null) args.push("-ss", String(opts.start));
  args.push("-i", input);
  if (opts.duration != null) args.push("-t", String(opts.duration));
  args.push("-vn");
  if (opts.enhance) args.push("-af", ENHANCE_FILTER);
  args.push("-ac", "1", "-ar", "16000", "-c:a", "libmp3lame", "-b:a", "48k", out);
  await run(ffmpegPath(), args, { signal: opts.signal }).done;
  return out;
}

/** Light H.264 proxy for smooth browser preview of large or exotic sources. */
export async function makeProxy(input: string, out: string, info: MediaInfo, opts: { signal?: AbortSignal; onProgress?: (p: number) => void } = {}) {
  const longSide = Math.max(info.width, info.height);
  const scale = longSide > 1280 ? (info.width >= info.height ? "scale=1280:-2" : "scale=-2:1280") : "scale=trunc(iw/2)*2:trunc(ih/2)*2";
  const args = ["-y", "-hide_banner", "-i", input, "-vf", scale, "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", out];
  await run(ffmpegPath(), args, {
    signal: opts.signal,
    onStderr: (l) => {
      const t = parseFfmpegTime(l);
      if (t != null && info.duration > 0) opts.onProgress?.(Math.min(1, t / info.duration));
    },
  }).done;
  return out;
}
