import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ffmpegPath, run } from "../src/media";

export function tempDir(prefix = "cap-test-") {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** Synthetic vertical clip with a tone track: no network, no model downloads. */
export async function makeSampleVideo(dir: string, seconds = 4, size = "540x960"): Promise<string> {
  const out = join(dir, "sample.mp4");
  await run(ffmpegPath(), [
    "-y", "-hide_banner", "-loglevel", "error",
    "-f", "lavfi", "-i", `testsrc2=size=${size}:rate=30`,
    "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
    "-t", String(seconds), "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", out,
  ]).done;
  return out;
}
