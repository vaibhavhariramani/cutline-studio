import type { Transcript, Word } from "./types";
import { detectScript, devanagariToRoman } from "./script";
import { newId } from "./ids";

const MIN_WORD = 0.04;
const round = (n: number) => Math.round(n * 1000) / 1000;

interface RawWord {
  word?: string;
  text?: string;
  start?: number | null;
  end?: number | null;
  probability?: number;
  score?: number;
  confidence?: number;
  speaker?: string;
  speaker_id?: string;
  speakerId?: string;
}

/**
 * Clean a list of words: trim, drop empties, repair missing timings by interpolation,
 * enforce monotonic non-overlapping timings with a minimum duration. Never invents confidence.
 */
export function normalizeWords(raw: Word[]): Word[] {
  const words = raw
    .map((w) => ({ ...w, text: w.text.replace(/\s+/g, " ").trim() }))
    .filter((w) => w.text.length > 0);
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (Number.isFinite(w.start) && Number.isFinite(w.end)) continue;
    // interpolate between nearest timed neighbours (WhisperX leaves numbers/symbols untimed)
    let a = i - 1;
    while (a >= 0 && !Number.isFinite(words[a]!.end)) a--;
    let b = i;
    while (b < words.length && !Number.isFinite(words[b]!.start)) b++;
    const t0 = a >= 0 ? words[a]!.end : 0;
    const t1 = b < words.length ? words[b]!.start : t0 + (b - a) * 0.3;
    const slot = (t1 - t0) / Math.max(1, b - a - 1);
    const k = i - a - 1;
    w.start = t0 + slot * k;
    w.end = t0 + slot * (k + 1);
  }
  words.sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    const next = words[i + 1];
    if (w.end < w.start + MIN_WORD) w.end = w.start + MIN_WORD;
    if (next) {
      if (next.start < w.start + MIN_WORD) next.start = w.start + MIN_WORD;
      if (w.end > next.start) w.end = next.start;
    }
  }
  return words.map((w) => ({ ...w, start: round(w.start), end: round(w.end) }));
}

function fromRaw(r: RawWord): Word {
  const text = (r.word ?? r.text ?? "").toString();
  const conf = r.probability ?? r.score ?? r.confidence;
  const w: Word = {
    id: newId("w"),
    start: r.start ?? NaN,
    end: r.end ?? NaN,
    text,
    originalText: text.trim(),
  };
  if (typeof conf === "number" && Number.isFinite(conf)) w.confidence = conf;
  const sp = r.speaker_id ?? r.speakerId ?? r.speaker;
  if (sp) w.speakerId = sp;
  return w;
}

/**
 * Parse transcription JSON from faster-whisper, OpenAI verbose_json, WhisperX, or this tool's own format.
 * Accepts `{words:[...]}`, `{segments:[{words:[...]}]}` or a bare array.
 */
export function parseTranscriptJson(input: unknown, fallbackLanguage = "en"): Transcript {
  const obj = (Array.isArray(input) ? { words: input } : input) as Record<string, unknown>;
  if (!obj || typeof obj !== "object") throw new Error("Transcript JSON must be an object or array");
  let raw: RawWord[] = [];
  if (Array.isArray(obj.words)) raw = obj.words as RawWord[];
  else if (Array.isArray(obj.segments)) {
    for (const seg of obj.segments as Array<{ words?: RawWord[]; text?: string; start?: number; end?: number }>) {
      if (Array.isArray(seg.words) && seg.words.length) raw.push(...seg.words);
      else if (seg.text && seg.start != null && seg.end != null) {
        raw.push(...spreadText(seg.text, seg.start, seg.end).map((w) => ({ word: w.text, start: w.start, end: w.end })));
      }
    }
  } else throw new Error("Transcript JSON has no `words` or `segments`");
  const words = normalizeWords(raw.map(fromRaw));
  if (!words.length) throw new Error("Transcript contains no words");
  const language = typeof obj.language === "string" ? obj.language : fallbackLanguage;
  return {
    language,
    script: detectScript(words.map((w) => w.text).join(" ")),
    words,
    provider: typeof obj.provider === "string" ? obj.provider : undefined,
  };
}

/** Distribute a segment's text across its time range proportionally to word length (used when no word timings exist). */
export function spreadText(text: string, start: number, end: number): Word[] {
  const toks = text.split(/\s+/).filter(Boolean);
  const total = toks.reduce((n, t) => n + Math.max(1, t.length), 0);
  let cur = start;
  return toks.map((t) => {
    const dur = ((end - start) * Math.max(1, t.length)) / total;
    const w: Word = { id: newId("w"), text: t, start: cur, end: cur + dur, originalText: t };
    cur += dur;
    return w;
  });
}

/**
 * Change script without translating. "roman" transliterates Devanagari words (keeping the original in
 * originalText); "original" restores each word's originalText where it was transliterated.
 */
export function convertScript(tr: Transcript, to: "roman" | "original"): Transcript {
  const words = tr.words.map((w) => {
    if (to === "roman") {
      if (!/[ऀ-ॿ]/.test(w.text)) return w;
      return { ...w, originalText: w.originalText ?? w.text, text: devanagariToRoman(w.text) };
    }
    if (w.originalText && /[ऀ-ॿ]/.test(w.originalText) && !/[ऀ-ॿ]/.test(w.text)) return { ...w, text: w.originalText };
    return w;
  });
  return { ...tr, words, script: detectScript(words.map((w) => w.text).join(" ")) };
}

function parseTs(s: string): number {
  const m = s.trim().replace(",", ".").match(/^(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/);
  if (!m) throw new Error(`Bad timestamp: ${s}`);
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

/** Import SRT/VTT cues as a transcript with *estimated* word timings (flagged via provider). */
export function parseSubtitleText(src: string, language = "en"): Transcript {
  const words: Word[] = [];
  const blocks = src.replace(/\r/g, "").replace(/^﻿?WEBVTT.*\n/, "").split(/\n{2,}/);
  for (const b of blocks) {
    const lines = b.split("\n").filter((l) => l.trim());
    const ti = lines.findIndex((l) => l.includes("-->"));
    if (ti < 0) continue;
    const [a, bb] = lines[ti]!.split("-->");
    const text = lines.slice(ti + 1).join(" ").replace(/<[^>]+>/g, "");
    words.push(...spreadText(text, parseTs(a!), parseTs(bb!.trim().split(/\s+/)[0]!)));
  }
  const norm = normalizeWords(words);
  return { language, script: detectScript(norm.map((w) => w.text).join(" ")), words: norm, provider: "subtitle-import" };
}
