import { describe, expect, it } from "vitest";
import {
  CaptionRenderer, PRESETS, applyPreset, createProject, deleteWord, detectScript, devanagariToRoman, evalEntrance,
  getGroups, getPreset, graphemeLength, groupWords, groupingFromStyle, History, mergeGroupWithPrevious, mergeWordWithNext,
  moveBoundary, normalizeWords, parseSubtitleText, parseTranscriptJson, retextWords, setWordText, setWordTiming,
  splitGroupAt, splitWord, toASS, toSRT, toVTT, toggleEmphasis, validateProject, layoutGroup, computeGroupState, stateKey,
  keywordScore, shownHeroes, applyAutoEmojis, clearEmojis, emojiFor,
  type Ctx2D, type Word,
} from "../src";

/** Deterministic fake canvas context: every glyph is 0.55em wide. Enough for layout and state tests. */
function fakeCtx(): Ctx2D {
  const state = { font: "700 40px Inter" };
  const ctx: Record<string, unknown> = {
    get font() { return state.font; },
    set font(v: string) { state.font = v; },
    measureText(t: string) {
      const px = Number(/(\d+(?:\.\d+)?)px/.exec(state.font)?.[1] ?? 40);
      return { width: [...t].length * px * 0.55 };
    },
    clearRect() {}, save() {}, restore() {}, translate() {}, scale() {}, fillText() {}, strokeText() {}, beginPath() {},
    moveTo() {}, arcTo() {}, closePath() {}, fill() {}, rect() {}, clip() {},
  };
  return ctx as unknown as Ctx2D;
}

const mk = (text: string, start: number, end: number, extra: Partial<Word> = {}): Word => ({ id: `w_${start}_${text}`, text, start, end, ...extra });
const sample = (): Word[] => {
  const t = "So I started building this thing last year, and honestly? It changed everything about how I work.".split(" ");
  return t.map((x, i) => mk(x, i * 0.3, i * 0.3 + 0.28));
};

describe("word timestamp parsing", () => {
  it("parses faster-whisper / OpenAI style segments with words", () => {
    const tr = parseTranscriptJson({ language: "en", segments: [{ words: [{ word: " Hello", start: 0.1, end: 0.4, probability: 0.97 }, { word: " world.", start: 0.5, end: 0.9, probability: 0.9 }] }] });
    expect(tr.words.map((w) => w.text)).toEqual(["Hello", "world."]);
    expect(tr.words[0]!.confidence).toBe(0.97);
    expect(tr.language).toBe("en");
  });
  it("does not fabricate confidence", () => {
    const tr = parseTranscriptJson({ words: [{ word: "hi", start: 0, end: 0.3 }] });
    expect(tr.words[0]!.confidence).toBeUndefined();
  });
  it("interpolates untimed words (WhisperX numbers) between neighbours", () => {
    const tr = parseTranscriptJson({ segments: [{ words: [{ word: "in", start: 1, end: 1.2 }, { word: "2024" }, { word: "we", start: 2, end: 2.2 }] }] });
    const w = tr.words[1]!;
    expect(w.start).toBeGreaterThanOrEqual(1.2 - 1e-6);
    expect(w.end).toBeLessThanOrEqual(2 + 1e-6);
  });
  it("repairs overlaps and zero-length words", () => {
    const out = normalizeWords([mk("a", 0, 1), mk("b", 0.5, 0.5), mk("c", 0.6, 1.2)]);
    for (let i = 1; i < out.length; i++) expect(out[i]!.start).toBeGreaterThanOrEqual(out[i - 1]!.end - 1e-9);
    for (const w of out) expect(w.end).toBeGreaterThan(w.start);
  });
  it("rejects empty transcripts", () => {
    expect(() => parseTranscriptJson({ words: [] })).toThrow();
  });
  it("imports SRT with estimated timings", () => {
    const tr = parseSubtitleText("1\n00:00:01,000 --> 00:00:03,000\nhello big world\n");
    expect(tr.words).toHaveLength(3);
    expect(tr.words[0]!.start).toBeCloseTo(1, 3);
    expect(tr.words[2]!.end).toBeCloseTo(3, 3);
  });
});

describe("script and language handling", () => {
  it("detects scripts", () => {
    expect(detectScript("hello there")).toBe("latin");
    expect(detectScript("नमस्ते दोस्तों")).toBe("devanagari");
    expect(detectScript("আমি ভালো আছি")).toBe("bengali");
    expect(detectScript("வணக்கம்")).toBe("tamil");
    expect(detectScript("mujhe लगता है ki yeh bahut accha hai")).toBe("mixed");
  });
  it("counts grapheme clusters, not code points", () => {
    expect(graphemeLength("क्षत्रिय")).toBeLessThan([..."क्षत्रिय"].length);
    expect(graphemeLength("hello")).toBe(5);
  });
  it("transliterates Devanagari to Roman without translating", () => {
    expect(devanagariToRoman("नमस्ते")).toBe("namaste");
    expect(devanagariToRoman("कमल")).toBe("kamal");
    expect(devanagariToRoman("समझ")).toBe("samajh");
    expect(devanagariToRoman("जानता")).toBe("jaanta");
    expect(devanagariToRoman("hello मैं")).toBe("hello main");
  });
});

describe("caption grouping", () => {
  const opts = (o = {}) => ({ ...groupingFromStyle(getPreset("clean-creator")), ...o });
  it("respects maxWords and covers every word exactly once", () => {
    const words = sample();
    const groups = groupWords(words, opts({ maxWords: 4 }));
    expect(groups.flatMap((g) => g.wordIds)).toEqual(words.map((w) => w.id));
    for (const g of groups) expect(g.wordIds.length).toBeLessThanOrEqual(5); // 4 + at most one merged orphan
  });
  it("breaks after sentence-ending punctuation and long pauses", () => {
    const words = [mk("Hello.", 0, 0.3), mk("World", 0.35, 0.6), mk("again", 3, 3.3)];
    const groups = groupWords(words, opts({ maxWords: 10, maxCharsPerLine: 40 }));
    expect(groups.map((g) => g.wordIds.length)).toEqual([1, 1, 1]);
  });
  it("honours manual breaks exactly", () => {
    const words = sample();
    const groups = groupWords(words, opts({ mode: "manual", manualBreaks: [words[3]!.id, words[7]!.id] }));
    expect(groups.map((g) => g.wordIds.length)).toEqual([3, 4, words.length - 7].map((n, i) => (i === 0 ? 3 : n)));
  });
  it("counts Devanagari by grapheme so long conjuncts do not force early breaks", () => {
    const words = ["क्षत्रिय", "विज्ञान", "सम्प्रदाय"].map((t, i) => mk(t, i * 0.4, i * 0.4 + 0.35));
    const groups = groupWords(words, opts({ maxWords: 10, maxCharsPerLine: 14, maxLines: 1 }));
    expect(groups.length).toBeLessThanOrEqual(2);
  });
});

describe("caption layout and positioning", () => {
  const frame = { width: 1080, height: 1920 };
  it("keeps every line inside the frame and safe area", () => {
    const ctx = fakeCtx();
    for (const preset of PRESETS) {
      const words = sample().slice(0, preset.layout.maxWords);
      const l = layoutGroup(ctx, words, preset, frame);
      expect(l.box.x).toBeGreaterThanOrEqual(0);
      expect(l.box.x + l.box.w).toBeLessThanOrEqual(frame.width + 0.5);
      expect(l.box.y + l.box.h).toBeLessThanOrEqual(frame.height * (1 - preset.layout.safe.bottom) + 0.5);
      expect(new Set(l.words.map((w) => w.line)).size).toBeLessThanOrEqual(preset.layout.maxLines);
    }
  });
  it("shrinks text that cannot fit rather than overflowing", () => {
    const ctx = fakeCtx();
    const style = getPreset("center-punch");
    const l = layoutGroup(ctx, [mk("Supercalifragilisticexpialidocious", 0, 1)], style, frame);
    expect(l.shrunk).toBe(true);
    expect(l.box.w).toBeLessThanOrEqual(frame.width * style.layout.width + 1);
  });
  it("leaves room for an emphasised word at its peak pop scale", () => {
    const ctx = fakeCtx();
    const style = getPreset("dynamic-pop");
    const l = layoutGroup(ctx, [mk("EVERYTHING", 0, 1, { emphasis: true })], style, frame);
    const peak = style.motion.active.scale * style.motion.emphasis.scale;
    const maxW = style.layout.width * frame.width;
    expect(l.words[0]!.w * peak).toBeLessThanOrEqual(maxW + 0.5);
  });
  it("clamps a caption dragged below the safe area", () => {
    const ctx = fakeCtx();
    const style = getPreset("clean-creator");
    style.layout.y = 0.99;
    const l = layoutGroup(ctx, sample().slice(0, 3), style, frame);
    expect(l.box.y + l.box.h).toBeLessThanOrEqual(frame.height * (1 - style.layout.safe.bottom) + 0.5);
  });
  it("adapts to landscape and square frames", () => {
    const ctx = fakeCtx();
    for (const f of [{ width: 1920, height: 1080 }, { width: 1080, height: 1080 }]) {
      const l = layoutGroup(ctx, sample().slice(0, 4), getPreset("subtitle-pro"), f);
      expect(l.box.x).toBeGreaterThanOrEqual(0);
      expect(l.box.x + l.box.w).toBeLessThanOrEqual(f.width);
    }
  });
});

describe("animation determinism", () => {
  const frame = { width: 1080, height: 1920 };
  it("entrance eval is a pure function of time", () => {
    const spec = getPreset("dynamic-pop").motion.word;
    for (const t of [0, 0.05, 0.13, 0.4, 1]) expect(evalEntrance(spec, t)).toEqual(evalEntrance(spec, t));
    expect(evalEntrance(spec, 0).scale).toBeCloseTo(spec.scale, 5);
    expect(evalEntrance(spec, 1).scale).toBeCloseTo(1, 3);
    expect(evalEntrance(spec, 1).opacity).toBe(1);
  });
  it("renders identical state keys regardless of seek order", () => {
    const words = sample();
    const style = getPreset("karaoke");
    const groups = groupWords(words, groupingFromStyle(style));
    const r = new CaptionRenderer({ words, groups, style });
    const ctx = fakeCtx();
    const times = [0.2, 2.5, 1.1, 0.2, 5, 2.5, 3.33];
    const first = times.map((t) => r.draw(ctx, t, frame));
    const second = [...times].reverse().map((t) => r.draw(ctx, t, frame)).reverse();
    expect(second).toEqual(first);
    const fresh = new CaptionRenderer({ words, groups, style });
    expect(times.map((t) => fresh.draw(ctx, t, frame))).toEqual(first);
  });
  it("shows nothing outside caption windows and the right group inside", () => {
    const words = sample();
    const style = getPreset("clean-creator");
    const groups = groupWords(words, groupingFromStyle(style));
    const r = new CaptionRenderer({ words, groups, style });
    const ctx = fakeCtx();
    expect(r.draw(ctx, 100, frame)).toBe("-");
    expect(r.draw(ctx, words[0]!.start + 0.1, frame)).not.toBe("-");
  });
  it("word-reveal hides words before their start and activates exactly the spoken word", () => {
    const words = sample().slice(0, 3);
    const style = getPreset("dynamic-pop");
    const groups = groupWords(words, { ...groupingFromStyle(style), maxWords: 3 });
    const layout = layoutGroup(fakeCtx(), words, style, frame);
    const early = computeGroupState(layout, groups, 0, style, words[0]!.start + 0.01);
    expect(early.words.map((w) => w.visible)).toEqual([true, false, false]);
    const mid = computeGroupState(layout, groups, 0, style, words[1]!.start + 0.15);
    expect(mid.words[1]!.activeAmt).toBeGreaterThan(0.9);
    expect(mid.words[0]!.activeAmt).toBe(0);
    expect(stateKey(mid)).toBe(stateKey(computeGroupState(layout, groups, 0, style, words[1]!.start + 0.15)));
  });
  it("karaoke wipe progresses with word timing and keeps spoken words coloured", () => {
    const words = sample().slice(0, 3);
    const style = getPreset("karaoke");
    const groups = groupWords(words, { ...groupingFromStyle(style), maxWords: 3 });
    const layout = layoutGroup(fakeCtx(), words, style, frame);
    const w1 = words[1]!;
    const half = computeGroupState(layout, groups, 0, style, (w1.start + w1.end) / 2);
    expect(half.words[1]!.wipe).toBeCloseTo(0.5, 1);
    expect(half.words[0]!.wipe).toBe(1);
    expect(half.words[2]!.wipe).toBe(0);
  });
});

describe("seeking and playback synchronisation", () => {
  it("the group found at t always contains t within its display window", () => {
    const words = sample();
    const style = getPreset("subtitle-pro");
    const groups = groupWords(words, groupingFromStyle(style));
    const r = new CaptionRenderer({ words, groups, style });
    const ctx = fakeCtx();
    for (let t = 0; t < 8; t += 0.07) {
      const s = r.stateAt(ctx, t, { width: 1080, height: 1920 });
      if (!s) continue;
      const g = groups[s.state.groupIndex]!;
      expect(t).toBeGreaterThanOrEqual(g.start - 1e-9);
      expect(t).toBeLessThan(g.end + style.motion.hold + 1e-9);
    }
  });
});

describe("transcript editing", () => {
  const proj = () => createProject({ name: "t", transcript: { language: "en", script: "latin", words: sample() } });
  it("changes text without losing timing and keeps original", () => {
    const p = proj();
    const w = p.transcript.words[2]!;
    const q = setWordText(p, w.id, "building!");
    const nw = q.transcript.words[2]!;
    expect(nw.start).toBe(w.start);
    expect(nw.end).toBe(w.end);
    expect(nw.originalText).toBe(w.originalText ?? w.text);
    expect(nw.text).toBe("building!");
  });
  it("clamps timing edits so words never overlap", () => {
    const p = proj();
    const w = p.transcript.words[3]!;
    const q = setWordTiming(p, w.id, w.start - 5, w.end + 5);
    const ws = q.transcript.words;
    expect(ws[3]!.start).toBeGreaterThanOrEqual(ws[2]!.end - 1e-9);
    expect(ws[3]!.end).toBeLessThanOrEqual(ws[4]!.start + 1e-9);
  });
  it("splits and merges words and deletes", () => {
    let p = proj();
    const n = p.transcript.words.length;
    const w = p.transcript.words[2]!;
    p = splitWord(p, w.id, 3);
    expect(p.transcript.words).toHaveLength(n + 1);
    p = mergeWordWithNext(p, w.id);
    expect(p.transcript.words).toHaveLength(n);
    p = deleteWord(p, w.id);
    expect(p.transcript.words).toHaveLength(n - 1);
  });
  it("retexts a span, re-spreading timing when token counts differ", () => {
    const p = proj();
    const ids = p.transcript.words.slice(0, 3).map((w) => w.id);
    const q = retextWords(p, ids, "Well that is how");
    expect(q.transcript.words.slice(0, 4).map((w) => w.text)).toEqual(["Well", "that", "is", "how"]);
    expect(q.transcript.words[0]!.start).toBe(p.transcript.words[0]!.start);
    expect(q.transcript.words[3]!.end).toBeCloseTo(p.transcript.words[2]!.end, 2);
  });
  it("moves a boundary between adjacent words", () => {
    const p = proj();
    const w = p.transcript.words[1]!;
    const q = moveBoundary(p, w.id, w.start + 0.05);
    expect(q.transcript.words[1]!.start).toBeCloseTo(w.start + 0.05, 3);
  });
  it("splits and merges caption groups via manual breaks", () => {
    let p = proj();
    const before = getGroups(p).length;
    const target = p.transcript.words[1]!;
    p = splitGroupAt(p, target.id);
    expect(p.grouping.mode).toBe("manual");
    expect(getGroups(p).length).toBe(before + 1);
    const g = getGroups(p).find((x) => x.wordIds[0] === target.id)!;
    p = mergeGroupWithPrevious(p, g.id);
    expect(getGroups(p).length).toBe(before);
  });
  it("undo/redo and coalescing", () => {
    const h = new History(proj());
    const a = setWordText(h.present, h.present.transcript.words[0]!.id, "A");
    h.commit(a);
    h.commit(setWordText(a, a.transcript.words[0]!.id, "B"), "typing");
    h.commit(setWordText(a, a.transcript.words[0]!.id, "BC"), "typing");
    expect(h.present.transcript.words[0]!.text).toBe("BC");
    h.undo();
    expect(h.present.transcript.words[0]!.text).toBe("A");
    h.redo();
    expect(h.present.transcript.words[0]!.text).toBe("BC");
    h.undo(); h.undo();
    expect(h.canUndo).toBe(false);
  });
});

describe("preset switching", () => {
  it("every preset is a complete, valid rendering config", () => {
    expect(PRESETS.length).toBeGreaterThanOrEqual(10);
    const ids = new Set(PRESETS.map((p) => p.id));
    expect(ids.size).toBe(PRESETS.length);
    for (const p of PRESETS) {
      expect(p.font.size).toBeGreaterThan(0);
      expect(p.layout.maxLines).toBeGreaterThanOrEqual(1);
    }
  });
  it("keeps transcript edits, emphasis and manual breaks when switching", () => {
    let p = createProject({ name: "t", transcript: { language: "en", script: "latin", words: sample() } });
    const id = p.transcript.words[4]!.id;
    p = setWordText(p, id, "EDITED");
    p = toggleEmphasis(p, id, true);
    p = splitGroupAt(p, p.transcript.words[2]!.id);
    for (const preset of PRESETS) {
      const q = applyPreset(p, getPreset(preset.id));
      expect(q.transcript.words.find((w) => w.id === id)).toMatchObject({ text: "EDITED", emphasis: true });
      expect(q.grouping.manualBreaks).toEqual(p.grouping.manualBreaks);
      expect(q.style.id).toBe(preset.id);
    }
  });
  it("auto grouping follows the new preset's layout", () => {
    const p = createProject({ name: "t", transcript: { language: "en", script: "latin", words: sample() }, presetId: "subtitle-pro" });
    const q = applyPreset(p, getPreset("center-punch"));
    expect(q.grouping.maxWords).toBe(getPreset("center-punch").layout.maxWords);
    expect(getGroups(q).length).toBeGreaterThan(getGroups(p).length);
  });
  it("validates untrusted project JSON", () => {
    const p = createProject({ name: "t", transcript: { language: "en", script: "latin", words: sample() } });
    expect(() => validateProject(p)).not.toThrow();
    expect(() => validateProject({ ...p, version: 2 })).toThrow();
    expect(() => validateProject({ ...p, transcript: { ...p.transcript, words: [{ id: "a", text: "x", start: 2, end: 1 }] } })).toThrow();
  });
});

describe("subtitle export", () => {
  const p = createProject({ name: "t", transcript: { language: "en", script: "latin", words: sample() }, presetId: "clean-creator" });
  it("SRT is well formed and monotonic", () => {
    const srt = toSRT(p);
    const cues = srt.trim().split(/\n\n/);
    expect(cues.length).toBe(getGroups(p).length);
    expect(cues[0]).toMatch(/^1\n00:00:00,000 --> 00:00:0\d,\d{3}\n/);
    let last = -1;
    for (const c of cues) {
      const m = /(\d+):(\d+):(\d+),(\d+) --> (\d+):(\d+):(\d+),(\d+)/.exec(c)!;
      const s = Number(m[3]) + Number(m[4]) / 1000;
      const e = Number(m[7]) + Number(m[8]) / 1000;
      expect(e).toBeGreaterThan(s);
      expect(s).toBeGreaterThanOrEqual(last);
      last = s;
    }
  });
  it("VTT has header, dot decimals and optional word timing", () => {
    const v = toVTT(p);
    expect(v.startsWith("WEBVTT")).toBe(true);
    expect(v).toMatch(/00:00:00\.000 -->/);
    expect(toVTT(p, { wordTiming: true })).toMatch(/<00:00:00\.\d{3}>/);
  });
  it("applies preset case transforms to subtitle text", () => {
    const up = applyPreset(p, getPreset("dynamic-pop"));
    expect(toSRT(up)).toContain("SO I");
  });
  it("ASS has styles, matching PlayRes and per-word events with active colour", () => {
    const ass = toASS(applyPreset(p, getPreset("karaoke")), { width: 1080, height: 1920 });
    expect(ass).toContain("PlayResX: 1080");
    expect(ass).toContain("PlayResY: 1920");
    expect(ass).toContain("[Events]");
    const dialogues = ass.split("\n").filter((l) => l.startsWith("Dialogue:"));
    expect(dialogues.length).toBe(p.transcript.words.length);
    expect(dialogues[1]).toMatch(/\\c&H/);
  });
  it("keeps Devanagari intact in exports", () => {
    const words = ["नमस्ते", "दोस्तों", "आज", "हम", "बात", "करेंगे"].map((t, i) => mk(t, i * 0.4, i * 0.4 + 0.35));
    const hp = createProject({ name: "h", transcript: { language: "hi", script: "devanagari", words }, presetId: "desi-creator" });
    expect(toSRT(hp)).toContain("नमस्ते");
    expect(toASS(hp, { width: 1080, height: 1920 })).toContain("दोस्तों");
  });
});

describe("hero keywords, emojis and two-tier presets", () => {
  const frame = { width: 1080, height: 1920 };
  const words = () => "where we always eat jalebi together on independence day".split(" ").map((t, i) => mk(t, i * 0.3, i * 0.3 + 0.28));

  it("scores function words zero and content words / numbers high", () => {
    expect(keywordScore(mk("the", 0, 1))).toBe(0);
    expect(keywordScore(mk("hai", 0, 1))).toBe(0);
    expect(keywordScore(mk("that's", 0, 1))).toBe(0);
    expect(keywordScore(mk("independence", 0, 1))).toBeGreaterThan(keywordScore(mk("eat", 0, 1)));
    expect(keywordScore(mk("15", 0, 1))).toBeGreaterThan(5);
  });

  it("picks heroes deterministically and honours explicit overrides", () => {
    const p = createProject({ name: "t", transcript: { language: "en", script: "latin", words: words() }, presetId: "lyrical-stack" });
    const a = shownHeroes(p);
    expect([...a]).toEqual([...shownHeroes(p)]);
    expect(a.size).toBeGreaterThan(0);
    const auto = [...a][0]!;
    const off = toggleEmphasis(p, auto);
    expect(shownHeroes(off).has(auto)).toBe(false);
    expect(off.transcript.words.find((w) => w.id === auto)!.emphasis).toBe(false);
    const plain = p.transcript.words.find((w) => !a.has(w.id))!;
    expect(shownHeroes(toggleEmphasis(p, plain.id)).has(plain.id)).toBe(true);
  });

  it("puts own-line heroes on their own line, bigger, without trailing punctuation", () => {
    const style = getPreset("story-glow");
    const ws = [mk("where", 0, 0.3), mk("we", 0.3, 0.6), mk("eat.", 0.6, 0.9)];
    const l = layoutGroup(fakeCtx(), ws, style, frame, { heroes: new Set([ws[2]!.id]) });
    const hero = l.words.find((w) => w.hero)!;
    const body = l.words.filter((w) => !w.hero);
    expect(hero.text).toBe("EAT");
    expect(hero.size).toBeCloseTo(body[0]!.size * style.hero!.scale, 3);
    expect(new Set(body.map((w) => w.line)).has(hero.line)).toBe(false);
  });

  it("left-aligns stacked lyrical layouts", () => {
    const style = getPreset("lyrical-stack");
    const ws = "itni khoobsurat wife bol ke udhar dekh".split(" ").map((t, i) => mk(t, i, i + 0.5));
    const l = layoutGroup(fakeCtx(), ws, style, { width: 1920, height: 1080 }, { heroes: new Set([ws[1]!.id]) });
    const lineStarts = l.lines.map((ln) => ln.x0);
    expect(Math.max(...lineStarts) - Math.min(...lineStarts)).toBeLessThan(0.5);
    expect(l.lines.length).toBeGreaterThan(2);
  });

  it("hero words appear when spoken and cycle colours", () => {
    const style = getPreset("story-glow");
    const ws = [mk("where", 0, 0.3), mk("we", 0.3, 0.6), mk("eat", 0.6, 0.9)];
    const groups = groupWords(ws, { ...groupingFromStyle(style), maxWords: 4 });
    const l = layoutGroup(fakeCtx(), ws, style, frame, { heroes: new Set([ws[2]!.id]), heroIndexBase: 1 });
    expect(computeGroupState(l, groups, 0, style, 0.4).words[2]!.visible).toBe(false);
    const s = computeGroupState(l, groups, 0, style, 0.85);
    expect(s.words[2]!.visible).toBe(true);
    expect(s.words[2]!.color).toBe(style.hero!.colors[1]);
  });

  it("adds at most one emoji per caption, never overrides the user's, and exports it", () => {
    let p = createProject({ name: "t", transcript: { language: "en", script: "latin", words: "I love chai and money and food".split(" ").map((t, i) => mk(t, i * 0.3, i * 0.3 + 0.28)) }, presetId: "clean-creator" });
    p = applyAutoEmojis(p);
    for (const g of getGroups(p)) {
      const n = g.wordIds.filter((id) => p.transcript.words.find((w) => w.id === id)!.emoji).length;
      expect(n).toBeLessThanOrEqual(1);
    }
    expect(p.transcript.words.find((w) => w.text === "love")!.emoji).toBe("❤️");
    expect(toSRT(p)).toContain("❤️");
    expect(clearEmojis(p).transcript.words.every((w) => !w.emoji)).toBe(true);
    expect(emojiFor("Jalebi!")).toBe("🍮");
  });

  it("ASS carries hero font, size and colour and puts own-line heroes on their own line", () => {
    const p = createProject({ name: "t", transcript: { language: "en", script: "latin", words: words() }, presetId: "serif-glow" });
    const ass = toASS(p, frame);
    expect(ass).toContain("\\fnAnton");
    expect(ass).toMatch(/\\c&H1C26C9&/);
    expect(ass).toContain("\N");
  });

  it("new presets render without overflowing the frame at every aspect ratio", () => {
    for (const id of ["story-glow", "serif-glow", "lyrical-stack"]) {
      for (const f of [{ width: 1080, height: 1920 }, { width: 1920, height: 1080 }, { width: 1080, height: 1080 }]) {
        const ws = words();
        const l = layoutGroup(fakeCtx(), ws.slice(0, 5), getPreset(id), f, { heroes: new Set([ws[4]!.id]) });
        expect(l.box.x).toBeGreaterThanOrEqual(-0.5);
        expect(l.box.x + l.box.w).toBeLessThanOrEqual(f.width + 0.5);
        expect(l.box.y).toBeGreaterThanOrEqual(-0.5);
      }
    }
  });
});
