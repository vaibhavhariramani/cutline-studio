import type { CaptionGroup, CaptionProject, Frame, Word } from "./types";
import { getGroups } from "./project";
import { applyCase } from "./presets";
import { graphemeLength } from "./script";
import { displayWindow } from "./grouping";
import { parseColor } from "./animation";
import { heroIds } from "./keywords";
import { baseFontSize } from "./layout";

interface CueOpts {
  /** override how words split into lines: map of groupId -> index of the first word of each line */
  lineStarts?: Map<string, number[]>;
}

function wordsOf(p: CaptionProject, g: CaptionGroup): Word[] {
  const m = new Map(p.transcript.words.map((w) => [w.id, w]));
  return g.wordIds.map((id) => m.get(id)).filter((w): w is Word => !!w);
}

/** Display text per word: case transform (hero words use the hero case), plus any emoji. */
function displayText(p: CaptionProject, ws: Word[], heroes: Set<string> = new Set()): string[] {
  const hs = p.style.hero;
  return ws.map((w, i) => {
    const prev = ws[i - 1];
    const hero = !!hs && heroes.has(w.id);
    let t = applyCase(w.text, hero ? hs!.caseMode : p.style.font.caseMode, i === 0 || (!!prev && /[.!?…।]["')\]]*$/.test(prev.text)));
    if (hero && hs!.ownLine) t = t.replace(/[.,;:…।]+$/u, "") || t;
    return w.emoji ? `${t} ${w.emoji}` : t;
  });
}

/** Split into at most maxLines lines, balanced by grapheme count (or by explicit line starts). */
export function breakLines(texts: string[], maxLines: number, starts?: number[]): string[] {
  if (starts && starts.length > 1) {
    return starts.map((s, i) => texts.slice(s, starts[i + 1] ?? texts.length).join(" "));
  }
  const total = texts.reduce((n, t) => n + graphemeLength(t) + 1, -1);
  if (maxLines <= 1 || texts.length < 2 || total < 18) return [texts.join(" ")];
  // single split minimising the longer line
  let best = 1;
  let bestMax = Infinity;
  for (let i = 1; i < texts.length; i++) {
    const a = texts.slice(0, i).join(" ");
    const b = texts.slice(i).join(" ");
    const m = Math.max(graphemeLength(a), graphemeLength(b));
    if (m < bestMax) {
      bestMax = m;
      best = i;
    }
  }
  return [texts.slice(0, best).join(" "), texts.slice(best).join(" ")];
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

export function srtTime(t: number): string {
  const ms = Math.round(Math.max(0, t) * 1000);
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
}
export const vttTime = (t: number) => srtTime(t).replace(",", ".");

function cueWindows(p: CaptionProject, groups: CaptionGroup[]) {
  return groups.map((g, i) => {
    const w = displayWindow(groups, i, Math.min(p.style.motion.hold, 0.3));
    return { g, start: g.start, end: Math.max(w.end, g.end) };
  });
}

export function toSRT(p: CaptionProject, opts: CueOpts = {}): string {
  const groups = getGroups(p);
  const heroes = heroIds(p.transcript.words, groups, p.style);
  return (
    cueWindows(p, groups)
      .map(({ g, start, end }, i) => {
        const ws = wordsOf(p, g);
        const lines = breakLines(displayText(p, ws, heroes), p.style.layout.maxLines, opts.lineStarts?.get(g.id));
        return `${i + 1}\n${srtTime(start)} --> ${srtTime(end)}\n${lines.join("\n")}\n`;
      })
      .join("\n")
  );
}

/** WebVTT. With `wordTiming` each cue carries karaoke-style <00:00:01.200> timestamps. */
export function toVTT(p: CaptionProject, opts: CueOpts & { wordTiming?: boolean } = {}): string {
  const groups = getGroups(p);
  const heroes = heroIds(p.transcript.words, groups, p.style);
  const body = cueWindows(p, groups)
    .map(({ g, start, end }) => {
      const ws = wordsOf(p, g);
      const texts = displayText(p, ws, heroes);
      const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      if (opts.wordTiming) {
        const text = ws.map((w, i) => (i === 0 ? "" : `<${vttTime(w.start)}>`) + esc(texts[i]!)).join(" ");
        return `${vttTime(start)} --> ${vttTime(end)}\n${text}\n`;
      }
      const lines = breakLines(texts, p.style.layout.maxLines, opts.lineStarts?.get(g.id));
      return `${vttTime(start)} --> ${vttTime(end)}\n${lines.map(esc).join("\n")}\n`;
    })
    .join("\n");
  return `WEBVTT\n\n${body}`;
}

// ---------------- ASS ----------------

const assColor = (hex: string, alpha = 1) => {
  const [r, g, b] = parseColor(hex);
  const a = Math.round((1 - alpha) * 255);
  const h = (n: number) => n.toString(16).padStart(2, "0").toUpperCase();
  return `&H${h(a)}${h(b)}${h(g)}${h(r)}`;
};
const assTag = (hex: string) => assColor(hex).replace(/^&H00/, "&H") + "&";
const assTime = (t: number) => {
  const cs = Math.round(Math.max(0, t) * 100);
  return `${Math.floor(cs / 360000)}:${pad(Math.floor(cs / 6000) % 60)}:${pad(Math.floor(cs / 100) % 60)}.${pad(cs % 100)}`;
};
const firstFamily = (stack: string) => (stack.split(",")[0] ?? "Arial").replace(/["']/g, "").trim();
const assEsc = (s: string) => s.replace(/[{}\\]/g, "");

/**
 * ASS with word-level highlight, pop/fade entrances and pill/outline styling.
 * ASS is a lossy target (libass lays text out itself, no glow, no spring easing); MP4 export is the
 * pixel-exact path. One Dialogue is emitted per word-state so the active word can change colour and scale.
 */
export function toASS(p: CaptionProject, frame: Frame, opts: CueOpts = {}): string {
  const s = p.style;
  const size = Math.round(baseFontSize(s, frame));
  const groups = getGroups(p);
  const heroes = heroIds(p.transcript.words, groups, s);
  const hs = s.hero;
  let heroCount = 0;
  const phraseBg = s.background.mode === "phrase";
  const marginV = Math.round((1 - s.layout.y) * frame.height - size * s.layout.maxLines * 0.5);
  const style =
    `Style: Default,${firstFamily(s.font.family)},${size},${assColor(s.colors.text)},${assColor(s.colors.active)},` +
    `${phraseBg ? assColor(s.colors.background, s.background.opacity) : assColor(s.colors.stroke)},${assColor(s.colors.shadow, s.shadow.opacity)},` +
    `${s.font.weight >= 600 ? -1 : 0},${s.font.italic ? -1 : 0},0,0,100,100,${s.font.letterSpacing * size},0,` +
    `${phraseBg ? 3 : 1},${(phraseBg ? s.background.padY : s.stroke.width) * size},${Math.max(0, s.shadow.offsetY * size * 0.6)},2,` +
    `${Math.round(s.layout.safe.left * frame.width)},${Math.round(s.layout.safe.right * frame.width)},${Math.max(10, marginV)},1`;

  const events: string[] = [];
  const hold = s.motion.hold;
  const ent = s.motion.entrance;
  groups.forEach((g, gi) => {
    const ws = wordsOf(p, g);
    const texts = displayText(p, ws, heroes);
    const heroIdx = ws.map((w) => (hs && heroes.has(w.id) ? heroCount++ : -1));
    const win = displayWindow(groups, gi, hold);
    const lineStarts = breakLines(texts, s.layout.maxLines, opts.lineStarts?.get(g.id));
    const lineBreakAfter = new Set<number>();
    if (lineStarts.length > 1) {
      let n = 0;
      for (const l of lineStarts.slice(0, -1)) {
        n += l.split(" ").length;
        lineBreakAfter.add(n - 1);
      }
    }
    ws.forEach((w, wi) => {
      const evStart = wi === 0 ? g.start : w.start;
      const evEnd = ws[wi + 1] ? ws[wi + 1]!.start : win.end;
      if (evEnd <= evStart) return;
      let line = "";
      ws.forEach((x, xi) => {
        const t = assEsc(texts[xi]!);
        let tags = "";
        const isActive = xi === wi;
        const spoken = xi < wi;
        if (s.motion.display === "word-reveal" && xi > wi) tags += "\\alpha&HFF&";
        else if (s.motion.display === "word-reveal" && isActive) {
          const m = s.motion.word;
          if (m.type !== "none") {
            const d = Math.round(m.duration * 1000);
            tags += `\\fscx${Math.round(m.scale * 100)}\\fscy${Math.round(m.scale * 100)}\\alpha&HFF&\\t(0,${d},\\fscx100\\fscy100\\alpha&H00&)`;
          }
        }
        // same priority as the canvas renderer: hero/emphasis styling wins over the active highlight
        const hero = heroIdx[xi]! >= 0;
        if (hero) {
          const col = hs!.colors[heroIdx[xi]! % Math.max(1, hs!.colors.length)] ?? s.colors.emphasis;
          tags += `\\fn${firstFamily(hs!.family)}\\fs${Math.round(size * hs!.scale)}\\b${hs!.weight >= 600 ? 1 : 0}\\i${hs!.italic ? 1 : 0}\\c${assTag(col)}`;
          // libass has no glow: approximate it with a blurred outline in the hero colour
          if (hs!.glow.strength > 0) tags += `\\3c${assTag(col)}\\bord${Math.max(1, Math.round(size * 0.08))}\\blur${Math.round(size * hs!.glow.blur * 0.6)}`;
          if (xi > wi) tags += "\\alpha&HFF&"; // heroes appear when spoken
        } else if (heroes.has(x.id)) tags += `\\c${assTag(s.colors.emphasis)}`;
        else if (s.motion.active.color && (isActive || (s.motion.active.keep && spoken))) tags += `\\c${assTag(s.colors.active)}`;
        if (isActive && !hero && s.motion.active.scale !== 1) {
          const sc = Math.round(s.motion.active.scale * 100 * (heroes.has(x.id) ? s.motion.emphasis.scale : 1));
          tags += `\\fscx${sc}\\fscy${sc}`;
        }
        line += tags ? `{${tags}}${t}{\\r}` : t;
        const ownLine = !!hs?.ownLine && (hero || heroIdx[xi + 1]! >= 0);
        if (xi < ws.length - 1) line += lineBreakAfter.has(xi) || ownLine ? "\\N" : " ";
      });
      let pre = "";
      if (wi === 0 && s.motion.display !== "word-reveal" && ent.type !== "none") {
        const d = Math.round(ent.duration * 1000);
        pre += `\\fad(${d},${Math.round(s.motion.exit.duration * 1000)})`;
        if (ent.scale !== 1) pre += `\\fscx${Math.round(ent.scale * 100)}\\fscy${Math.round(ent.scale * 100)}\\t(0,${d},\\fscx100\\fscy100)`;
      }
      events.push(`Dialogue: 0,${assTime(evStart)},${assTime(evEnd)},Default,,0,0,0,,${pre ? `{${pre}}` : ""}${line}`);
    });
  });

  return [
    "[Script Info]",
    "; Generated by captioner",
    "ScriptType: v4.00+",
    `PlayResX: ${frame.width}`,
    `PlayResY: ${frame.height}`,
    "WrapStyle: 0",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    style,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...events,
    "",
  ].join("\n");
}
