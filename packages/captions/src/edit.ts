import type { CaptionProject, Word } from "./types";
import { getGroups, touch } from "./project";
import { newId } from "./ids";
import { detectScript } from "./script";
import { heroIds, suggestEmojis } from "./keywords";

/** Pure, immutable editing operations. Each returns a new project. */

const MIN = 0.04;

function mapWords(p: CaptionProject, fn: (words: Word[]) => Word[]): CaptionProject {
  const words = fn(p.transcript.words);
  return touch({ ...p, transcript: { ...p.transcript, words, script: detectScript(words.map((w) => w.text).join(" ")) } });
}

/** Change a word's text; timing and originalText are preserved. */
export function setWordText(p: CaptionProject, id: string, text: string): CaptionProject {
  return mapWords(p, (ws) => ws.map((w) => (w.id === id ? { ...w, text, originalText: w.originalText ?? w.text } : w)));
}

/**
 * Toggle a word's hero/emphasis state. Without `value` it flips what is currently shown, so an automatically
 * picked keyword becomes explicitly suppressed (false) and an ordinary word becomes explicitly emphasised (true).
 */
export function toggleEmphasis(p: CaptionProject, id: string, value?: boolean): CaptionProject {
  const shown = heroIds(p.transcript.words, getGroups(p), p.style).has(id);
  return mapWords(p, (ws) => ws.map((w) => (w.id === id ? { ...w, emphasis: value ?? !shown } : w)));
}

/** Words currently rendered as hero/emphasis (explicit or automatic). */
export function shownHeroes(p: CaptionProject): Set<string> {
  return heroIds(p.transcript.words, getGroups(p), p.style);
}

export function setEmoji(p: CaptionProject, id: string, emoji: string | undefined): CaptionProject {
  return mapWords(p, (ws) =>
    ws.map((w) => {
      if (w.id !== id) return w;
      const { emoji: _old, ...rest } = w;
      return emoji ? { ...rest, emoji } : rest;
    }),
  );
}

/** Add suggested emojis (max one per caption) without touching emojis the user already set. */
export function applyAutoEmojis(p: CaptionProject): CaptionProject {
  const sugg = suggestEmojis(p.transcript.words, getGroups(p));
  const groupsWithEmoji = new Set(getGroups(p).filter((g) => g.wordIds.some((id) => p.transcript.words.find((w) => w.id === id)?.emoji)).map((g) => g.id));
  const allowed = new Set(getGroups(p).filter((g) => !groupsWithEmoji.has(g.id)).flatMap((g) => g.wordIds));
  return mapWords(p, (ws) => ws.map((w) => (allowed.has(w.id) && sugg.has(w.id) ? { ...w, emoji: sugg.get(w.id) } : w)));
}

export function clearEmojis(p: CaptionProject): CaptionProject {
  return mapWords(p, (ws) => ws.map(({ emoji: _e, ...w }) => w));
}

/** Set a word's timing, clamped so words never overlap or invert. */
export function setWordTiming(p: CaptionProject, id: string, start: number, end: number): CaptionProject {
  return mapWords(p, (ws) => {
    const i = ws.findIndex((w) => w.id === id);
    if (i < 0) return ws;
    const lo = ws[i - 1]?.end ?? 0;
    const hi = ws[i + 1]?.start ?? Infinity;
    let s = Math.max(lo, start);
    let e = Math.min(hi, end);
    if (e - s < MIN) {
      if (s + MIN <= hi) e = s + MIN;
      else {
        e = hi;
        s = Math.max(lo, hi - MIN);
      }
    }
    return ws.map((w, j) => (j === i ? { ...w, start: round(s), end: round(e) } : w));
  });
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** Shift a word's start (and the previous word's end) as when dragging the boundary between two words. */
export function moveBoundary(p: CaptionProject, id: string, t: number): CaptionProject {
  return mapWords(p, (ws) => {
    const i = ws.findIndex((w) => w.id === id);
    if (i < 0) return ws;
    const w = ws[i]!;
    const prev = ws[i - 1];
    const lo = (prev ? prev.start + MIN : 0);
    const hi = w.end - MIN;
    const nt = round(Math.min(hi, Math.max(lo, t)));
    return ws.map((x, j) => {
      if (j === i) return { ...x, start: nt };
      if (prev && j === i - 1 && Math.abs(prev.end - w.start) < 0.05) return { ...x, end: nt };
      return x;
    });
  });
}

/** Split one word into two at character offset, dividing its time proportionally. */
export function splitWord(p: CaptionProject, id: string, at: number): CaptionProject {
  return mapWords(p, (ws) => {
    const i = ws.findIndex((w) => w.id === id);
    const w = ws[i];
    if (!w || at <= 0 || at >= w.text.length) return ws;
    const a = w.text.slice(0, at);
    const b = w.text.slice(at);
    const mid = round(w.start + ((w.end - w.start) * a.length) / w.text.length);
    const out = [...ws];
    out.splice(i, 1, { ...w, text: a, end: mid }, { ...w, id: newId("w"), text: b, start: mid, originalText: b, emphasis: false });
    return out;
  });
}

export function mergeWordWithNext(p: CaptionProject, id: string): CaptionProject {
  return mapWords(p, (ws) => {
    const i = ws.findIndex((w) => w.id === id);
    const w = ws[i];
    const n = ws[i + 1];
    if (!w || !n) return ws;
    const out = [...ws];
    out.splice(i, 2, { ...w, text: w.text + n.text, end: n.end, originalText: (w.originalText ?? w.text) + (n.originalText ?? n.text) });
    return out;
  });
}

export function deleteWord(p: CaptionProject, id: string): CaptionProject {
  return mapWords(p, (ws) => ws.filter((w) => w.id !== id));
}

/**
 * Replace the text of consecutive words with free-form text. Same token count keeps per-word timing 1:1;
 * otherwise tokens are re-spread over the original time span proportionally to their length.
 */
export function retextWords(p: CaptionProject, ids: string[], newText: string): CaptionProject {
  const toks = newText.split(/\s+/).filter(Boolean);
  if (!toks.length || !ids.length) return p;
  return mapWords(p, (ws) => {
    const first = ws.findIndex((w) => w.id === ids[0]);
    const old = ids.map((id) => ws.find((w) => w.id === id)).filter((w): w is Word => !!w);
    if (first < 0 || !old.length) return ws;
    let repl: Word[];
    if (toks.length === old.length) {
      repl = old.map((w, i) => ({ ...w, text: toks[i]!, originalText: w.originalText ?? w.text }));
    } else {
      const start = old[0]!.start;
      const end = old[old.length - 1]!.end;
      const total = toks.reduce((n, t) => n + Math.max(1, t.length), 0);
      let cur = start;
      repl = toks.map((t, i) => {
        const d = ((end - start) * Math.max(1, t.length)) / total;
        const w: Word = { id: old[i]?.id ?? newId("w"), start: round(cur), end: round(cur + d), text: t, originalText: old[i]?.originalText ?? old[i]?.text ?? t };
        if (old[i]?.speakerId) w.speakerId = old[i]!.speakerId;
        cur += d;
        return w;
      });
    }
    const out = [...ws];
    out.splice(first, old.length, ...repl);
    return out;
  });
}

// ---------- caption group (segment) edits: materialise automatic grouping as manual breaks ----------

function manualBreaksFromCurrent(p: CaptionProject): string[] {
  return getGroups(p).map((g) => g.wordIds[0]!);
}

export function splitGroupAt(p: CaptionProject, wordId: string): CaptionProject {
  const breaks = new Set(manualBreaksFromCurrent(p));
  breaks.add(wordId);
  return touch({ ...p, grouping: { ...p.grouping, mode: "manual", manualBreaks: [...breaks] } });
}

export function mergeGroupWithPrevious(p: CaptionProject, groupId: string): CaptionProject {
  const groups = getGroups(p);
  const g = groups.find((x) => x.id === groupId);
  if (!g) return p;
  const breaks = new Set(manualBreaksFromCurrent(p));
  breaks.delete(g.wordIds[0]!);
  const first = p.transcript.words[0]?.id;
  if (first) breaks.add(first);
  return touch({ ...p, grouping: { ...p.grouping, mode: "manual", manualBreaks: [...breaks] } });
}

export function resetToAutoGrouping(p: CaptionProject): CaptionProject {
  return touch({ ...p, grouping: { ...p.grouping, mode: "auto", manualBreaks: [] } });
}

/** Linear undo/redo history with optional coalescing of rapid edits (e.g. dragging). */
export class History<T> {
  private past: T[] = [];
  private future: T[] = [];
  private lastKey: string | null = null;
  constructor(public present: T, private limit = 200) {}

  commit(next: T, coalesceKey?: string): T {
    if (coalesceKey && coalesceKey === this.lastKey) {
      this.present = next;
      return next;
    }
    this.past.push(this.present);
    if (this.past.length > this.limit) this.past.shift();
    this.present = next;
    this.future = [];
    this.lastKey = coalesceKey ?? null;
    return next;
  }
  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }
  undo(): T {
    const prev = this.past.pop();
    if (prev === undefined) return this.present;
    this.future.push(this.present);
    this.present = prev;
    this.lastKey = null;
    return prev;
  }
  redo(): T {
    const nxt = this.future.pop();
    if (nxt === undefined) return this.present;
    this.past.push(this.present);
    this.present = nxt;
    this.lastKey = null;
    return nxt;
  }
}
