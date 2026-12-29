// The timeline model, shared by the editor (renderer) and the exporter (main process).
// Everything is plain JSON so a project saves as one file. Times are seconds.
//
//   project.tracks  bottom to top for visual tracks; kind 'video' | 'text' | 'caption' | 'effect' | 'audio'
//                   (an effect track holds effect clips, which change the picture of the tracks below)
//   project.clips   { id, trackId, kind, mediaId?, start, in, out, speed, volume, opacity,
//                     transform: { x, y, scale, rotation }, keyframes: { prop: [{ t, v, ease }] },
//                     fadeIn, fadeOut, text?, caption?, label, effects?: [...], transition?: { type, duration } }
//   Effects and transitions are described in effects.js; captions in captions.ts.
//   x / y are offsets of the clip's centre from the canvas centre, in project pixels.
//   scale multiplies the clip's "fit inside the canvas" size. Keyframe t is seconds from clip start.

import type { CaptionData } from './captions';
import type { Motion } from './motion';

/** Version written by this build. Older files are upgraded by `migrate` when opened. */
export const VERSION = 2;
export const PROPS = ['x', 'y', 'scale', 'rotation', 'opacity'] as const;
export type Prop = (typeof PROPS)[number];
export const DEFAULTS: Record<Prop, number> = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 };

export type Ease = 'linear' | 'ease' | 'hold';
export interface Keyframe { t: number; v: number; ease?: Ease }
export type TrackKind = 'video' | 'text' | 'caption' | 'effect' | 'audio';
export type ClipKind = 'video' | 'text' | 'caption' | 'effect' | 'audio';

export interface Track { id: string; kind: TrackKind; name: string; muted?: boolean; hidden?: boolean; locked?: boolean }
export interface Transform { x: number; y: number; scale: number; rotation: number }
export interface Transition { type: string; duration: number }
export interface Effect { id: string; type: string; on?: boolean; strength?: number; params?: Record<string, unknown> }

export interface TextStyle {
  content: string; preset: string; font: string; size: number; color: string; accent: string; weight: number;
  stroke: string | null; strokeWidth: number; bg: string | null; shadow: boolean; maxWidth: number; align: string;
}

export interface Clip {
  id: string; trackId: string; kind: ClipKind; mediaId?: string;
  start: number; in: number; out: number; speed: number; volume: number; opacity: number;
  transform: Transform; keyframes: Partial<Record<Prop, Keyframe[]>>;
  fadeIn: number; fadeOut: number; label?: string;
  text?: TextStyle; caption?: CaptionData; effects?: Effect[]; transition?: Transition;
  /** mirrored left-right (h) or top-bottom (v), before effects */
  flip?: { h?: boolean; v?: boolean };
}

/** A point of interest on the ruler. Beat markers belong to the sound they were found in (clipId). */
export interface Marker { id: string; t: number; label?: string; kind?: 'beat'; clipId?: string }

export interface Media {
  id: string; path: string; name: string; kind: 'video' | 'audio' | 'image';
  duration: number; width?: number; height?: number; fps?: number; hasAudio?: boolean; alpha?: boolean;
  /** path relative to the project file's folder, so projects survive moving to another drive or machine */
  relPath?: string; proxy?: string; missing?: boolean;
  /** set on a motion graphic: the page the file at `path` was drawn from */
  motion?: Motion;
}

export interface Settings { width: number; height: number; fps: number; background: string; textRef?: 'short' | 'height' }

export interface Project {
  version: number; name: string; createdAt: string; updatedAt?: string;
  settings: Settings; media: Media[]; tracks: Track[]; clips: Clip[];
  luts?: Array<{ id: string; name: string; path: string }>;
  markers?: Marker[];
  chat: unknown[]; agentMessages: unknown[];
  view: { pxPerSec: number; playhead: number };
}

let counter = 0;
export const uid = (p = 'id') => `${p}_${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const clipDuration = (c: Pick<Clip, 'in' | 'out' | 'speed'>) => Math.max(0, (c.out - c.in) / (c.speed || 1));
export const clipEnd = (c: Clip) => c.start + clipDuration(c);
export const sourceTimeAt = (c: Clip, t: number) => c.in + (t - c.start) * (c.speed || 1);
export const snap = (t: number, fps: number) => Math.round(t * fps) / fps;
export const r3 = (x: number) => Math.round(x * 1000) / 1000;

export function newProject({ name = 'Untitled', width = 1920, height = 1080, fps = 30 } = {}): Project {
  return {
    version: VERSION, name, createdAt: new Date().toISOString(),
    settings: { width, height, fps, background: '#000000', textRef: 'short' },
    media: [],
    tracks: [
      { id: 'v_main', kind: 'video', name: 'Video 1' },
      { id: 't_1', kind: 'text', name: 'Text 1' },
      { id: 'a_1', kind: 'audio', name: 'Audio 1' },
    ],
    clips: [],
    chat: [], agentMessages: [],
    view: { pxPerSec: 60, playhead: 0 },
  };
}

export function projectDuration(p: Project) {
  let d = 0;
  for (const c of p.clips) d = Math.max(d, clipEnd(c));
  return d;
}

// ── keyframes ──
const EASE: Record<Ease, (u: number) => number> = { linear: (u) => u, ease: (u) => u * u * (3 - 2 * u), hold: () => 0 };
export function valueAt(clip: Clip, prop: Prop, tl: number): number {
  const base = prop === 'opacity' ? clip.opacity ?? 1 : clip.transform?.[prop] ?? DEFAULTS[prop];
  const ks = clip.keyframes?.[prop];
  if (!ks || !ks.length) return base;
  if (tl <= ks[0]!.t) return ks[0]!.v;
  const last = ks[ks.length - 1]!;
  if (tl >= last.t) return last.v;
  for (let i = 0; i < ks.length - 1; i++) {
    const a = ks[i]!, b = ks[i + 1]!;
    if (tl >= a.t && tl < b.t) {
      const u = (tl - a.t) / (b.t - a.t);
      return a.v + (b.v - a.v) * (EASE[a.ease || 'linear'] || EASE.linear)(u);
    }
  }
  return last.v;
}
export function transformAt(clip: Clip, tl: number): Record<Prop, number> {
  const o = {} as Record<Prop, number>;
  for (const p of PROPS) o[p] = valueAt(clip, p, tl);
  // fades multiply opacity
  const d = clipDuration(clip);
  if (clip.fadeIn > 0 && tl < clip.fadeIn) o.opacity *= Math.max(0, tl / clip.fadeIn);
  if (clip.fadeOut > 0 && tl > d - clip.fadeOut) o.opacity *= Math.max(0, (d - tl) / clip.fadeOut);
  return o;
}
/** How loud a clip is at a moment: its volume times its fades. */
export function gainAt(clip: Clip, tl: number): number {
  const d = clipDuration(clip);
  let g = clip.volume ?? 1;
  if (clip.fadeIn > 0 && tl < clip.fadeIn) g *= Math.max(0, tl / clip.fadeIn);
  if (clip.fadeOut > 0 && tl > d - clip.fadeOut) g *= Math.max(0, (d - tl) / clip.fadeOut);
  return g;
}
export function setKeyframe(clip: Clip, prop: Prop, t: number, v: number, ease: Ease = 'linear'): Clip {
  const ks = [...(clip.keyframes?.[prop] || [])].filter((k) => Math.abs(k.t - t) > 1e-4);
  ks.push({ t: r3(t), v, ease });
  ks.sort((a, b) => a.t - b.t);
  return { ...clip, keyframes: { ...(clip.keyframes || {}), [prop]: ks } };
}
export function removeKeyframe(clip: Clip, prop: Prop, t: number): Clip {
  const ks = (clip.keyframes?.[prop] || []).filter((k) => Math.abs(k.t - t) > 1e-3);
  const keyframes = { ...(clip.keyframes || {}) };
  if (ks.length) keyframes[prop] = ks; else delete keyframes[prop];
  return { ...clip, keyframes };
}

// ── text ──
export const TEXT_PRESETS: Record<string, { size: number; color: string; accent: string; weight: number; stroke: string | null; strokeWidth: number; bg: string | null; shadow?: boolean; y: number; x?: number; maxWidth: number; align?: string }> = {
  caption: { size: 78, color: '#F5F1E8', accent: '#FCA311', weight: 800, stroke: '#14213D', strokeWidth: 10, bg: null, y: 0.4, maxWidth: 0.8 },
  title: { size: 120, color: '#FFFFFF', accent: '#FCA311', weight: 900, stroke: null, strokeWidth: 0, bg: null, shadow: true, y: 0, maxWidth: 0.85 },
  lower: { size: 56, color: '#F5F1E8', accent: '#FCA311', weight: 800, stroke: null, strokeWidth: 0, bg: '#14213D', y: 0.28, x: -0.28, maxWidth: 0.5, align: 'left' },
  plain: { size: 64, color: '#FFFFFF', accent: '#FCA311', weight: 700, stroke: '#000000', strokeWidth: 6, bg: null, y: 0, maxWidth: 0.85 },
};
export function textDefaults(preset = 'plain'): TextStyle {
  const p = TEXT_PRESETS[preset] || TEXT_PRESETS.plain!;
  return { content: 'Text', preset, font: 'Segoe UI', size: p.size, color: p.color, accent: p.accent, weight: p.weight, stroke: p.stroke, strokeWidth: p.strokeWidth, bg: p.bg, shadow: !!p.shadow, maxWidth: p.maxWidth, align: p.align || 'center' };
}
// sizes in a text style are for a canvas whose short side is 1080 pixels (projects made before
// textRef existed measured from the height), and this scales them to the project
export const textScale = (project: Project) => (project.settings.textRef === 'short' ? Math.min(project.settings.width, project.settings.height) : project.settings.height) / 1080;

// ── tracks and lanes ──
export const trackOf = (p: Project, id: string) => p.tracks.find((t) => t.id === id);
export const clipsOn = (p: Project, trackId: string) => p.clips.filter((c) => c.trackId === trackId).sort((a, b) => a.start - b.start);
export function overlaps(p: Project, trackId: string, start: number, end: number, ignoreId?: string) {
  return p.clips.some((c) => c.trackId === trackId && c.id !== ignoreId && c.start < end - 1e-6 && clipEnd(c) > start + 1e-6);
}
// put [start,end) on the first track of this kind that is free there, adding a track if none is
export function freeTrack(p: Project, kind: TrackKind, start: number, end: number, preferId?: string): { project: Project; trackId: string } {
  if (preferId && trackOf(p, preferId)?.kind === kind && !overlaps(p, preferId, start, end)) return { project: p, trackId: preferId };
  for (const t of [...p.tracks].reverse()) if (t.kind === kind && !overlaps(p, t.id, start, end)) return { project: p, trackId: t.id };
  const n = p.tracks.filter((t) => t.kind === kind).length + 1;
  const track: Track = { id: uid(kind[0]), kind, name: `${TRACK_NAME[kind]} ${n}` };
  return { project: { ...p, tracks: insertTrack(p.tracks, track) }, trackId: track.id };
}
export const TRACK_NAME: Record<TrackKind, string> = { video: 'Video', text: 'Text', caption: 'Captions', effect: 'Effects', audio: 'Audio' };
// visual tracks keep audio tracks after them
// effect tracks go just above the video tracks, so by default they change the picture but not the text;
// caption tracks go on top of everything visual, where captions belong
export function insertTrack(tracks: Track[], track: Track): Track[] {
  if (track.kind === 'audio') return [...tracks, track];
  if (track.kind === 'effect') {
    let i = -1;
    tracks.forEach((t, j) => { if (t.kind === 'video' || t.kind === 'effect') i = j; });
    return [...tracks.slice(0, i + 1), track, ...tracks.slice(i + 1)];
  }
  const firstAudio = tracks.findIndex((t) => t.kind === 'audio');
  return firstAudio < 0 ? [...tracks, track] : [...tracks.slice(0, firstAudio), track, ...tracks.slice(firstAudio)];
}

export function activeClips(p: Project, t: number) {
  return p.clips.filter((c) => c.start <= t + 1e-6 && clipEnd(c) > t + 1e-6);
}

// ── edits (pure: they return a new project) ──
export function updateClip(p: Project, id: string, patch: Partial<Omit<Clip, 'transform'>> & { transform?: Partial<Transform> }): Project {
  return { ...p, clips: p.clips.map((c) => (c.id === id ? { ...c, ...patch, transform: { ...c.transform, ...(patch.transform || {}) } } as Clip : c)) };
}
export function deleteClips(p: Project, ids: string[]): Project {
  const s = new Set(ids);
  return { ...p, clips: p.clips.filter((c) => !s.has(c.id)) };
}
/**
 * Delete clips and close the gaps they leave on their tracks: later clips on the same track move left.
 * Locked tracks are left alone.
 */
export function rippleDelete(p: Project, ids: string[]): Project {
  const gone = p.clips.filter((c) => ids.includes(c.id));
  let next = deleteClips(p, ids);
  const byTrack = new Map<string, Clip[]>();
  for (const c of gone) byTrack.set(c.trackId, [...(byTrack.get(c.trackId) || []), c]);
  for (const [trackId, removed] of byTrack) {
    if (trackOf(p, trackId)?.locked) continue;
    removed.sort((a, b) => b.start - a.start); // close the latest gap first
    for (const r of removed) {
      const shift = clipDuration(r);
      next = { ...next, clips: next.clips.map((c) => (c.trackId === trackId && c.start >= clipEnd(r) - 1e-6 ? { ...c, start: r3(c.start - shift) } : c)) };
    }
  }
  return next;
}
/** Keyframes of the part of a clip from `local` seconds on, re-timed to start at zero. */
export function keyframesFrom(c: Clip, local: number): Clip['keyframes'] {
  const out: Clip['keyframes'] = {};
  for (const [prop, ks] of Object.entries(c.keyframes || {}) as Array<[Prop, Keyframe[]]>) {
    if (!ks.length) continue;
    // a held value must stay held until the next keyframe, not start sliding towards it
    const before = ks.filter((k) => k.t <= local).pop();
    out[prop] = [{ t: 0, v: valueAt(c, prop, local), ease: before?.ease === 'hold' ? 'hold' : 'linear' }, ...ks.filter((k) => k.t > local).map((k) => ({ ...k, t: r3(k.t - local) }))];
  }
  return out;
}
/**
 * The part of a caption clip between two moments (seconds from its start; `from` may be negative to extend
 * it). Words are timed from the clip's start, so they are re-timed; a word on the cut goes to the side that
 * has most of it.
 */
export function captionPart(c: Clip, from: number, to: number): Pick<Clip, 'in' | 'out' | 'caption'> {
  const words = c.caption!.words
    .filter((w) => { const mid = (w.start + w.end) / 2; return mid >= from && mid < to; })
    .map((w) => ({ ...w, start: Math.max(0, w.start - from), end: Math.min(to, w.end) - from }));
  return { in: 0, out: to - from, caption: { ...c.caption!, words } };
}
export function splitClip(p: Project, id: string, t: number): Project {
  const c = p.clips.find((x) => x.id === id);
  if (!c || t <= c.start + 0.02 || t >= clipEnd(c) - 0.02) return p;
  const cut = sourceTimeAt(c, t), local = t - c.start;
  const kfA: Clip['keyframes'] = {}, kfB = keyframesFrom(c, local);
  for (const [prop, ks] of Object.entries(c.keyframes || {}) as Array<[Prop, Keyframe[]]>) {
    const v = valueAt(c, prop, local);
    kfA[prop] = [...ks.filter((k) => k.t < local), { t: r3(local), v, ease: 'linear' }];
  }
  const partA = c.caption ? captionPart(c, 0, local) : { out: cut };
  const partB = c.caption ? captionPart(c, local, clipDuration(c)) : { in: cut };
  const a: Clip = { ...c, ...partA, keyframes: kfA, fadeOut: 0 };
  const b: Clip = { ...c, id: uid('c'), start: t, ...partB, keyframes: kfB, fadeIn: 0, transition: undefined };
  return { ...p, clips: p.clips.flatMap((x) => (x.id === id ? [a, b] : [x])) };
}

export function mediaOf(p: Project, id: string | undefined) { return id ? p.media.find((m) => m.id === id) : undefined; }

// ── transitions ──
// A transition sits on the cut into clip c: centred on it when another clip on the same track
// ends where c starts (each side plays on past its own end: video keeps going, or holds its last
// frame), otherwise it runs over the start of c, from nothing.
export interface TransitionWindow { type: string; a: Clip | null; b: Clip; t0: number; t1: number; trackId: string }
export function transitionWindow(p: Project, c: Clip): TransitionWindow | null {
  const tr = c.transition;
  if (!tr || !tr.type || !(tr.duration > 0) || c.kind === 'audio' || c.kind === 'effect' || c.kind === 'caption') return null;
  const prev = p.clips.find((x) => x.trackId === c.trackId && x.id !== c.id && x.kind !== 'effect' && Math.abs(clipEnd(x) - c.start) < 0.02);
  const fps = p.settings.fps || 30;
  if (prev) {
    const d = Math.min(tr.duration, clipDuration(prev), clipDuration(c));
    const h = Math.round((d / 2) * fps) / fps;
    return { type: tr.type, a: prev, b: c, t0: c.start - h, t1: c.start + h, trackId: c.trackId };
  }
  const d = Math.max(1 / fps, Math.min(tr.duration, clipDuration(c)));
  return { type: tr.type, a: null, b: c, t0: c.start, t1: c.start + Math.round(d * fps) / fps, trackId: c.trackId };
}
export function transitionWindows(p: Project): TransitionWindow[] {
  const out: TransitionWindow[] = [];
  for (const c of p.clips) { const w = transitionWindow(p, c); if (w && w.t1 > w.t0) out.push(w); }
  return out;
}
