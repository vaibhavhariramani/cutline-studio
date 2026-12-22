// Bigger edits built on the timeline model: cutting stretches of time out of the whole project (silence
// removal), copies, freeze frames, speed changes that make room, and markers. All pure: they return a new project.
import {
  clipDuration, clipEnd, freeTrack, r3, snap, splitClip, trackOf, uid, updateClip, valueAt,
  type Clip, type Keyframe, type Marker, type Media, type Project, type Prop,
} from './timeline';

export interface Range { start: number; end: number }

/** Sort ranges and join the ones that touch or overlap; empty ones are dropped. */
export function mergeRanges(ranges: Range[]): Range[] {
  const out: Range[] = [];
  for (const r of ranges.filter((x) => x.end > x.start).sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end + 1e-6) last.end = Math.max(last.end, r.end);
    else out.push({ start: r.start, end: r.end });
  }
  return out;
}

/** Where a moment ends up once `ranges` (merged) are cut out of the timeline. */
export function timeAfterCuts(ranges: Range[], t: number): number {
  let gone = 0;
  for (const r of ranges) {
    if (r.start >= t) break;
    gone += Math.min(t, r.end) - r.start;
  }
  return t - gone;
}

// a clip that has no moving source (text, captions, effects, pictures) stays one clip and gets shorter:
// its keyframes and caption words keep their place against the picture
function shortenClip(c: Clip, ranges: Range[]): Clip | null {
  const start = timeAfterCuts(ranges, c.start), end = timeAfterCuts(ranges, clipEnd(c));
  if (end - start < 0.02) return null;
  const at = (local: number) => timeAfterCuts(ranges, c.start + local) - start;
  const keyframes: Clip['keyframes'] = {};
  for (const [prop, ks] of Object.entries(c.keyframes || {}) as Array<[Prop, Keyframe[]]>) {
    // keyframes that fall on the same moment collapse into the last one
    const byTime = new Map<number, Keyframe>();
    for (const k of ks) { const t = r3(at(k.t)); byTime.set(t, { ...k, t }); }
    keyframes[prop] = [...byTime.values()];
  }
  const next: Clip = { ...c, start: r3(start), out: c.in + (end - start) * (c.speed || 1), keyframes };
  if (c.caption) {
    next.in = 0;
    next.out = end - start;
    next.caption = { ...c.caption, words: c.caption.words.map((w) => ({ ...w, start: at(w.start), end: at(w.end) })).filter((w) => w.end - w.start > 0.02) };
    if (!next.caption!.words.length) return null;
  }
  return next;
}

/**
 * Cut stretches of time out of the timeline and close the gaps, keeping everything in step.
 * Video is split at the cuts. Text, captions, effect clips and pictures get shorter. Audio tracks are not
 * chopped (music would jump): their clips move with the picture. `cutTracks` names audio tracks that must be
 * cut as well, such as a separately recorded voice. Locked tracks are left alone.
 */
export function cutRanges(p: Project, ranges: Range[], { cutTracks = [] }: { cutTracks?: string[] } = {}): Project {
  const fps = p.settings.fps || 30;
  const cuts = mergeRanges(ranges.map((r) => ({ start: snap(Math.max(0, r.start), fps), end: snap(r.end, fps) })));
  if (!cuts.length) return p;
  const total = p.clips.reduce((d, c) => Math.max(d, clipEnd(c)), 0);
  const newTotal = timeAfterCuts(cuts, total);
  const mediaKind = new Map(p.media.map((m) => [m.id, m.kind]));
  const clips: Clip[] = [];
  const shifted = new Map<string, Clip[]>(); // clips on audio tracks that only move
  for (const c of p.clips) {
    const tr = trackOf(p, c.trackId);
    if (!tr || tr.locked) { clips.push(c); continue; }
    if (tr.kind === 'audio' && !cutTracks.includes(tr.id)) {
      shifted.set(tr.id, [...(shifted.get(tr.id) || []), { ...c, start: r3(timeAfterCuts(cuts, c.start)) }]);
      continue;
    }
    const moving = c.mediaId && mediaKind.get(c.mediaId) !== 'image';
    if (!moving) { const s = shortenClip(c, cuts); if (s) clips.push(s); continue; }
    let parts: Project = { ...p, clips: [c] };
    for (const t of cuts.flatMap((r) => [r.start, r.end])) {
      const hit = parts.clips.find((x) => x.start < t && clipEnd(x) > t);
      if (hit) parts = splitClip(parts, hit.id, t);
    }
    for (const x of parts.clips) {
      const mid = x.start + clipDuration(x) / 2;
      if (cuts.some((r) => mid > r.start && mid < r.end)) continue;
      clips.push({ ...x, start: r3(timeAfterCuts(cuts, x.start)) });
    }
  }
  for (const list of shifted.values()) {
    list.sort((a, b) => a.start - b.start);
    list.forEach((c, i) => {
      // a sound that now runs into the next one, or past the end of the picture, stops there
      const limit = Math.min(list[i + 1]?.start ?? Infinity, Math.max(newTotal, c.start));
      if (clipEnd(c) <= limit + 1e-6) clips.push(c);
      else if (limit - c.start > 0.02) clips.push({ ...c, out: c.in + (limit - c.start) * (c.speed || 1) });
    });
  }
  const markers = p.markers?.filter((m) => !cuts.some((r) => m.t > r.start && m.t < r.end)).map((m) => ({ ...m, t: r3(timeAfterCuts(cuts, m.t)) }));
  return { ...p, clips, ...(markers ? { markers } : {}) };
}

/**
 * Silent stretches of a media file (in the file's own seconds) as timeline ranges to cut from a clip.
 * `pad` seconds of quiet stay on each side of the speech so words are not clipped.
 */
export function silenceRanges(c: Clip, silences: Range[], { pad = 0.1, min = 0.4, fps = 30 } = {}): Range[] {
  const sp = c.speed || 1, out: Range[] = [];
  for (const s of silences) {
    const a = Math.max(s.start, c.in), b = Math.min(s.end, c.out);
    if ((b - a) / sp < min) continue;
    // no padding where the quiet reaches the clip's own edge: there is no word there to protect
    const start = c.start + (a - c.in) / sp + (a > c.in + 1e-3 ? pad : 0);
    const end = c.start + (b - c.in) / sp - (b < c.out - 1e-3 ? pad : 0);
    const r = { start: Math.ceil(start * fps - 1e-6) / fps, end: Math.floor(end * fps + 1e-6) / fps };
    if (r.end - r.start >= 2 / fps) out.push(r);
  }
  return out;
}

/** Put a copy of a clip at `start`, on its own track if there is room, otherwise on a free one. */
export function pasteClip(p: Project, c: Clip, start: number): { project: Project; clip: Clip } {
  const s = snap(Math.max(0, start), p.settings.fps);
  const kind = trackOf(p, c.trackId)?.kind ?? c.kind;
  const prefer = trackOf(p, c.trackId)?.locked ? undefined : c.trackId;
  const r = freeTrack(p, kind, s, s + clipDuration(c), prefer);
  const copy: Clip = { ...structuredClone(c), id: uid('c'), trackId: r.trackId, start: s };
  delete copy.transition; // a transition belongs to the cut it was made for
  return { project: { ...r.project, clips: [...r.project.clips, copy] }, clip: copy };
}

/** Open a gap of `d` seconds at `t`: clips starting there or later move right on every unlocked track. */
export function insertTime(p: Project, t: number, d: number): Project {
  const moves = (c: Clip) => c.start >= t - 1e-6 && !trackOf(p, c.trackId)?.locked;
  return {
    ...p,
    clips: p.clips.map((c) => (moves(c) ? { ...c, start: r3(c.start + d) } : c)),
    ...(p.markers ? { markers: p.markers.map((m) => (m.t >= t - 1e-6 ? { ...m, t: r3(m.t + d) } : m)) } : {}),
  };
}

/**
 * Hold a picture of the clip at `t` for `duration` seconds: the clip is split there, everything after moves
 * right, and `still` (a picture of that frame, already in the project's media) fills the gap with the clip's
 * position, effects and flip as they were at that moment. When the clip itself has the sound, captions running
 * at `t` are split too, so the words after it stay with the speech.
 */
export function freezeAt(p: Project, clipId: string, t: number, still: Media, duration = 2): { project: Project; clip: Clip } {
  const c = p.clips.find((x) => x.id === clipId);
  if (!c) throw new Error('That clip is no longer on the timeline.');
  const at = snap(t, p.settings.fps), local = at - c.start;
  const d = Math.max(1 / p.settings.fps, snap(duration, p.settings.fps));
  let cut = splitClip(p, clipId, at);
  const speaks = p.media.find((m) => m.id === c.mediaId)?.hasAudio && c.volume > 0;
  if (speaks) for (const x of p.clips) if (x.kind === 'caption' && !trackOf(p, x.trackId)?.locked) cut = splitClip(cut, x.id, at);
  const next = insertTime(cut, at, d);
  const hold: Clip = {
    id: uid('c'), trackId: c.trackId, kind: 'video', mediaId: still.id, start: at, in: 0, out: d, speed: 1, volume: 0,
    opacity: valueAt(c, 'opacity', local),
    transform: { x: valueAt(c, 'x', local), y: valueAt(c, 'y', local), scale: valueAt(c, 'scale', local), rotation: valueAt(c, 'rotation', local) },
    keyframes: {}, fadeIn: 0, fadeOut: 0, label: `Freeze: ${c.label || still.name}`,
    ...(c.effects ? { effects: structuredClone(c.effects) } : {}), ...(c.flip ? { flip: { ...c.flip } } : {}),
  };
  const media = next.media.some((m) => m.id === still.id) ? next.media : [...next.media, still];
  return { project: { ...next, media, clips: [...next.clips, hold] }, clip: hold };
}

/** Change a clip's speed; when it gets longer, later clips on its track move right to make room. */
export function setSpeed(p: Project, clipId: string, speed: number): Project {
  const c = p.clips.find((x) => x.id === clipId);
  if (!c) return p;
  const sp = Math.max(0.25, Math.min(4, speed));
  const next = updateClip(p, clipId, { speed: sp });
  const end = c.start + (c.out - c.in) / sp;
  const later = p.clips.filter((x) => x.trackId === c.trackId && x.id !== c.id && x.start >= clipEnd(c) - 1e-3);
  const push = end - Math.min(Infinity, ...later.map((x) => x.start));
  if (!(push > 1e-6)) return next;
  const ids = new Set(later.map((x) => x.id));
  return { ...next, clips: next.clips.map((x) => (ids.has(x.id) ? { ...x, start: r3(x.start + push) } : x)) };
}

// ── markers ──
/** Add a marker, or remove the one already there. */
export function toggleMarker(p: Project, t: number, label?: string): Project {
  const fps = p.settings.fps || 30, at = r3(snap(t, fps)), have = p.markers || [];
  const same = have.filter((m) => Math.abs(m.t - at) < 0.5 / fps);
  if (same.length && !label) return { ...p, markers: have.filter((m) => !same.includes(m)) };
  return { ...p, markers: [...have.filter((m) => !same.includes(m)), { id: uid('mk'), t: at, ...(label ? { label } : {}) }].sort((a, b) => a.t - b.t) };
}
/** Replace the beat markers of a clip with new ones; `beats` are in the clip's source seconds. */
export function setBeatMarkers(p: Project, c: Clip, beats: number[]): Project {
  const fps = p.settings.fps || 30;
  const fresh: Marker[] = beats.filter((b) => b >= c.in && b < c.out)
    .map((b) => ({ id: uid('mk'), t: r3(snap(c.start + (b - c.in) / (c.speed || 1), fps)), kind: 'beat' as const, clipId: c.id }));
  return { ...p, markers: [...(p.markers || []).filter((m) => m.clipId !== c.id), ...fresh].sort((a, b) => a.t - b.t) };
}
