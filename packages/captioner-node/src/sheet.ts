import { createCanvas } from "@napi-rs/canvas";
import { CaptionRenderer, PRESETS, createProject, getGroups, type Ctx2D, type Word } from "@captioner/core";
import { registerFonts } from "./fonts";

/** Contact sheet of every preset at a given time, drawn on a dark backdrop. Used for visual QA and docs. */
export function presetSheet(words: Word[], t: number, cols = 5, cell = { width: 270, height: 480 }) {
  registerFonts();
  const rows = Math.ceil(PRESETS.length / cols);
  const sheet = createCanvas(cols * cell.width, rows * cell.height);
  const sctx = sheet.getContext("2d");
  sctx.fillStyle = "#1c1f26";
  sctx.fillRect(0, 0, sheet.width, sheet.height);
  PRESETS.forEach((preset, i) => {
    const cv = createCanvas(cell.width, cell.height);
    const ctx = cv.getContext("2d") as unknown as Ctx2D;
    const p = createProject({ name: "x", transcript: { language: "en", script: "latin", words }, presetId: preset.id });
    new CaptionRenderer({ words: p.transcript.words, groups: getGroups(p), style: p.style }).draw(ctx, t, cell);
    const x = (i % cols) * cell.width;
    const y = Math.floor(i / cols) * cell.height;
    sctx.fillStyle = i % 2 ? "#2a3140" : "#334155";
    sctx.fillRect(x + 2, y + 2, cell.width - 4, cell.height - 4);
    sctx.drawImage(cv, x, y);
    sctx.fillStyle = "#fff";
    sctx.font = "12px Inter";
    sctx.fillText(preset.name, x + 8, y + 16);
  });
  return sheet.toBuffer("image/png");
}
