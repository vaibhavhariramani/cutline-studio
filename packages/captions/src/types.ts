/** Core data model shared by the web editor, CLI, server and renderer. */

export type ScriptKind = "latin" | "devanagari" | "bengali" | "gurmukhi" | "gujarati" | "tamil" | "telugu" | "arabic" | "mixed" | "other";

export interface Word {
  id: string;
  /** seconds */
  start: number;
  end: number;
  text: string;
  /** Provider-reported probability, 0..1. Absent when the provider gives none (never fabricated). */
  confidence?: number;
  speakerId?: string;
  /** true forces a hero/emphasis word, false suppresses an automatic one, undefined = automatic */
  emphasis?: boolean;
  /** decorative emoji shown after the word (from auto-emoji or the user) */
  emoji?: string;
  /** Text as first transcribed, kept so edits never lose the original. */
  originalText?: string;
}

export interface Transcript {
  language: string; // BCP-47-ish, e.g. "hi", "en"
  /** Script the words are currently written in. */
  script: ScriptKind;
  words: Word[];
  provider?: string;
}

export interface GroupingOptions {
  mode: "auto" | "manual";
  maxWords: number;
  maxCharsPerLine: number;
  maxLines: number;
  /** A silence longer than this (s) forces a new caption. */
  maxGap: number;
  breakOnSentence: boolean;
  /** Manual mode: ids of words that start a caption. */
  manualBreaks: string[];
}

export interface CaptionGroup {
  id: string;
  wordIds: string[];
  start: number;
  end: number;
}

export type EasingName = "linear" | "easeOut" | "easeIn" | "easeInOut" | "backOut" | "bounceOut" | "spring";

export interface AnimSpec {
  type: "none" | "fade" | "pop" | "spring" | "bounce" | "slide-up" | "zoom";
  duration: number;
  delay: number;
  easing: EasingName;
  /** scale at the start of an entrance */
  scale: number;
  /** vertical offset at start, as a fraction of font size (positive = below) */
  offsetY: number;
  /** opacity at start */
  opacity: number;
}

/**
 * "Hero" keywords: a second typographic tier (own font, size, colour, glow) for the words that carry the
 * sentence, as in modern creator captions where one big glowing keyword sits under small body text.
 */
export interface HeroStyle {
  /** pick hero words automatically (keywords), or only use words the user emphasised */
  auto: "off" | "keywords";
  /** max automatic heroes per caption */
  perCaption: number;
  /** fraction of captions that get an automatic hero (spread evenly, deterministic) */
  rate: number;
  family: string;
  weight: number;
  caseMode: "as-is" | "upper" | "lower" | "sentence";
  italic?: boolean;
  /** size relative to the base font size */
  scale: number;
  /** cycled per hero occurrence through the video */
  colors: string[];
  /** glow in the hero's own colour; blur is a fraction of the hero font size */
  glow: { blur: number; strength: number };
  /** outline width as a fraction of the hero font size (uses colors.stroke) */
  stroke: number;
  /** put the hero word on its own line */
  ownLine: boolean;
  /** entrance played when the hero word is spoken */
  entrance: AnimSpec;
}

export interface CaptionStyle {
  id: string;
  name: string;
  description: string;
  font: {
    family: string;
    weight: number;
    /** fraction of frame height */
    size: number;
    lineHeight: number;
    letterSpacing: number;
    caseMode: "as-is" | "upper" | "lower" | "sentence";
    italic?: boolean;
    /** what `size` is a fraction of: frame height (default) or the shorter frame side */
    sizeRef?: "height" | "min";
  };
  colors: {
    text: string;
    active: string;
    emphasis: string;
    stroke: string;
    shadow: string;
    glow: string;
    background: string;
  };
  /** fraction of font size */
  stroke: { width: number };
  shadow: { blur: number; offsetX: number; offsetY: number; opacity: number };
  glow: { blur: number; strength: number };
  background: { mode: "none" | "phrase" | "word" | "active-word"; opacity: number; radius: number; padX: number; padY: number };
  layout: {
    maxWords: number;
    maxCharsPerLine: number;
    maxLines: number;
    /** vertical centre of the caption block, fraction of frame height */
    y: number;
    x: number;
    /** max caption width, fraction of frame width */
    width: number;
    /** line alignment inside the caption block (default centre) */
    align?: "center" | "left";
    safe: { top: number; bottom: number; left: number; right: number };
  };
  motion: {
    display: "phrase" | "word-reveal" | "typewriter";
    entrance: AnimSpec;
    exit: AnimSpec;
    word: AnimSpec;
    active: {
      scale: number;
      /** recolour the active word */
      color: boolean;
      /** keep spoken words in the active colour */
      keep: boolean;
      /** "wipe" fills the word left-to-right with its progress */
      progress: "snap" | "wipe";
      /** seconds to blend in the active state */
      blend: number;
    };
    emphasis: { scale: number };
    /** seconds the phrase stays after its last word */
    hold: number;
  };
  hero?: HeroStyle;
}

export type AspectRatio = "9:16" | "16:9" | "1:1" | "4:5" | "original";

export interface MediaInfo {
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasVideo: boolean;
  hasAudio: boolean;
  codec?: string;
}

export interface CaptionProject {
  version: 1;
  id: string;
  name: string;
  media?: MediaInfo;
  transcript: Transcript;
  grouping: GroupingOptions;
  style: CaptionStyle;
  aspect: AspectRatio;
  createdAt: string;
  updatedAt: string;
}

export interface Frame {
  width: number;
  height: number;
}

/** Minimal Canvas2D surface used by the renderer so it works in browsers and @napi-rs/canvas. */
export type Ctx2D = CanvasRenderingContext2D;
