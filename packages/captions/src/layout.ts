import type { CaptionStyle, Ctx2D, Frame, Word } from "./types";
import { applyCase } from "./presets";

export interface LaidWord {
  word: Word;
  /** display text after case transform (and emoji) */
  text: string;
  line: number;
  /** left edge (px, frame space, before group transform) */
  x: number;
  /** vertical centre of the line (px) */
  y: number;
  w: number;
  /** this word's font size and CSS font string */
  size: number;
  font: string;
  /** rendered in the hero tier */
  hero: boolean;
  /** index of this hero across the whole video (drives colour cycling); -1 if not a hero */
  heroIndex: number;
}

export interface LaidLine {
  y: number;
  x0: number;
  x1: number;
  h: number;
}

export interface Layout {
  words: LaidWord[];
  lines: LaidLine[];
  /** base (body) font size after any shrink-to-fit */
  fontSize: number;
  /** block bounds */
  box: { x: number; y: number; w: number; h: number };
  /** centre of the block, the pivot for group transforms */
  cx: number;
  cy: number;
  /** true if the text was shrunk to fit */
  shrunk: boolean;
}

const fmt = (px: number) => Math.round(px * 100) / 100;

/** Colour-emoji fonts per OS, appended to every font so emojis never render as empty boxes. */
const EMOJI_FALLBACK = `"Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji"`;
const withEmoji = (family: string) => (family.includes("Emoji") ? family : `${family}, ${EMOJI_FALLBACK}`);

export function fontString(style: CaptionStyle, px: number): string {
  return `${style.font.italic ? "italic " : ""}${style.font.weight} ${fmt(px)}px ${withEmoji(style.font.family)}`;
}

export function heroFontString(style: CaptionStyle, px: number): string {
  const h = style.hero!;
  return `${h.italic ? "italic " : ""}${h.weight} ${fmt(px)}px ${withEmoji(h.family)}`;
}

export function baseFontSize(style: CaptionStyle, frame: Frame): number {
  const ref = style.font.sizeRef === "min" ? Math.min(frame.width, frame.height) : frame.height;
  return style.font.size * ref;
}

/** Split widths into exactly k lines minimising the widest line (keeps lines balanced). */
function balancedSplit(widths: number[], gap: number, k: number): number[] {
  const n = widths.length;
  const pre = [0];
  for (const w of widths) pre.push(pre[pre.length - 1]! + w + gap);
  const span = (i: number, j: number) => pre[j]! - pre[i]! - gap; // words i..j-1
  const INF = 1e18;
  const dp: number[][] = Array.from({ length: k + 1 }, () => Array(n + 1).fill(INF));
  const cut: number[][] = Array.from({ length: k + 1 }, () => Array(n + 1).fill(0));
  dp[0]![0] = 0;
  for (let l = 1; l <= k; l++) {
    for (let j = l; j <= n; j++) {
      for (let i = l - 1; i < j; i++) {
        const v = Math.max(dp[l - 1]![i]!, span(i, j));
        if (v < dp[l]![j]!) {
          dp[l]![j] = v;
          cut[l]![j] = i;
        }
      }
    }
  }
  const breaks: number[] = [];
  let j = n;
  for (let l = k; l >= 1; l--) {
    breaks.unshift(cut[l]![j]!);
    j = cut[l]![j]!;
  }
  return breaks; // start index of each line
}

/** Greedy line starts within [from, to), respecting maxW. */
function greedyStarts(widths: number[], gap: number, maxW: number, from: number, to: number): number[] {
  const starts = [from];
  let cur = 0;
  for (let i = from; i < to; i++) {
    const w = widths[i]!;
    if (i === from) cur = w;
    else if (cur + gap + w <= maxW) cur += gap + w;
    else {
      starts.push(i);
      cur = w;
    }
  }
  return starts;
}

export interface LayoutOptions {
  /** ids rendered in the hero tier (see heroIds) */
  heroes?: Set<string>;
  /** hero index offset for this group, so colours cycle through the video */
  heroIndexBase?: number;
}

/**
 * Lay out one caption group. Words are measured with their real fonts (Devanagari, Latin and mixed text all use true
 * advance widths). Body text is balanced across lines; hero words can take their own line and their own size.
 * Text shrinks if it cannot fit, keeping room for the largest pop, and the block is clamped to the safe area.
 */
export function layoutGroup(ctx: Ctx2D, words: Word[], style: CaptionStyle, frame: Frame, opts: LayoutOptions = {}): Layout {
  const maxW = Math.min(style.layout.width, 1 - style.layout.safe.left - style.layout.safe.right) * frame.width;
  const base = baseFontSize(style, frame);
  const hs = style.hero;
  const isHero = words.map((w) => (opts.heroes ? opts.heroes.has(w.id) : !!w.emphasis));
  const useHeroTier = !!hs;
  let heroCounter = opts.heroIndexBase ?? 0;
  const heroIndex = isHero.map((h) => (h ? heroCounter++ : -1));
  const texts = words.map((w, i) => {
    const prev = words[i - 1];
    const sentenceStart = i === 0 || (prev ? /[.!?…।]["')\]]*$/.test(prev.text) : false);
    const mode = useHeroTier && isHero[i] ? hs!.caseMode : style.font.caseMode;
    let t = applyCase(w.text, mode, sentenceStart);
    // a hero on its own line reads as a title: drop trailing commas/full stops (keep ? and !)
    if (useHeroTier && isHero[i] && hs!.ownLine) t = t.replace(/[.,;:…।]+$/u, "") || t;
    return w.emoji ? `${t} ${w.emoji}` : t;
  });
  const ownLine = useHeroTier && hs!.ownLine;
  const align = style.layout.align ?? "center";

  let k = 1; // shrink factor
  let shrunk = false;
  let sizes: number[] = [];
  let fonts: string[] = [];
  let widths: number[] = [];
  let gap = 0;
  let starts: number[] = [0];
  const pillPad = style.background.mode === "word" ? style.background.padX * 2 : 0;
  for (let attempt = 0; attempt < 28; attempt++) {
    const size = base * k;
    sizes = words.map((_, i) => (useHeroTier && isHero[i] ? size * hs!.scale : size));
    fonts = words.map((_, i) => (useHeroTier && isHero[i] ? heroFontString(style, sizes[i]!) : fontString(style, sizes[i]!)));
    widths = texts.map((t, i) => {
      ctx.font = fonts[i]!;
      if ("letterSpacing" in ctx) (ctx as unknown as { letterSpacing: string }).letterSpacing = `${style.font.letterSpacing * sizes[i]!}px`;
      return ctx.measureText(t).width + pillPad * sizes[i]!;
    });
    ctx.font = fontString(style, size);
    // a word must still fit when it pops to its largest scale, or it would leave the frame
    const peak = words.map((w, i) =>
      useHeroTier && isHero[i] ? 1.04 : Math.max(1, style.motion.active.scale * (isHero[i] ? style.motion.emphasis.scale : 1)),
    );
    // room for the outline and for the biggest pop so neighbours never collide
    const pop = Math.max(...peak) - 1;
    gap = ctx.measureText(" ").width + style.stroke.width * size + pop * size * 1.6 + (pillPad ? size * 0.12 : 0);
    const widestScaled = Math.max(...widths.map((w, i) => w * peak[i]!));

    // line breaking: hero words on their own line split the group into runs
    starts = [];
    let bodyLines = 0;
    let i = 0;
    while (i < words.length) {
      if (ownLine && isHero[i]) {
        starts.push(i);
        i++;
        continue;
      }
      let j = i;
      while (j < words.length && !(ownLine && isHero[j])) j++;
      const greedy = greedyStarts(widths, gap, maxW, i, j);
      // centred body text reads best balanced; left-aligned stacks keep the natural greedy rag
      const run = align === "center" && greedy.length > 1 ? balancedSplit(widths.slice(i, j), gap, greedy.length).map((s) => s + i) : greedy;
      starts.push(...run);
      bodyLines += run.length;
      i = j;
    }
    if (widestScaled <= maxW && bodyLines <= style.layout.maxLines) break;
    k *= 0.94;
    shrunk = true;
  }
  const size = base * k;

  // per-line metrics
  const lineCount = starts.length;
  const lineW: number[] = [];
  const lineH: number[] = [];
  for (let l = 0; l < lineCount; l++) {
    const a = starts[l]!;
    const b = starts[l + 1] ?? words.length;
    let w = 0;
    let h = 0;
    for (let i = a; i < b; i++) {
      w += widths[i]! + (i > a ? gap : 0);
      h = Math.max(h, sizes[i]! * style.font.lineHeight);
    }
    lineW.push(w);
    lineH.push(h);
  }
  const blockW = Math.max(...lineW);
  const blockH = lineH.reduce((a, b) => a + b, 0);

  // position, clamped to the safe area
  const s = style.layout.safe;
  let cx = style.layout.x * frame.width;
  let cy = style.layout.y * frame.height;
  cx = Math.min(Math.max(cx, s.left * frame.width + blockW / 2), frame.width - s.right * frame.width - blockW / 2);
  const top = s.top * frame.height;
  const bottom = frame.height - s.bottom * frame.height;
  cy = Math.min(Math.max(cy, top + blockH / 2), Math.max(top + blockH / 2, bottom - blockH / 2));

  const laid: LaidWord[] = [];
  const lines: LaidLine[] = [];
  let yTop = cy - blockH / 2;
  for (let l = 0; l < lineCount; l++) {
    const a = starts[l]!;
    const b = starts[l + 1] ?? words.length;
    const y = yTop + lineH[l]! / 2;
    let x = align === "left" ? cx - blockW / 2 : cx - lineW[l]! / 2;
    lines.push({ y, x0: x, x1: x + lineW[l]!, h: lineH[l]! });
    for (let i = a; i < b; i++) {
      laid.push({ word: words[i]!, text: texts[i]!, line: l, x, y, w: widths[i]!, size: sizes[i]!, font: fonts[i]!, hero: isHero[i]!, heroIndex: heroIndex[i]! });
      x += widths[i]! + gap;
    }
    yTop += lineH[l]!;
  }
  return { words: laid, lines, fontSize: size, box: { x: cx - blockW / 2, y: cy - blockH / 2, w: blockW, h: blockH }, cx, cy, shrunk };
}
