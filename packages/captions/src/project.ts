import type { AspectRatio, CaptionGroup, CaptionProject, CaptionStyle, GroupingOptions, Transcript, Word } from "./types";
import { groupWords, groupingFromStyle } from "./grouping";
import { getPreset, DEFAULT_PRESET_ID } from "./presets";
import { newId } from "./ids";
import { normalizeWords } from "./words";

export function createProject(opts: { name: string; transcript: Transcript; presetId?: string; aspect?: AspectRatio; media?: CaptionProject["media"] }): CaptionProject {
  const style = getPreset(opts.presetId ?? DEFAULT_PRESET_ID);
  const now = new Date().toISOString();
  return {
    version: 1,
    id: newId("p"),
    name: opts.name,
    media: opts.media,
    transcript: { ...opts.transcript, words: normalizeWords(opts.transcript.words) },
    grouping: groupingFromStyle(style),
    style,
    aspect: opts.aspect ?? "9:16",
    createdAt: now,
    updatedAt: now,
  };
}

export function getGroups(p: CaptionProject): CaptionGroup[] {
  return groupWords(p.transcript.words, p.grouping);
}

/** Switch preset. Transcript, word edits, emphasis and manual breaks are untouched. */
export function applyPreset(p: CaptionProject, style: CaptionStyle): CaptionProject {
  const grouping: GroupingOptions =
    p.grouping.mode === "manual" ? { ...p.grouping } : groupingFromStyle(style, p.grouping);
  return touch({ ...p, style, grouping });
}

export function touch<T extends { updatedAt: string }>(p: T): T {
  return { ...p, updatedAt: new Date().toISOString() };
}

export const ASPECT_SIZES: Record<Exclude<AspectRatio, "original">, { width: number; height: number }> = {
  "9:16": { width: 1080, height: 1920 },
  "16:9": { width: 1920, height: 1080 },
  "1:1": { width: 1080, height: 1080 },
  "4:5": { width: 1080, height: 1350 },
};

/** Validate untrusted project JSON. Throws with a readable message. */
export function validateProject(input: unknown): CaptionProject {
  const p = input as CaptionProject;
  const fail = (m: string): never => {
    throw new Error(`Invalid project: ${m}`);
  };
  if (!p || typeof p !== "object") return fail("not an object");
  if (p.version !== 1) fail("unsupported version");
  if (typeof p.id !== "string" || !/^[\w-]{1,80}$/.test(p.id)) fail("bad id");
  if (!p.transcript || !Array.isArray(p.transcript.words)) fail("missing transcript.words");
  const ids = new Set<string>();
  let last = -Infinity;
  for (const w of p.transcript.words) {
    if (typeof w.id !== "string" || ids.has(w.id)) fail("duplicate or missing word id");
    ids.add(w.id);
    if (typeof w.text !== "string") fail("word text must be a string");
    if (!Number.isFinite(w.start) || !Number.isFinite(w.end) || w.end < w.start) fail(`bad timing on word ${w.id}`);
    if (w.start < last - 1e-6) fail("words must be sorted by start time");
    last = w.start;
  }
  if (!p.style || typeof p.style !== "object" || !p.style.font || !p.style.motion || !p.style.layout) fail("missing style");
  if (!p.grouping) fail("missing grouping");
  return p;
}

export type { Word };
