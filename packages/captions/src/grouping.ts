import type { CaptionGroup, CaptionStyle, GroupingOptions, Word } from "./types";
import { graphemeLength } from "./script";

export function groupingFromStyle(style: CaptionStyle, prev?: Partial<GroupingOptions>): GroupingOptions {
  return {
    mode: prev?.mode ?? "auto",
    maxWords: style.layout.maxWords,
    maxCharsPerLine: style.layout.maxCharsPerLine,
    maxLines: style.layout.maxLines,
    maxGap: prev?.maxGap ?? 0.7,
    breakOnSentence: prev?.breakOnSentence ?? true,
    manualBreaks: prev?.manualBreaks ?? [],
  };
}

const SENTENCE_END = /[.!?…।؟]["')\]]*$/;
const CLAUSE_END = /[,;:—–،]["')\]]*$/;

/** Visual length in user-perceived characters (Devanagari conjuncts count once). */
export const wordLen = (w: Word) => graphemeLength(w.text);

/**
 * Group words into readable captions. Auto mode breaks on: sentence ends, long silences,
 * word and character budgets (maxCharsPerLine * maxLines) and prefers clause boundaries when
 * a group is already more than half full. Manual mode uses exactly the stored break ids.
 */
export function groupWords(words: Word[], opts: GroupingOptions): CaptionGroup[] {
  if (!words.length) return [];
  const groups: CaptionGroup[] = [];
  let cur: Word[] = [];
  const flush = () => {
    if (!cur.length) return;
    groups.push({ id: `g_${cur[0]!.id}`, wordIds: cur.map((w) => w.id), start: cur[0]!.start, end: cur[cur.length - 1]!.end });
    cur = [];
  };

  if (opts.mode === "manual") {
    const breaks = new Set(opts.manualBreaks);
    for (const w of words) {
      if (breaks.has(w.id)) flush();
      cur.push(w);
    }
    flush();
    return groups;
  }

  const charBudget = opts.maxCharsPerLine * opts.maxLines;
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    const prev = cur[cur.length - 1];
    if (prev) {
      const gap = w.start - prev.end;
      const chars = cur.reduce((n, x) => n + wordLen(x) + 1, 0) + wordLen(w);
      const overWords = cur.length >= opts.maxWords;
      const overChars = chars > charBudget;
      const afterSentence = opts.breakOnSentence && SENTENCE_END.test(prev.text);
      const longPause = gap > opts.maxGap;
      const clauseBreak = CLAUSE_END.test(prev.text) && cur.length >= Math.ceil(opts.maxWords / 2);
      if (overWords || overChars || afterSentence || longPause || clauseBreak) flush();
    }
    cur.push(w);
  }
  flush();
  return mergeOrphans(groups, words, opts);
}

/** Avoid one-word trailing captions when they fit onto the previous caption without a pause. */
function mergeOrphans(groups: CaptionGroup[], words: Word[], opts: GroupingOptions): CaptionGroup[] {
  if (opts.maxWords <= 1) return groups;
  const byId = new Map(words.map((w) => [w.id, w]));
  const out: CaptionGroup[] = [];
  for (const g of groups) {
    const prev = out[out.length - 1];
    // one extra word is allowed to absorb an orphan, as long as the character budget still holds
    if (prev && g.wordIds.length === 1 && prev.wordIds.length <= opts.maxWords) {
      const lastPrev = byId.get(prev.wordIds[prev.wordIds.length - 1]!)!;
      const w = byId.get(g.wordIds[0]!)!;
      const sentenceDone = opts.breakOnSentence && SENTENCE_END.test(lastPrev.text);
      const chars = prev.wordIds.reduce((n, id) => n + wordLen(byId.get(id)!) + 1, 0) + wordLen(w);
      if (!sentenceDone && w.start - lastPrev.end <= opts.maxGap && chars <= opts.maxCharsPerLine * opts.maxLines) {
        prev.wordIds.push(w.id);
        prev.end = w.end;
        continue;
      }
    }
    out.push({ ...g, wordIds: [...g.wordIds] });
  }
  return out;
}

/** Time window during which a group is on screen: from its first word to just after its last, never overlapping the next group. */
export function displayWindow(groups: CaptionGroup[], index: number, hold: number): { start: number; end: number } {
  const g = groups[index]!;
  const next = groups[index + 1];
  const end = next ? Math.min(g.end + hold, Math.max(next.start, g.end)) : g.end + hold;
  return { start: g.start, end };
}

/** Index of the group visible at time t (binary search), or -1. */
export function findGroupAt(groups: CaptionGroup[], t: number, hold: number): number {
  let lo = 0;
  let hi = groups.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (groups[mid]!.start <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (found < 0) return -1;
  const win = displayWindow(groups, found, hold);
  return t < win.end ? found : -1;
}
