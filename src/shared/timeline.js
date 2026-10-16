// The timeline model, shared by the editor (renderer) and the exporter (main process).
// Everything is plain JSON so a project saves as one file. Times are seconds.
//
//   project.tracks  bottom to top for visual tracks; kind 'video' | 'text' | 'audio'
//   project.clips   { id, trackId, kind, mediaId?, start, in, out, speed, volume, opacity,
//                     transform: { x, y, scale, rotation }, keyframes: { prop: [{ t, v, ease }] },
//                     fadeIn, fadeOut, text?, label }
//   x / y are offsets of the clip's centre from the canvas centre, in project pixels.
//   scale multiplies the clip's "fit inside the canvas" size. Keyframe t is seconds from clip start.

export const VERSION = 1;
export const PROPS = ['x', 'y', 'scale', 'rotation', 'opacity'];
export const DEFAULTS = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 };

let counter = 0;
export const uid = (p = 'id') => `${p}_${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const clipDuration = (c) => Math.max(0, (c.out - c.in) / (c.speed || 1));
export const clipEnd = (c) => c.start + clipDuration(c);
export const sourceTimeAt = (c, t) => c.in + (t - c.start) * (c.speed || 1);
export const snap = (t, fps) => Math.round(t * fps) / fps;
export const r3 = (x) => Math.round(x * 1000) / 1000;

export function newProject({ name = 'Untitled', width = 1920, height = 1080, fps = 30 } = {}) {
  return {
    version: VERSION, name, createdAt: new Date().toISOString(),
    settings: { width, height, fps, background: '#000000' },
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

export function projectDuration(p) {
  let d = 0;
  for (const c of p.clips) d = Math.max(d, clipEnd(c));
  return d;
}

// ── keyframes ──
const EASE = { linear: (u) => u, ease: (u) => u * u * (3 - 2 * u), hold: () => 0 };
export function valueAt(clip, prop, tl) {
  const base = prop === 'opacity' ? clip.opacity ?? 1 : clip.transform?.[prop] ?? DEFAULTS[prop];
  const ks = clip.keyframes?.[prop];
  if (!ks || !ks.length) return base;
  if (tl <= ks[0].t) return ks[0].v;
  const last = ks[ks.length - 1];
  if (tl >= last.t) return last.v;
  for (let i = 0; i < ks.length - 1; i++) {
    const a = ks[i], b = ks[i + 1];
    if (tl >= a.t && tl < b.t) {
      const u = (tl - a.t) / (b.t - a.t);
      return a.v + (b.v - a.v) * (EASE[a.ease || 'linear'] || EASE.linear)(u);
    }
  }
  return last.v;
}
export function transformAt(clip, tl) {
  const o = {};
  for (const p of PROPS) o[p] = valueAt(clip, p, tl);
  // fades multiply opacity
  const d = clipDuration(clip);
  if (clip.fadeIn > 0 && tl < clip.fadeIn) o.opacity *= Math.max(0, tl / clip.fadeIn);
  if (clip.fadeOut > 0 && tl > d - clip.fadeOut) o.opacity *= Math.max(0, (d - tl) / clip.fadeOut);
  return o;
}
export function setKeyframe(clip, prop, t, v, ease = 'linear') {
  const ks = [...(clip.keyframes?.[prop] || [])].filter((k) => Math.abs(k.t - t) > 1e-4);
  ks.push({ t: r3(t), v, ease });
  ks.sort((a, b) => a.t - b.t);
  return { ...clip, keyframes: { ...(clip.keyframes || {}), [prop]: ks } };
}
export function removeKeyframe(clip, prop, t) {
  const ks = (clip.keyframes?.[prop] || []).filter((k) => Math.abs(k.t - t) > 1e-3);
  const keyframes = { ...(clip.keyframes || {}) };
  if (ks.length) keyframes[prop] = ks; else delete keyframes[prop];
  return { ...clip, keyframes };
}

// ── text ──
export const TEXT_PRESETS = {
  caption: { size: 78, color: '#F5F1E8', accent: '#FCA311', weight: 800, stroke: '#14213D', strokeWidth: 10, bg: null, y: 0.4, maxWidth: 0.8 },
  title: { size: 120, color: '#FFFFFF', accent: '#FCA311', weight: 900, stroke: null, strokeWidth: 0, bg: null, shadow: true, y: 0, maxWidth: 0.85 },
  lower: { size: 56, color: '#F5F1E8', accent: '#FCA311', weight: 800, stroke: null, strokeWidth: 0, bg: '#14213D', y: 0.28, x: -0.28, maxWidth: 0.5, align: 'left' },
  plain: { size: 64, color: '#FFFFFF', accent: '#FCA311', weight: 700, stroke: '#000000', strokeWidth: 6, bg: null, y: 0, maxWidth: 0.85 },
};
export function textDefaults(preset = 'plain') {
  const p = TEXT_PRESETS[preset] || TEXT_PRESETS.plain;
  return { content: 'Text', preset, font: 'Segoe UI', size: p.size, color: p.color, accent: p.accent, weight: p.weight, stroke: p.stroke, strokeWidth: p.strokeWidth, bg: p.bg, shadow: !!p.shadow, maxWidth: p.maxWidth, align: p.align || 'center' };
}
// sizes in a text style are for a 1080-line canvas; this scales them to the project
export const textScale = (project) => project.settings.height / 1080;

// ── tracks and lanes ──
export const trackOf = (p, id) => p.tracks.find((t) => t.id === id);
export const clipsOn = (p, trackId) => p.clips.filter((c) => c.trackId === trackId).sort((a, b) => a.start - b.start);
export function overlaps(p, trackId, start, end, ignoreId) {
  return p.clips.some((c) => c.trackId === trackId && c.id !== ignoreId && c.start < end - 1e-6 && clipEnd(c) > start + 1e-6);
}
// put [start,end) on the first track of this kind that is free there, adding a track if none is
export function freeTrack(p, kind, start, end, preferId) {
  if (preferId && trackOf(p, preferId)?.kind === kind && !overlaps(p, preferId, start, end)) return { project: p, trackId: preferId };
  for (const t of [...p.tracks].reverse()) if (t.kind === kind && !overlaps(p, t.id, start, end)) return { project: p, trackId: t.id };
  const n = p.tracks.filter((t) => t.kind === kind).length + 1;
  const track = { id: uid(kind[0]), kind, name: `${kind === 'video' ? 'Video' : kind === 'text' ? 'Text' : 'Audio'} ${n}` };
  return { project: { ...p, tracks: insertTrack(p.tracks, track) }, trackId: track.id };
}
// visual tracks keep audio tracks after them
export function insertTrack(tracks, track) {
  if (track.kind === 'audio') return [...tracks, track];
  const firstAudio = tracks.findIndex((t) => t.kind === 'audio');
  return firstAudio < 0 ? [...tracks, track] : [...tracks.slice(0, firstAudio), track, ...tracks.slice(firstAudio)];
}

export function activeClips(p, t) {
  return p.clips.filter((c) => c.start <= t + 1e-6 && clipEnd(c) > t + 1e-6);
}

// ── edits (pure: they return a new project) ──
export function updateClip(p, id, patch) {
  return { ...p, clips: p.clips.map((c) => (c.id === id ? { ...c, ...patch, transform: { ...c.transform, ...(patch.transform || {}) } } : c)) };
}
export function deleteClips(p, ids) {
  const s = new Set(ids);
  return { ...p, clips: p.clips.filter((c) => !s.has(c.id)) };
}
export function splitClip(p, id, t) {
  const c = p.clips.find((x) => x.id === id);
  if (!c || t <= c.start + 0.02 || t >= clipEnd(c) - 0.02) return p;
  const cut = sourceTimeAt(c, t), local = t - c.start;
  const kfA = {}, kfB = {};
  for (const [prop, ks] of Object.entries(c.keyframes || {})) {
    const v = valueAt(c, prop, local);
    kfA[prop] = [...ks.filter((k) => k.t < local), { t: r3(local), v, ease: 'linear' }];
    kfB[prop] = [{ t: 0, v, ease: 'linear' }, ...ks.filter((k) => k.t > local).map((k) => ({ ...k, t: r3(k.t - local) }))];
  }
  const a = { ...c, out: cut, keyframes: kfA, fadeOut: 0 };
  const b = { ...c, id: uid('c'), start: t, in: cut, keyframes: kfB, fadeIn: 0 };
  return { ...p, clips: p.clips.flatMap((x) => (x.id === id ? [a, b] : [x])) };
}

export function mediaOf(p, id) { return p.media.find((m) => m.id === id); }
