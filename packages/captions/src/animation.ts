import type { AnimSpec, EasingName } from "./types";

/** All animation is a pure function of time. No timers, no hidden state, so seeking is exact. */

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

const bounceOut = (t: number) => {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (t < 1 / d1) return n1 * t * t;
  if (t < 2 / d1) return n1 * (t -= 1.5 / d1) * t + 0.75;
  if (t < 2.5 / d1) return n1 * (t -= 2.25 / d1) * t + 0.9375;
  return n1 * (t -= 2.625 / d1) * t + 0.984375;
};

/** Damped spring settling at 1 (overshoots ~8%). */
const spring = (t: number) => {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return 1 - Math.exp(-7 * t) * Math.cos(11 * t);
};

export const EASINGS: Record<EasingName, (t: number) => number> = {
  linear: (t) => t,
  easeOut: (t) => 1 - Math.pow(1 - t, 3),
  easeIn: (t) => t * t * t,
  easeInOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  backOut: (t) => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2),
  bounceOut,
  spring,
};

export function ease(name: EasingName, t: number): number {
  return EASINGS[name](clamp01(t));
}

export interface AnimValue {
  opacity: number;
  scale: number;
  /** vertical offset in font-size units */
  dy: number;
}

export const IDENTITY: AnimValue = { opacity: 1, scale: 1, dy: 0 };

/**
 * Evaluate an entrance at local time `t` seconds since it began.
 * Result interpolates from the spec's start values to rest (opacity 1, scale 1, dy 0).
 */
export function evalEntrance(spec: AnimSpec, t: number): AnimValue {
  if (spec.type === "none") return IDENTITY;
  const p = clamp01((t - spec.delay) / Math.max(1e-6, spec.duration));
  const e = ease(spec.easing, p);
  const fade = clamp01(p * 2.2); // opacity settles early so overshooting easings stay opaque
  const opacity = lerp(spec.opacity, 1, fade);
  switch (spec.type) {
    case "fade":
      return { opacity, scale: 1, dy: 0 };
    case "slide-up":
      return { opacity, scale: 1, dy: lerp(spec.offsetY, 0, e) };
    case "zoom":
    case "pop":
    case "spring":
    case "bounce":
      return { opacity, scale: lerp(spec.scale, 1, e), dy: lerp(spec.offsetY, 0, e) };
  }
}

/** Exit is the entrance played in reverse over the spec's duration, ending at `tEnd`. */
export function evalExit(spec: AnimSpec, tLeft: number): AnimValue {
  if (spec.type === "none") return IDENTITY;
  const p = clamp01(1 - tLeft / Math.max(1e-6, spec.duration));
  const e = ease("easeIn", p);
  return {
    opacity: lerp(1, spec.opacity, clamp01(e * 1.2)),
    scale: lerp(1, spec.scale, e),
    dy: lerp(0, spec.type === "slide-up" ? -Math.abs(spec.offsetY) * 0.5 : 0, e),
  };
}

export function mixHex(a: string, b: string, t: number): string {
  const pa = parseColor(a);
  const pb = parseColor(b);
  const m = pa.map((v, i) => Math.round(lerp(v, pb[i]!, clamp01(t))));
  return `rgb(${m[0]},${m[1]},${m[2]})`;
}

export function parseColor(c: string): [number, number, number] {
  const hex = c.trim().replace("#", "");
  if (/^[0-9a-f]{3}$/i.test(hex)) return [parseInt(hex[0]! + hex[0], 16), parseInt(hex[1]! + hex[1], 16), parseInt(hex[2]! + hex[2], 16)];
  if (/^[0-9a-f]{6,8}$/i.test(hex)) return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
  const m = c.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  return [255, 255, 255];
}

export function rgba(c: string, a: number): string {
  const [r, g, b] = parseColor(c);
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, a))})`;
}
