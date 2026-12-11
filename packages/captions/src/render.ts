import type { CaptionGroup, CaptionStyle, Ctx2D, Frame, Word } from "./types";
import { evalEntrance, evalExit, lerp, mixHex, rgba } from "./animation";
import { displayWindow, findGroupAt } from "./grouping";
import { layoutGroup, type LaidWord, type Layout } from "./layout";
import { heroIds } from "./keywords";

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

export interface WordState {
  laid: LaidWord;
  visible: boolean;
  opacity: number;
  scale: number;
  dy: number;
  /** 0..1 blend into the active colour / pop scale */
  activeAmt: number;
  /** wipe fill progress 0..1 (karaoke) */
  wipe: number;
  /** characters shown, or -1 for all (typewriter) */
  chars: number;
  color: string;
}

export interface GroupState {
  groupIndex: number;
  opacity: number;
  scale: number;
  dy: number;
  words: WordState[];
}

/** Pure animation state for group `index` at time `t`. Depends only on its arguments. */
export function computeGroupState(layout: Layout, groups: CaptionGroup[], index: number, style: CaptionStyle, t: number): GroupState {
  const m = style.motion;
  const win = displayWindow(groups, index, m.hold);
  const ge = evalEntrance(m.entrance, t - win.start);
  const gx = evalExit(m.exit, win.end - t);
  const states: WordState[] = layout.words.map((lw) => {
    const w = lw.word;
    const dur = Math.max(0.05, w.end - w.start);
    let visible = true;
    let opacity = 1;
    let scale = 1;
    let dy = 0;
    let chars = -1;
    const hs = style.hero;
    if (hs && lw.hero) {
      // hero keywords always arrive when spoken, with their own entrance, whatever the body display mode
      visible = t >= w.start;
      const a = evalEntrance(hs.entrance, t - w.start);
      return {
        laid: lw, visible, opacity: a.opacity, scale: a.scale, dy: a.dy, activeAmt: 0, wipe: 0, chars: -1,
        color: hs.colors[Math.max(0, lw.heroIndex) % Math.max(1, hs.colors.length)] ?? style.colors.emphasis,
      };
    }
    if (m.display === "word-reveal") {
      visible = t >= w.start;
      if (visible) {
        const a = evalEntrance(m.word, t - w.start);
        opacity = a.opacity;
        scale = a.scale;
        dy = a.dy;
      }
    } else if (m.display === "typewriter") {
      const p = clamp01((t - w.start) / dur);
      visible = t >= w.start;
      chars = Math.ceil([...lw.text].length * p);
    }
    // active-word blend
    const blend = Math.max(0.001, m.active.blend);
    const inA = clamp01((t - w.start) / blend);
    const outA = t > w.end ? clamp01((t - w.end) / blend) : 0;
    const spoken = t >= w.end;
    let activeAmt = inA * (1 - outA);
    const colorAmt = m.active.keep && spoken ? 1 : activeAmt;
    if (t < w.start) activeAmt = 0;
    const wipe = m.active.progress === "wipe" ? (t >= w.end ? (m.active.keep ? 1 : 0) : clamp01((t - w.start) / dur)) : 0;

    const emph = lw.hero;
    const popScale = lerp(1, m.active.scale * (emph ? m.emphasis.scale : 1), activeAmt);
    scale *= popScale;

    let color = style.colors.text;
    if (emph) color = style.colors.emphasis;
    if (m.active.color && m.active.progress === "snap" && !emph) color = mixHex(style.colors.text, style.colors.active, colorAmt);
    return { laid: lw, visible, opacity, scale, dy, activeAmt, wipe, chars, color };
  });
  return {
    groupIndex: index,
    opacity: ge.opacity * gx.opacity,
    scale: ge.scale * gx.scale,
    dy: ge.dy + gx.dy,
    words: states,
  };
}

/** Compact key identifying the visual state: equal keys render pixel-identical frames. */
export function stateKey(s: GroupState | null): string {
  if (!s) return "-";
  const q = (n: number) => Math.round(n * 200);
  let k = `${s.groupIndex}:${q(s.opacity)}:${q(s.scale)}:${q(s.dy)}`;
  for (const w of s.words) k += `|${w.visible ? 1 : 0}${q(w.opacity)}.${q(w.scale)}.${q(w.dy)}.${q(w.activeAmt)}.${q(w.wipe)}.${w.chars}.${w.color}`;
  return k;
}

function roundRect(ctx: Ctx2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function drawText(ctx: Ctx2D, text: string, x: number, y: number, size: number, style: CaptionStyle, fill: string, alpha: number, withShadow = true, hero = false) {
  const sh = style.shadow;
  const hs = hero ? style.hero : undefined;
  const strokeW = (hs ? hs.stroke : style.stroke.width) * size;
  const glow = hs ? { blur: hs.glow.blur, strength: hs.glow.strength, color: fill } : { blur: style.glow.blur, strength: style.glow.strength, color: style.colors.glow };
  ctx.lineJoin = "round";
  ctx.miterLimit = 2;
  const applyShadow = () => {
    if (withShadow && sh.opacity > 0) {
      ctx.shadowColor = rgba(style.colors.shadow, sh.opacity * alpha);
      ctx.shadowBlur = sh.blur * size;
      ctx.shadowOffsetX = sh.offsetX * size;
      ctx.shadowOffsetY = sh.offsetY * size;
    }
  };
  const clearShadow = () => {
    ctx.shadowColor = "rgba(0,0,0,0)";
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
  };
  if (glow.strength > 0 && glow.blur > 0) {
    const passes = Math.max(1, Math.round(glow.strength));
    for (let i = 0; i < passes; i++) {
      ctx.shadowColor = rgba(glow.color, 0.9 * alpha);
      ctx.shadowBlur = glow.blur * size * (1 + i * 0.6);
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
      ctx.fillStyle = fill;
      ctx.fillText(text, x, y);
    }
    clearShadow();
  }
  if (strokeW > 0) {
    applyShadow();
    ctx.lineWidth = strokeW * 2;
    ctx.strokeStyle = rgba(style.colors.stroke, alpha);
    ctx.strokeText(text, x, y);
    clearShadow();
    ctx.fillStyle = fill;
    ctx.fillText(text, x, y);
  } else {
    applyShadow();
    ctx.fillStyle = fill;
    ctx.fillText(text, x, y);
    clearShadow();
  }
}

/** Draw a computed group state. Assumes the canvas has been cleared. */
export function drawGroup(ctx: Ctx2D, layout: Layout, state: GroupState, style: CaptionStyle): void {
  const size = layout.fontSize;
  const bg = style.background;
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.globalAlpha = clamp01(state.opacity);
  ctx.translate(layout.cx, layout.cy + state.dy * size);
  ctx.scale(state.scale, state.scale);
  ctx.translate(-layout.cx, -layout.cy);

  if (bg.mode === "phrase") {
    ctx.fillStyle = rgba(style.colors.background, bg.opacity);
    for (const ln of layout.lines) {
      const padX = bg.padX * size;
      const padY = bg.padY * size;
      const h = ln.h + padY * 2 - (style.font.lineHeight - 1) * size * 0.4;
      roundRect(ctx, ln.x0 - padX, ln.y - h / 2, ln.x1 - ln.x0 + padX * 2, h, bg.radius * h);
      ctx.fill();
    }
  }

  for (const ws of state.words) {
    if (!ws.visible || ws.opacity <= 0.001) continue;
    const lw = ws.laid;
    const cx = lw.x + lw.w / 2;
    const cy = lw.y;
    const wsize = lw.size;
    ctx.save();
    ctx.font = lw.font;
    if ("letterSpacing" in ctx) (ctx as unknown as { letterSpacing: string }).letterSpacing = `${style.font.letterSpacing * wsize}px`;
    ctx.globalAlpha = clamp01(state.opacity * ws.opacity);
    ctx.translate(cx, cy + ws.dy * wsize);
    ctx.scale(ws.scale, ws.scale);
    const showBg = bg.mode === "word" || (bg.mode === "active-word" && ws.activeAmt > 0.01);
    if (showBg) {
      const a = bg.mode === "active-word" ? ws.activeAmt : 1;
      const h = wsize * 1.0 + bg.padY * wsize * 2;
      ctx.save();
      if (style.shadow.opacity > 0) {
        ctx.shadowColor = rgba(style.colors.shadow, style.shadow.opacity * state.opacity);
        ctx.shadowBlur = style.shadow.blur * wsize;
        ctx.shadowOffsetY = style.shadow.offsetY * wsize;
      }
      ctx.fillStyle = rgba(style.colors.background, bg.opacity * a);
      roundRect(ctx, -lw.w / 2, -h / 2, lw.w, h, bg.radius * h);
      ctx.fill();
      ctx.restore();
    }
    const text = ws.chars >= 0 ? [...lw.text].slice(0, ws.chars).join("") : lw.text;
    const alpha = clamp01(state.opacity * ws.opacity);
    const shadowOn = bg.mode !== "word" && bg.mode !== "phrase";
    if (ws.chars >= 0 && ws.chars < [...lw.text].length) {
      // typewriter: keep the word centred on its final footprint by left-aligning at the full-word origin
      ctx.textAlign = "left";
      const full = ctx.measureText(lw.text).width;
      drawText(ctx, text, -full / 2, 0, wsize, style, ws.color, alpha, shadowOn, lw.hero);
      ctx.textAlign = "center";
    } else {
      drawText(ctx, text, 0, 0, wsize, style, ws.color, alpha, shadowOn, lw.hero);
    }
    if (ws.wipe > 0 && ws.wipe < 1.0001 && style.motion.active.color) {
      const tw = ctx.measureText(text).width;
      ctx.save();
      ctx.beginPath();
      ctx.rect(-tw / 2 - wsize, -wsize, tw * ws.wipe + wsize, wsize * 2);
      ctx.clip();
      drawText(ctx, text, 0, 0, wsize, style, style.colors.active, alpha, false);
      ctx.restore();
    }
    ctx.restore();
  }
  ctx.restore();
}

export interface RendererInit {
  words: Word[];
  groups: CaptionGroup[];
  style: CaptionStyle;
}

/**
 * Stateless-per-frame caption renderer. `draw(ctx, t, frame)` is a pure function of its inputs (plus a layout
 * cache), so seeking, pausing and replay are deterministic and preview/export share one code path.
 */
export class CaptionRenderer {
  private words = new Map<string, Word>();
  private groups: CaptionGroup[] = [];
  private style!: CaptionStyle;
  private cache = new Map<string, Layout>();
  private styleKey = "";
  private heroes = new Set<string>();
  /** number of hero words before each group, so hero colours cycle through the video */
  private heroBase: number[] = [];

  constructor(init: RendererInit) {
    this.set(init);
  }

  set(init: RendererInit): void {
    this.words = new Map(init.words.map((w) => [w.id, w]));
    this.groups = init.groups;
    const key = JSON.stringify(init.style);
    if (key !== this.styleKey) {
      this.cache.clear();
      this.styleKey = key;
    }
    this.style = init.style;
    this.heroes = heroIds(init.words, init.groups, init.style);
    let n = 0;
    this.heroBase = init.groups.map((g) => {
      const b = n;
      for (const id of g.wordIds) if (this.heroes.has(id)) n++;
      return b;
    });
  }

  private layoutFor(ctx: Ctx2D, gi: number, frame: Frame): Layout {
    const g = this.groups[gi]!;
    const ws = g.wordIds.map((id) => this.words.get(id)).filter((w): w is Word => !!w);
    const key = `${g.id}|${frame.width}x${frame.height}|${this.heroBase[gi]}|${ws.map((w) => `${w.text}${w.emoji ?? ""}${this.heroes.has(w.id) ? "*" : ""}`).join("|")}`;
    let l = this.cache.get(key);
    if (!l) {
      l = layoutGroup(ctx, ws, this.style, frame, { heroes: this.heroes, heroIndexBase: this.heroBase[gi] });
      if (this.cache.size > 400) this.cache.clear();
      this.cache.set(key, l);
    }
    return l;
  }

  /** Group state at time t, or null when no caption is visible. */
  stateAt(ctx: Ctx2D, t: number, frame: Frame): { layout: Layout; state: GroupState } | null {
    const gi = findGroupAt(this.groups, t, this.style.motion.hold);
    if (gi < 0) return null;
    const layout = this.layoutFor(ctx, gi, frame);
    return { layout, state: computeGroupState(layout, this.groups, gi, this.style, t) };
  }

  /** Clears the canvas and draws captions for time t. Returns a visual-state key (equal key => identical pixels). */
  draw(ctx: Ctx2D, t: number, frame: Frame): string {
    ctx.clearRect(0, 0, frame.width, frame.height);
    const s = this.stateAt(ctx, t, frame);
    if (!s) return "-";
    drawGroup(ctx, s.layout, s.state, this.style);
    return stateKey(s.state);
  }
}
