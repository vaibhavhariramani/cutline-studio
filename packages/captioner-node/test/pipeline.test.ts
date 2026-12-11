import { describe, expect, it, beforeAll } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createProject, getGroups, getPreset, applyPreset, toggleEmphasis } from "@captioner/core";
import { createCanvas } from "@napi-rs/canvas";
import { CaptionRenderer, type Ctx2D } from "@captioner/core";
import { exportSubtitles, exportVideo } from "../src/export";
import { registerFonts } from "../src/fonts";
import { CancelledError, ffmpegPath, probe, run, extractAudio } from "../src/media";
import { transcribe } from "../src/transcribe";
import { makeSampleVideo, tempDir } from "./helpers";

const TEXT = "So last year I started building this tool. Honestly it changed everything about how I edit.";

describe("end-to-end: upload → transcribe → caption → MP4", () => {
  let dir: string;
  let video: string;
  beforeAll(async () => {
    dir = tempDir();
    video = await makeSampleVideo(dir, 4);
  });

  it("probes media and rejects garbage", async () => {
    const info = await probe(video);
    expect(info.hasVideo).toBe(true);
    expect(info.hasAudio).toBe(true);
    expect(info.width).toBe(540);
    expect(info.duration).toBeGreaterThan(3.9);
    const bad = join(dir, "bad.mp4");
    writeFileSync(bad, "not a video at all");
    await expect(probe(bad)).rejects.toThrow(/corrupt or unsupported/);
  });

  it("extracts 16 kHz mono audio for Whisper", async () => {
    const wav = await extractAudio(video, join(dir, "a.wav"));
    const info = await probe(wav);
    expect(info.hasAudio).toBe(true);
    expect(Math.abs(info.duration - 4)).toBeLessThan(0.1);
  });

  it("renders a playable MP4 with burned-in animated captions and the expected duration", async () => {
    const tr = await transcribe({ input: video, provider: "mock", text: TEXT });
    expect(tr.provider).toBe("mock");
    expect(tr.words.every((w) => w.confidence === undefined)).toBe(true);
    let p = createProject({ name: "t", transcript: tr, presetId: "dynamic-pop" });
    p = toggleEmphasis(p, p.transcript.words[3]!.id, true);
    const out = join(dir, "out.mp4");
    const fractions: number[] = [];
    const r = await exportVideo(p, { input: video, output: out, resolution: "540x960", crf: 28, preset: "ultrafast", onProgress: (x) => fractions.push(x.fraction) });
    expect(existsSync(out)).toBe(true);
    const info = await probe(out);
    expect(info.hasVideo && info.hasAudio).toBe(true);
    expect(Math.abs(info.duration - 4)).toBeLessThan(0.15);
    expect([info.width, info.height]).toEqual([540, 960]);
    expect(r.frames).toBe(120);
    // full decode proves the file is playable end to end
    await run(ffmpegPath(), ["-v", "error", "-i", out, "-f", "null", "-"]).done;
    // progress is monotonic and finishes at 1
    expect(fractions[fractions.length - 1]).toBe(1);
    for (let i = 1; i < fractions.length; i++) expect(fractions[i]!).toBeGreaterThanOrEqual(fractions[i - 1]!);
  });

  it("captions actually appear in the encoded frames (pixel check against the renderer)", async () => {
    registerFonts();
    const tr = await transcribe({ input: video, provider: "mock", text: TEXT });
    const p = createProject({ name: "t", transcript: tr, presetId: "center-punch" });
    const out = join(dir, "punch.mp4");
    await exportVideo(p, { input: video, output: out, resolution: "540x960", crf: 20, preset: "ultrafast" });
    // compare the region where the renderer drew text: encoded frame must differ from the source there
    const t = p.transcript.words[2]!.start + 0.15;
    const grab = async (file: string, name: string) => {
      const png = join(dir, name);
      await run(ffmpegPath(), ["-y", "-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1", "-vf", "scale=540:960", "-f", "rawvideo", "-pix_fmt", "gray", png]).done;
      return readFileSync(png);
    };
    const src = await grab(video, "src.raw");
    const cap = await grab(out, "cap.raw");
    const cv = createCanvas(540, 960);
    const ctx = cv.getContext("2d") as unknown as Ctx2D;
    new CaptionRenderer({ words: p.transcript.words, groups: getGroups(p), style: p.style }).draw(ctx, t, { width: 540, height: 960 });
    const alpha = ctx.getImageData(0, 0, 540, 960).data;
    let inside = 0;
    let changed = 0;
    for (let i = 0; i < 540 * 960; i++) {
      if (alpha[i * 4 + 3]! > 250) {
        inside++;
        if (Math.abs(src[i]! - cap[i]!) > 40) changed++;
      }
    }
    expect(inside).toBeGreaterThan(500);
    expect(changed / inside).toBeGreaterThan(0.6);
  });

  it("exports a transparent ProRes 4444 caption overlay for NLEs", async () => {
    const tr = await transcribe({ input: video, provider: "mock", text: TEXT });
    const p = createProject({ name: "t", transcript: tr, presetId: "karaoke", aspect: "9:16" });
    const out = join(dir, "overlay.mov");
    await exportVideo(p, { output: out, transparent: true, duration: 2, resolution: "270x480", fps: 15 });
    const j = JSON.parse((await run(join(ffmpegPath(), "..", "..", "ffprobe-static", "bin", process.platform, process.arch, process.platform === "win32" ? "ffprobe.exe" : "ffprobe"), ["-v", "error", "-show_streams", "-of", "json", out]).done).stdout);
    expect(j.streams[0].codec_name).toBe("prores");
    expect(j.streams[0].pix_fmt).toMatch(/yuva/);
  });

  it("cancels a running render promptly and cleanly", async () => {
    const tr = await transcribe({ input: video, provider: "mock", text: TEXT });
    const p = createProject({ name: "t", transcript: tr });
    const ctrl = new AbortController();
    const done = exportVideo(p, { input: video, output: join(dir, "cancel.mp4"), signal: ctrl.signal, onProgress: (x) => x.fraction > 0.2 && ctrl.abort() });
    await expect(done).rejects.toBeInstanceOf(CancelledError);
  });

  it("writes SRT, VTT, ASS and timeline JSON files", () => {
    const words = TEXT.split(" ").map((t, i) => ({ id: `w${i}`, text: t, start: i * 0.25, end: i * 0.25 + 0.22 }));
    const p = applyPreset(createProject({ name: "t", transcript: { language: "en", script: "latin", words } }), getPreset("subtitle-pro"));
    for (const f of ["srt", "vtt", "ass", "json"] as const) {
      const out = exportSubtitles(p, f, join(dir, `subs.${f}`), { width: 1080, height: 1920 });
      expect(readFileSync(out, "utf8").length).toBeGreaterThan(50);
    }
    const tl = JSON.parse(readFileSync(join(dir, "subs.json"), "utf8"));
    expect(tl.schema).toBe("captioner.timeline/v1");
    expect(tl.captions.length).toBe(getGroups(p).length);
  });
});

/** Opt-in: real faster-whisper (downloads a model). Run with CAPTIONER_TEST_WHISPER=1. */
describe.runIf(process.env.CAPTIONER_TEST_WHISPER === "1")("real Whisper transcription", () => {
  it("transcribes speech with word timestamps", async () => {
    const file = process.env.CAPTIONER_TEST_SPEECH;
    if (!file) throw new Error("Set CAPTIONER_TEST_SPEECH to a short speech clip");
    const tr = await transcribe({ input: file, provider: "local", model: process.env.WHISPER_MODEL ?? "base" });
    expect(tr.words.length).toBeGreaterThan(3);
    expect(tr.words.every((w) => w.end > w.start)).toBe(true);
    expect(tr.words.some((w) => typeof w.confidence === "number")).toBe(true);
  }, 600_000);
});
