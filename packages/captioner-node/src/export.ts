import { createCanvas } from "@napi-rs/canvas";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { ASPECT_SIZES, CaptionRenderer, getGroups, toASS, toSRT, toVTT, type CaptionProject, type Ctx2D, type Frame, type MediaInfo } from "@captioner/core";
import { registerFonts } from "./fonts";
import { CancelledError, ffmpegPath, probe, run } from "./media";

export type Resolution = "original" | "1080x1920" | "1920x1080" | "1080x1080" | "1080x1350" | `${number}x${number}`;

export interface VideoExportOptions {
  input?: string;
  output: string;
  resolution?: Resolution;
  fps?: number;
  /** x264 CRF (lower = better). Ignored if bitrate is set. */
  crf?: number;
  bitrate?: string;
  preset?: string;
  /** captions only, on transparent background (ProRes 4444 .mov or VP9 .webm) */
  transparent?: boolean;
  /** used for transparent exports without input */
  duration?: number;
  signal?: AbortSignal;
  onProgress?: (p: { fraction: number; frame: number; frames: number; etaSec: number | null }) => void;
}

export function resolveFrame(res: Resolution | undefined, info: MediaInfo | undefined, aspect: CaptionProject["aspect"]): Frame {
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  if (res && res !== "original") {
    const [w, h] = res.split("x").map(Number);
    if (!w || !h) throw new Error(`Bad resolution ${res}`);
    return { width: even(w), height: even(h) };
  }
  if (info?.hasVideo && info.width && info.height) return { width: even(info.width), height: even(info.height) };
  if (aspect !== "original") return ASPECT_SIZES[aspect];
  return ASPECT_SIZES["9:16"];
}

/**
 * Render captions frame-by-frame with the same renderer as the browser preview and composite them with FFmpeg.
 * Unchanged frames (by visual-state key) reuse the previous pixel buffer, so static stretches cost almost nothing.
 */
export async function exportVideo(project: CaptionProject, opts: VideoExportOptions): Promise<{ output: string; frames: number; duration: number; frame: Frame }> {
  registerFonts();
  const info = opts.input ? await probe(opts.input, opts.signal) : undefined;
  if (!opts.transparent && !info) throw new Error("An input video is required unless exporting a transparent overlay");
  const frame = resolveFrame(opts.resolution, info, project.aspect);
  const fps = opts.fps ?? (info?.hasVideo ? Math.min(60, info.fps) : 30);
  const lastWord = project.transcript.words[project.transcript.words.length - 1];
  const duration = info?.duration ?? opts.duration ?? (lastWord ? lastWord.end + 1 : 1);
  const frames = Math.max(1, Math.ceil(duration * fps));

  const canvas = createCanvas(frame.width, frame.height);
  const ctx = canvas.getContext("2d") as unknown as Ctx2D;
  const renderer = new CaptionRenderer({ words: project.transcript.words, groups: getGroups(project), style: project.style });

  const overlayIn = ["-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${frame.width}x${frame.height}`, "-framerate", String(fps), "-i", "pipe:0"];
  let args: string[];
  mkdirSync(dirname(opts.output), { recursive: true });
  if (opts.transparent) {
    const webm = opts.output.toLowerCase().endsWith(".webm");
    args = ["-y", "-hide_banner", ...overlayIn, "-t", String(duration)];
    args.push(...(webm ? ["-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-b:v", "2M"] : ["-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le", "-vendor", "apl0"]));
    args.push(opts.output);
  } else {
    const vf =
      `[0:v]fps=${fps},scale=${frame.width}:${frame.height}:force_original_aspect_ratio=increase,crop=${frame.width}:${frame.height},setsar=1[bg];` +
      `[bg][1:v]overlay=0:0:format=auto:eof_action=pass,format=yuv420p[v]`;
    args = ["-y", "-hide_banner", "-i", opts.input!, ...overlayIn, "-filter_complex", vf, "-map", "[v]"];
    if (info?.hasAudio) args.push("-map", "0:a:0", "-c:a", "aac", "-b:a", "192k");
    args.push("-c:v", "libx264", "-preset", opts.preset ?? "medium", "-profile:v", "high");
    if (opts.bitrate) args.push("-b:v", opts.bitrate, "-maxrate", opts.bitrate, "-bufsize", "2M");
    else args.push("-crf", String(opts.crf ?? 18));
    args.push("-r", String(fps), "-t", String(duration), "-movflags", "+faststart", opts.output);
  }

  const ff = run(ffmpegPath(), args, { stdin: true, signal: opts.signal });
  const stdin = ff.proc.stdin!;
  let ffError: unknown = null;
  ff.done.catch((e) => (ffError = e));
  stdin.on("error", () => {}); // surfaced via ff.done

  const blank = Buffer.alloc(frame.width * frame.height * 4);
  let last = "";
  let buf: Buffer = blank;
  const t0 = Date.now();
  try {
    for (let i = 0; i < frames; i++) {
      if (opts.signal?.aborted) throw new CancelledError();
      if (ffError) throw ffError;
      const key = renderer.draw(ctx, i / fps, frame);
      if (key !== last) {
        // getImageData returns straight (non-premultiplied) RGBA, which is what ffmpeg's rgba expects
        buf = key === "-" ? blank : Buffer.from(ctx.getImageData(0, 0, frame.width, frame.height).data.buffer);
        last = key;
      }
      if (!stdin.write(buf)) await new Promise<void>((r, j) => {
        const onDrain = () => { stdin.off("close", onClose); r(); };
        const onClose = () => { stdin.off("drain", onDrain); j(ffError ?? new Error("ffmpeg closed its input early")); };
        stdin.once("drain", onDrain);
        stdin.once("close", onClose);
      });
      if (opts.onProgress && (i % 10 === 0 || i === frames - 1)) {
        const el = (Date.now() - t0) / 1000;
        const fraction = (i + 1) / frames;
        opts.onProgress({ fraction: fraction * 0.98, frame: i + 1, frames, etaSec: i > 30 ? (el / fraction) * (1 - fraction) : null });
      }
    }
    stdin.end();
    await ff.done;
  } catch (e) {
    ff.proc.kill("SIGKILL");
    await ff.done.catch(() => {});
    throw e;
  }
  opts.onProgress?.({ fraction: 1, frame: frames, frames, etaSec: 0 });
  return { output: opts.output, frames, duration, frame };
}

export type SubtitleFormat = "srt" | "vtt" | "vtt-words" | "ass" | "json";

export function exportSubtitles(project: CaptionProject, format: SubtitleFormat, output: string, frame?: Frame): string {
  const f = frame ?? resolveFrame(undefined, project.media, project.aspect);
  let text: string;
  switch (format) {
    case "srt":
      text = toSRT(project);
      break;
    case "vtt":
      text = toVTT(project);
      break;
    case "vtt-words":
      text = toVTT(project, { wordTiming: true });
      break;
    case "ass":
      text = toASS(project, f);
      break;
    case "json":
      text = JSON.stringify(timelineJson(project, f), null, 2);
      break;
  }
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, text, "utf8");
  return output;
}

/**
 * Editor-neutral caption timeline (for Cutline Studio or any NLE plugin): groups with word timings and the full style.
 * Schema documented in docs/timeline-json.md.
 */
export function timelineJson(project: CaptionProject, frame: Frame) {
  const words = new Map(project.transcript.words.map((w) => [w.id, w]));
  return {
    schema: "captioner.timeline/v1",
    frame,
    language: project.transcript.language,
    style: project.style,
    captions: getGroups(project).map((g) => ({
      id: g.id,
      start: g.start,
      end: g.end,
      text: g.wordIds.map((id) => words.get(id)?.text ?? "").join(" "),
      words: g.wordIds.map((id) => words.get(id)!).filter(Boolean),
    })),
  };
}
