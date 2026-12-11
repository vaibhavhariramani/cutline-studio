import type { AnimSpec, CaptionStyle, HeroStyle } from "./types";

const NONE: AnimSpec = { type: "none", duration: 0.01, delay: 0, easing: "linear", scale: 1, offsetY: 0, opacity: 1 };
const anim = (p: Partial<AnimSpec>): AnimSpec => ({ ...NONE, duration: 0.18, easing: "easeOut", ...p });

/** Latin display faces fall back to Noto Sans Devanagari so Hindi/Hinglish never renders as tofu. */
export const stack = (family: string) => `"${family}", "Noto Sans Devanagari", "Nirmala UI", "Segoe UI", sans-serif`;

const base: CaptionStyle = {
  id: "base",
  name: "Base",
  description: "",
  font: { family: stack("Inter"), weight: 700, size: 0.04, lineHeight: 1.2, letterSpacing: 0, caseMode: "as-is" },
  colors: { text: "#ffffff", active: "#ffd400", emphasis: "#ff4d6d", stroke: "#000000", shadow: "#000000", glow: "#ffffff", background: "#000000" },
  stroke: { width: 0 },
  shadow: { blur: 0.12, offsetX: 0, offsetY: 0.06, opacity: 0.6 },
  glow: { blur: 0, strength: 0 },
  background: { mode: "none", opacity: 0.7, radius: 0.3, padX: 0.35, padY: 0.18 },
  layout: {
    maxWords: 6,
    maxCharsPerLine: 22,
    maxLines: 2,
    y: 0.72,
    x: 0.5,
    width: 0.86,
    safe: { top: 0.08, bottom: 0.2, left: 0.06, right: 0.06 },
  },
  motion: {
    display: "phrase",
    entrance: anim({ type: "fade", duration: 0.15, opacity: 0 }),
    exit: anim({ type: "fade", duration: 0.1, opacity: 0 }),
    word: NONE,
    active: { scale: 1, color: true, keep: false, progress: "snap", blend: 0.06 },
    emphasis: { scale: 1.12 },
    hold: 0.25,
  },
};

type S = CaptionStyle;
type PresetInput = Pick<S, "id" | "name" | "description"> & {
  font?: Partial<S["font"]>;
  colors?: Partial<S["colors"]>;
  stroke?: Partial<S["stroke"]>;
  shadow?: Partial<S["shadow"]>;
  glow?: Partial<S["glow"]>;
  background?: Partial<S["background"]>;
  layout?: Partial<Omit<S["layout"], "safe">> & { safe?: Partial<S["layout"]["safe"]> };
  motion?: Partial<Omit<S["motion"], "active">> & { active?: Partial<S["motion"]["active"]> };
  hero?: HeroStyle;
};

const make = (o: PresetInput): CaptionStyle => ({
  ...base,
  ...o,
  font: { ...base.font, ...o.font },
  colors: { ...base.colors, ...o.colors },
  stroke: { ...base.stroke, ...o.stroke },
  shadow: { ...base.shadow, ...o.shadow },
  glow: { ...base.glow, ...o.glow },
  background: { ...base.background, ...o.background },
  layout: { ...base.layout, ...o.layout, safe: { ...base.layout.safe, ...o.layout?.safe } },
  motion: { ...base.motion, ...o.motion, active: { ...base.motion.active, ...o.motion?.active } },
  ...(o.hero ? { hero: o.hero } : {}),
});

export const PRESETS: CaptionStyle[] = [
  make({
    id: "clean-creator",
    name: "Clean Creator",
    description: "Minimal white captions with restrained word highlight. Great for talking heads.",
    font: { family: stack("Inter"), weight: 700, size: 0.036, lineHeight: 1.22, letterSpacing: 0, caseMode: "as-is" },
    colors: { text: "#ffffff", active: "#ffe066", stroke: "#000000", emphasis: "#ffe066" },
    shadow: { blur: 0.14, offsetX: 0, offsetY: 0.07, opacity: 0.55 },
    layout: { maxWords: 6, maxCharsPerLine: 24, maxLines: 2, y: 0.74 },
    motion: { display: "phrase", entrance: anim({ type: "fade", duration: 0.14, opacity: 0, offsetY: 0.25 }), active: { scale: 1, color: true, keep: false, progress: "snap", blend: 0.08 } },
  }),
  make({
    id: "dynamic-pop",
    name: "Dynamic Pop",
    description: "One or two bold words at a time; the active word pops in an accent colour.",
    font: { family: stack("Montserrat"), weight: 800, size: 0.062, lineHeight: 1.1, letterSpacing: 0, caseMode: "upper" },
    colors: { text: "#ffffff", active: "#39ff88", emphasis: "#ff3d71", stroke: "#000000" },
    stroke: { width: 0.14 },
    shadow: { blur: 0.1, offsetX: 0, offsetY: 0.08, opacity: 0.7 },
    layout: { maxWords: 2, maxCharsPerLine: 14, maxLines: 2, y: 0.55 },
    motion: {
      display: "word-reveal",
      entrance: NONE,
      exit: anim({ type: "none" }),
      word: anim({ type: "spring", duration: 0.28, easing: "spring", scale: 0.55, opacity: 0, offsetY: 0.1 }),
      active: { scale: 1.14, color: true, keep: false, progress: "snap", blend: 0.05 },
      emphasis: { scale: 1.25 },
      hold: 0.12,
    },
  }),
  make({
    id: "bubble",
    name: "Bubble Captions",
    description: "Rounded pill behind each word with playful bounce.",
    font: { family: stack("Poppins"), weight: 700, size: 0.046, lineHeight: 1.45, letterSpacing: 0, caseMode: "as-is" },
    colors: { text: "#111111", active: "#ffffff", background: "#ffd23f", emphasis: "#ff5d8f" },
    background: { mode: "word", opacity: 1, radius: 0.5, padX: 0.4, padY: 0.12 },
    shadow: { blur: 0.2, offsetX: 0, offsetY: 0.1, opacity: 0.35 },
    layout: { maxWords: 4, maxCharsPerLine: 16, maxLines: 2, y: 0.62 },
    motion: {
      display: "word-reveal",
      entrance: NONE,
      exit: anim({ type: "fade", duration: 0.1, opacity: 0 }),
      word: anim({ type: "bounce", duration: 0.42, easing: "bounceOut", scale: 0.4, opacity: 0, offsetY: 0.6 }),
      active: { scale: 1.06, color: false, keep: false, progress: "snap", blend: 0.05 },
    },
  }),
  make({
    id: "glow",
    name: "Glow Captions",
    description: "Bold type with a controlled neon glow.",
    font: { family: stack("Montserrat"), weight: 800, size: 0.05, lineHeight: 1.2, letterSpacing: 0.01, caseMode: "upper" },
    colors: { text: "#ffffff", active: "#00e5ff", glow: "#00b8ff", emphasis: "#ff2bd6", stroke: "#052a4a" },
    stroke: { width: 0.06 },
    glow: { blur: 0.55, strength: 2 },
    shadow: { blur: 0.0, offsetX: 0, offsetY: 0.05, opacity: 0.0 },
    layout: { maxWords: 4, maxCharsPerLine: 16, maxLines: 2, y: 0.6 },
    motion: {
      display: "phrase",
      entrance: anim({ type: "pop", duration: 0.22, scale: 0.85, opacity: 0 }),
      active: { scale: 1.06, color: true, keep: false, progress: "snap", blend: 0.07 },
    },
  }),
  make({
    id: "clean-shadow",
    name: "Clean Shadow",
    description: "Light text with a strong dark shadow for busy footage.",
    font: { family: stack("Poppins"), weight: 600, size: 0.04, lineHeight: 1.25, letterSpacing: 0, caseMode: "as-is" },
    colors: { text: "#fdfdfd", active: "#ffffff", shadow: "#000000" },
    shadow: { blur: 0.22, offsetX: 0.03, offsetY: 0.1, opacity: 0.85 },
    layout: { maxWords: 7, maxCharsPerLine: 26, maxLines: 2, y: 0.75 },
    motion: { display: "phrase", entrance: anim({ type: "fade", duration: 0.12, opacity: 0 }), active: { scale: 1, color: false, keep: false, progress: "snap", blend: 0.05 } },
  }),
  make({
    id: "center-punch",
    name: "Center Punch",
    description: "Huge centred words slam in one at a time.",
    font: { family: stack("Anton"), weight: 400, size: 0.1, lineHeight: 1.05, letterSpacing: 0.01, caseMode: "upper" },
    colors: { text: "#ffffff", active: "#ff3b30", stroke: "#000000", emphasis: "#ffe600" },
    stroke: { width: 0.1 },
    shadow: { blur: 0.08, offsetX: 0, offsetY: 0.06, opacity: 0.7 },
    layout: { maxWords: 2, maxCharsPerLine: 10, maxLines: 2, y: 0.5, width: 0.9 },
    motion: {
      display: "phrase",
      entrance: anim({ type: "pop", duration: 0.2, easing: "backOut", scale: 1.7, opacity: 0 }),
      exit: anim({ type: "none" }),
      active: { scale: 1, color: true, keep: false, progress: "snap", blend: 0.04 },
      hold: 0.08,
    },
  }),
  make({
    id: "karaoke",
    name: "Karaoke Highlight",
    description: "Whole phrase visible; the current word fills with colour as it is spoken.",
    font: { family: stack("Montserrat"), weight: 800, size: 0.044, lineHeight: 1.25, letterSpacing: 0, caseMode: "as-is" },
    colors: { text: "#ffffff", active: "#ffcc00", stroke: "#000000" },
    stroke: { width: 0.1 },
    shadow: { blur: 0.12, offsetX: 0, offsetY: 0.06, opacity: 0.6 },
    layout: { maxWords: 7, maxCharsPerLine: 22, maxLines: 2, y: 0.68 },
    motion: { display: "phrase", entrance: anim({ type: "slide-up", duration: 0.2, offsetY: 0.5, opacity: 0 }), active: { scale: 1, color: true, keep: true, progress: "wipe", blend: 0.02 } },
  }),
  make({
    id: "subtitle-pro",
    name: "Subtitle Pro",
    description: "Broadcast-style two-line captions in the bottom safe area.",
    font: { family: stack("Inter"), weight: 600, size: 0.032, lineHeight: 1.3, letterSpacing: 0, caseMode: "as-is" },
    colors: { text: "#ffffff", active: "#ffffff", background: "#000000" },
    background: { mode: "phrase", opacity: 0.62, radius: 0.18, padX: 0.5, padY: 0.28 },
    shadow: { blur: 0, offsetX: 0, offsetY: 0, opacity: 0 },
    layout: { maxWords: 12, maxCharsPerLine: 34, maxLines: 2, y: 0.84, safe: { bottom: 0.1 } },
    motion: { display: "phrase", entrance: anim({ type: "fade", duration: 0.12, opacity: 0 }), exit: anim({ type: "fade", duration: 0.12, opacity: 0 }), active: { scale: 1, color: false, keep: false, progress: "snap", blend: 0.05 }, hold: 0.15 },
  }),
  make({
    id: "minimal-editorial",
    name: "Minimal Editorial",
    description: "Serif sentence-case captions with a quiet fade, for cinematic explainers.",
    font: { family: stack("Playfair Display"), weight: 500, size: 0.04, lineHeight: 1.3, letterSpacing: 0.005, caseMode: "sentence", italic: false },
    colors: { text: "#f5f1e8", active: "#e8c07d", stroke: "#000000" },
    shadow: { blur: 0.2, offsetX: 0, offsetY: 0.08, opacity: 0.5 },
    layout: { maxWords: 8, maxCharsPerLine: 28, maxLines: 2, y: 0.78 },
    motion: { display: "phrase", entrance: anim({ type: "fade", duration: 0.4, easing: "easeInOut", opacity: 0, offsetY: 0.2 }), exit: anim({ type: "fade", duration: 0.3, opacity: 0 }), active: { scale: 1, color: true, keep: false, progress: "snap", blend: 0.15 }, hold: 0.3 },
  }),
  make({
    id: "desi-creator",
    name: "Desi Creator",
    description: "Tuned for Hindi and Hinglish: heavy, legible, yellow emphasis, Devanagari-safe wrapping.",
    font: { family: stack("Poppins"), weight: 800, size: 0.056, lineHeight: 1.3, letterSpacing: 0, caseMode: "as-is" },
    colors: { text: "#ffffff", active: "#ffdd00", emphasis: "#ff7a00", stroke: "#000000" },
    stroke: { width: 0.13 },
    shadow: { blur: 0.1, offsetX: 0, offsetY: 0.07, opacity: 0.7 },
    layout: { maxWords: 3, maxCharsPerLine: 14, maxLines: 2, y: 0.6, width: 0.88 },
    motion: {
      display: "word-reveal",
      entrance: NONE,
      word: anim({ type: "pop", duration: 0.2, easing: "backOut", scale: 0.6, opacity: 0, offsetY: 0.1 }),
      active: { scale: 1.1, color: true, keep: false, progress: "snap", blend: 0.05 },
      emphasis: { scale: 1.2 },
      hold: 0.1,
    },
  }),
];

// ---- Two-tier "hero keyword" styles, modelled on modern Indian creator captions ----
PRESETS.push(
  make({
    id: "story-glow",
    name: "Story Glow",
    description: "Small clean words build up mid-frame; one keyword drops below, huge and glowing in a bright accent.",
    font: { family: stack("Inter"), weight: 600, size: 0.021, lineHeight: 1.25, letterSpacing: 0, caseMode: "as-is" },
    colors: { text: "#ffffff", shadow: "#000000" },
    shadow: { blur: 0.35, offsetX: 0, offsetY: 0.06, opacity: 0.6 },
    layout: { maxWords: 4, maxCharsPerLine: 24, maxLines: 1, y: 0.58, width: 0.9 },
    motion: {
      display: "word-reveal",
      entrance: NONE,
      exit: anim({ type: "fade", duration: 0.08, opacity: 0 }),
      word: anim({ type: "fade", duration: 0.06, opacity: 0 }),
      active: { scale: 1, color: false, keep: false, progress: "snap", blend: 0.05 },
      hold: 0.15,
    },
    hero: {
      auto: "keywords", perCaption: 1, rate: 0.5,
      family: stack("Inter"), weight: 800, caseMode: "upper", scale: 2.4,
      colors: ["#a6e35a", "#ff8a2a", "#5fd8ff", "#ffd43b", "#ff5fa2"],
      glow: { blur: 0.32, strength: 2 }, stroke: 0, ownLine: true,
      entrance: anim({ type: "pop", duration: 0.24, easing: "backOut", scale: 0.6, opacity: 0, offsetY: 0.15 }),
    },
  }),
  make({
    id: "serif-glow",
    name: "Serif Glow",
    description: "Delicate italic serif narration with a huge condensed keyword in deep red glow.",
    font: { family: stack("Instrument Serif"), weight: 400, size: 0.026, lineHeight: 1.15, letterSpacing: 0, caseMode: "as-is", italic: true },
    colors: { text: "#ffffff", shadow: "#000000" },
    shadow: { blur: 0.3, offsetX: 0, offsetY: 0.05, opacity: 0.55 },
    layout: { maxWords: 4, maxCharsPerLine: 22, maxLines: 1, y: 0.4, width: 0.9 },
    motion: {
      display: "word-reveal",
      entrance: NONE,
      exit: anim({ type: "fade", duration: 0.12, opacity: 0 }),
      word: anim({ type: "fade", duration: 0.12, opacity: 0, offsetY: 0.15 }),
      active: { scale: 1, color: false, keep: false, progress: "snap", blend: 0.05 },
      hold: 0.2,
    },
    hero: {
      auto: "keywords", perCaption: 1, rate: 0.55,
      family: stack("Anton"), weight: 400, caseMode: "upper", scale: 2.6,
      colors: ["#c9261c"],
      glow: { blur: 0.28, strength: 2 }, stroke: 0, ownLine: true,
      entrance: anim({ type: "zoom", duration: 0.3, easing: "easeOut", scale: 1.12, opacity: 0 }),
    },
  }),
  make({
    id: "lyrical-stack",
    name: "Lyrical Stack",
    description: "Lowercase words stack into a tight block, key words big and yellow, small words tucked beside them.",
    font: { family: stack("Poppins"), weight: 700, size: 0.048, lineHeight: 0.86, letterSpacing: -0.01, caseMode: "lower", sizeRef: "min" },
    colors: { text: "#ffffff", shadow: "#000000" },
    shadow: { blur: 0.4, offsetX: 0, offsetY: 0.06, opacity: 0.55 },
    layout: { maxWords: 9, maxCharsPerLine: 9, maxLines: 7, x: 0.2, y: 0.32, width: 0.3, align: "left", safe: { top: 0.06, bottom: 0.1, left: 0.04, right: 0.04 } },
    motion: {
      display: "word-reveal",
      entrance: NONE,
      exit: anim({ type: "fade", duration: 0.12, opacity: 0 }),
      word: anim({ type: "pop", duration: 0.16, easing: "backOut", scale: 0.8, opacity: 0, offsetY: 0.2 }),
      active: { scale: 1, color: false, keep: false, progress: "snap", blend: 0.05 },
      hold: 0.3,
    },
    hero: {
      auto: "keywords", perCaption: 2, rate: 1,
      family: stack("Poppins"), weight: 800, caseMode: "lower", scale: 1.85,
      colors: ["#f4ee2c"],
      glow: { blur: 0, strength: 0 }, stroke: 0, ownLine: false,
      entrance: anim({ type: "spring", duration: 0.3, easing: "spring", scale: 0.6, opacity: 0, offsetY: 0.1 }),
    },
  }),
);

export const DEFAULT_PRESET_ID = "dynamic-pop";

export function getPreset(id: string): CaptionStyle {
  const p = PRESETS.find((x) => x.id === id);
  if (!p) throw new Error(`Unknown preset "${id}". Available: ${PRESETS.map((x) => x.id).join(", ")}`);
  return structuredClone(p);
}

export function applyCase(text: string, mode: CaptionStyle["font"]["caseMode"], isSentenceStart = false): string {
  switch (mode) {
    case "upper":
      return text.toLocaleUpperCase();
    case "lower":
      return text.toLocaleLowerCase();
    case "sentence":
      return isSentenceStart ? text.charAt(0).toLocaleUpperCase() + text.slice(1) : text;
    default:
      return text;
  }
}
