// Editor commands used by the menus, the keyboard, the panels and the assistant.
import { editor, clock, commit, quiet, toast } from './store.js';
import * as TL from '@cutline/engine';
import { renderText } from './lib/textRender.js';
import { pause } from './playback.js';
import { snapshot } from './components/Preview.jsx';
import { newEffect, effectLabel, transitionById, toCube, colourKey, pictureFx, WHIP_SIGMA } from '@cutline/engine';
import { lutTable } from './lib/luts.js';

const api = window.cutline;
export const P = () => editor.get().project;

// size of a clip before its own scale, in project pixels
export function baseSize(project, clip) {
  const { width: W, height: H } = project.settings;
  if (clip.kind === 'text') {
    const b = renderText(clip.text, TL.textScale(project), W);
    return { w: b.width, h: b.height, bitmap: b };
  }
  const m = TL.mediaOf(project, clip.mediaId);
  const ar = m && m.width && m.height ? m.width / m.height : 16 / 9;
  return W / H > ar ? { w: H * ar, h: H } : { w: W, h: W / ar };
}

export function setProject({ path, project: raw }, report) {
  // files from older versions are upgraded in memory (and saved in the new format on the next save)
  let project;
  try { project = TL.migrate(raw); } catch (e) { toast(e.message, 'error'); return; }
  clock.set({ t: project.view?.playhead || 0, playing: false });
  editor.set({ project, path, past: [], future: [], selection: null, dirty: false, modal: null });
  const need = project.media.filter((m) => !m.missing && !m.proxy);
  if (need.length) api.media.makeProxies(path, need);
  editor.set({ thumbs: {}, strips: {}, viewer: null });
  api.media.thumbs(path, project.media.filter((m) => !m.missing));
  const missing = project.media.filter((m) => m.missing);
  if (missing.length) toast(`${missing.length} media file(s) are missing: ${missing.slice(0, 3).map((m) => m.name).join(', ')}`, 'error');
  if (report) editor.set({ modal: { type: 'report', report } });
}

export async function save() {
  const s = editor.get();
  if (!s.project || !s.path) return;
  const r = await api.project.save(s.path, { ...s.project, updatedAt: new Date().toISOString(), view: { ...s.project.view, playhead: clock.get().t } });
  if (r?.busy) return; // waiting for an answer about a file changed elsewhere
  if (r?.reload) { setProject(r.reload); toast('Opened the version on disk'); return; }
  if (r?.movedTo) { editor.set({ path: r.movedTo, dirty: false }); toast(`Your version is saved as ${r.movedTo.split(/[\\/]/).pop()}`); return; }
  editor.set({ dirty: false });
}

// the frame under the playhead, kept as the project's picture on the home page
export async function saveThumb() {
  const s = editor.get();
  if (!s.project || !s.path) return;
  try { await api.project.thumb(s.path, await snapshot(clock.get().t)); } catch { /* the preview is not ready; the home page falls back to a video frame */ }
}

// back to the home page (the project is saved first)
export async function goHome() {
  pause();
  try { await saveThumb(); await save(); } catch (e) { toast(`Could not save: ${e.message}`, 'error'); return; }
  editor.set({ project: null, path: null, past: [], future: [], selection: null, dirty: false, modal: null });
}

export async function newProject() {
  const path = await api.project.choosePath('Untitled');
  if (!path) return;
  const name = path.split(/[\\/]/).pop().replace(/\.cutline$/, '');
  const project = TL.newProject({ name });
  await api.project.save(path, project);
  setProject({ path, project });
}
export async function openProject(p) {
  try { const r = await api.project.open(p); if (r) setProject(r); } catch (e) { toast(e.message, 'error'); }
}
export async function importPipeline() {
  try { const r = await api.project.importPipeline(); if (r) setProject(r, r.report); } catch (e) { toast(e.message, 'error'); }
}

// a Hyperframes project opens as its rendered video
export async function openHyperframes(dir) {
  try {
    let r = await api.project.openHyperframes(dir);
    if (r?.needRender) {
      const ok = confirm(`No rendered video was found for this Hyperframes project.

Render it first (in the project folder: npx hyperframes render), or press OK to choose the rendered video yourself.`);
      if (!ok) return;
      const file = await api.project.chooseVideo(r.dir);
      if (!file) return;
      r = await api.project.openHyperframes(r.dir, file);
    }
    if (!r) return;
    setProject(r);
    if (r.render) toast(`Opened the render ${r.render.split(/[\\/]/).pop()}${r.others?.length ? ` (${r.others.length} other render(s) found)` : ''}`);
  } catch (e) { toast(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error'); }
}

export async function importMedia(paths) {
  const s = editor.get();
  if (!s.project) return [];
  const r = await api.media.import(s.path, paths);
  if (!r || !r.media) return [];
  if (r.errors?.length) toast(r.errors.join('; '), 'error');
  const known = new Set(s.project.media.map((m) => m.path));
  const fresh = r.media.filter((m) => !known.has(m.path));
  let project = { ...s.project, media: [...s.project.media, ...fresh] };
  // the first video in an empty project sets its size and frame rate
  const v = fresh.find((m) => m.kind === 'video');
  if (v && !s.project.clips.length && v.width) project = { ...project, settings: { ...project.settings, width: v.width, height: v.height, fps: Math.round(v.fps) || 30 } };
  commit(project);
  if (fresh.length) api.media.thumbs(s.path, fresh);
  return r.media.map((m) => project.media.find((x) => x.path === m.path));
}

export function addMediaClip(mediaId, start, trackId, extra = {}) {
  let p = P();
  const m = TL.mediaOf(p, mediaId);
  if (!m) throw new Error(`no media with id ${mediaId}`);
  const kind = m.kind === 'audio' ? 'audio' : 'video';
  const len = m.kind === 'image' ? 5 : m.duration;
  const inn = extra.in ?? 0, out = extra.out ?? len;
  const s = TL.snap(Math.max(0, start), p.settings.fps);
  const r = TL.freeTrack(p, kind, s, s + (out - inn), trackId);
  p = r.project;
  const clip = { id: TL.uid('c'), trackId: r.trackId, kind, mediaId, start: s, in: inn, out, speed: 1, volume: extra.volume ?? 1, opacity: 1, transform: { x: 0, y: 0, scale: 1, rotation: 0 }, keyframes: {}, fadeIn: 0, fadeOut: 0, label: m.name };
  commit({ ...p, clips: [...p.clips, clip] }, { select: clip.id });
  return clip;
}

export function addTextClip({ text = 'Your text', start = clock.get().t, duration = 3, preset = 'title', trackId, x, y, style = {}, fadeIn = 0.15, fadeOut = 0.15 } = {}) {
  let p = P();
  const H = p.settings.height, W = p.settings.width;
  const pr = TL.TEXT_PRESETS[preset] || TL.TEXT_PRESETS.plain;
  const s = TL.snap(Math.max(0, start), p.settings.fps);
  const r = TL.freeTrack(p, 'text', s, s + duration, trackId);
  p = r.project;
  const clip = {
    id: TL.uid('c'), trackId: r.trackId, kind: 'text', start: s, in: 0, out: duration, speed: 1, volume: 0, opacity: 1,
    transform: { x: x ?? (pr.x || 0) * W, y: y ?? (pr.y || 0) * H, scale: 1, rotation: 0 }, keyframes: {}, fadeIn, fadeOut,
    text: { ...TL.textDefaults(preset), ...style, content: text }, label: text.replace(/\*/g, '').slice(0, 40),
  };
  commit({ ...p, clips: [...p.clips, clip] }, { select: clip.id });
  return clip;
}

export function splitAtPlayhead() {
  const p = P(), t = clock.get().t, sel = editor.get().selection;
  const targets = sel ? p.clips.filter((c) => c.id === sel) : TL.activeClips(p, t);
  let next = p;
  for (const c of targets) next = TL.splitClip(next, c.id, TL.snap(t, p.settings.fps));
  if (next !== p) commit(next);
}
export function deleteSelection() {
  const id = editor.get().selection;
  if (id) commit(TL.deleteClips(P(), [id]), { select: null });
}
// delete the selected clip and pull the rest of its track left to close the gap
export function rippleDeleteSelection() {
  const id = editor.get().selection;
  if (id) commit(TL.rippleDelete(P(), [id]), { select: null });
}
// CapCut's "delete left / right": cut away the part of the selected clip (or the clips under the playhead)
// before or after the playhead, leaving the rest in place
export function trimAtPlayhead(side) {
  const p = P(), t = TL.snap(clock.get().t, p.settings.fps), sel = editor.get().selection;
  const targets = (sel ? p.clips.filter((c) => c.id === sel) : TL.activeClips(p, t)).filter((c) => c.start < t - 0.02 && TL.clipEnd(c) > t + 0.02 && !TL.trackOf(p, c.trackId)?.locked);
  if (!targets.length) { toast('Put the playhead over the clip to trim.', 'error'); return; }
  let next = p;
  for (const c of targets) {
    if (side === 'left') {
      const local = t - c.start, src = TL.sourceTimeAt(c, t);
      const patch = { start: t, in: src, keyframes: TL.keyframesFrom(c, local), fadeIn: 0, transition: undefined };
      if (c.kind === 'caption') Object.assign(patch, TL.captionPart(c, local, TL.clipDuration(c)));
      next = TL.updateClip(next, c.id, patch);
    } else if (c.kind === 'caption') {
      next = TL.updateClip(next, c.id, { ...TL.captionPart(c, 0, t - c.start), fadeOut: 0 });
    } else {
      next = TL.updateClip(next, c.id, { out: TL.sourceTimeAt(c, t), fadeOut: 0 });
    }
  }
  commit(next);
}

// ── copy, paste, duplicate, flip ──
const selected = () => P()?.clips.find((c) => c.id === editor.get().selection) || null;
let clipboard = null;
export function copySelection() {
  const c = selected();
  if (!c) return false;
  clipboard = c;
  toast('Copied');
  return true;
}
export function paste(at = clock.get().t) {
  const p = P();
  if (!clipboard) return null;
  if (clipboard.mediaId && !TL.mediaOf(p, clipboard.mediaId)) { toast('That clip uses a file that is not in this project. Import the file here first.', 'error'); return null; }
  const r = TL.pasteClip(p, clipboard, at);
  commit(r.project, { select: r.clip.id });
  return r.clip;
}
export function duplicateClip(id = editor.get().selection, start) {
  const p = P(), c = p.clips.find((x) => x.id === id);
  if (!c) return null;
  const r = TL.pasteClip(p, c, start ?? TL.clipEnd(c));
  commit(r.project, { select: r.clip.id });
  return r.clip;
}
export const canFlip = (p, c) => Boolean(c?.mediaId) && c.kind === 'video' && Boolean(TL.mediaOf(p, c.mediaId));
export function flipSelection(axis) {
  const p = P(), c = selected();
  if (canFlip(p, c)) commit(TL.updateClip(p, c.id, { flip: { ...c.flip, [axis]: !c.flip?.[axis] } }));
}

// ── markers and beats ──
export function toggleMarker() { commit(TL.toggleMarker(P(), clock.get().t)); }
export async function findBeats(clipId) {
  const path = editor.get().path, c0 = P().clips.find((x) => x.id === clipId), m = c0 && TL.mediaOf(P(), c0.mediaId);
  if (!m || !(m.kind === 'audio' || m.hasAudio)) throw new Error('Choose a clip that has sound.');
  const { bpm, beats } = await api.media.beats(m.path);
  // the project may have changed while the file was being listened to
  const c = editor.get().path === path ? P()?.clips.find((x) => x.id === clipId) : null;
  if (!c) throw new Error('That clip is no longer on the timeline.');
  const next = TL.setBeatMarkers(P(), c, beats), found = next.markers.filter((k) => k.clipId === clipId);
  if (!found.length) throw new Error('No steady beat was found in this clip.');
  commit(next);
  return { bpm, times: found.map((k) => k.t) };
}
export function clearMarkers(clipId) {
  const p = P();
  if (p.markers?.length) commit({ ...p, markers: clipId ? p.markers.filter((m) => m.clipId !== clipId) : [] });
}

// ── freeze frame ──
export async function freezeFrame(clipId, time, duration = 2) {
  const p = P(), path = editor.get().path, t = TL.snap(time ?? clock.get().t, p.settings.fps);
  const usable = (c) => c.kind === 'video' && TL.mediaOf(p, c.mediaId)?.kind === 'video' && t >= c.start - 1e-6 && t < TL.clipEnd(c) - 1e-6 && !TL.trackOf(p, c.trackId)?.locked;
  const c0 = clipId ? p.clips.find((c) => c.id === clipId && usable(c)) : (usable(selected() || {}) && selected()) || TL.activeClips(p, t).filter(usable).pop();
  if (!c0) throw new Error('Put the playhead over a video clip to freeze its picture.');
  if (!(duration > 0)) throw new Error('The hold must be longer than zero seconds.');
  const m = TL.mediaOf(p, c0.mediaId);
  const still = await api.media.still(path, m.path, TL.sourceTimeAt(c0, t), m.name);
  if (editor.get().path !== path) throw new Error('The project was closed.');
  const now = P().clips.find((c) => c.id === c0.id);
  if (!now || t < now.start - 1e-6 || t >= TL.clipEnd(now)) throw new Error('That clip has moved; try again.');
  const r = TL.freezeAt(P(), c0.id, t, still, duration);
  commit(r.project, { select: r.clip.id });
  api.media.thumbs(path, [still]);
  return r.clip;
}

// ── silence ──
// The silent parts of clips, as stretches of the timeline to cut. With no ids: the selected clip, or else every
// clip with sound on the lowest unlocked video track that has any.
export async function findSilences({ clipIds, threshold = -35, min = 0.5, pad = 0.12 } = {}) {
  const p = P(), path = editor.get().path;
  const sounds = (c) => { const m = TL.mediaOf(p, c.mediaId); return Boolean(m && !m.missing && (m.kind === 'audio' || m.hasAudio) && (c.volume ?? 1) > 0 && !TL.trackOf(p, c.trackId)?.locked); };
  const main = p.tracks.find((t) => t.kind === 'video' && p.clips.some((c) => c.trackId === t.id && sounds(c)));
  const clips = clipIds ? p.clips.filter((c) => clipIds.includes(c.id) && sounds(c)) : selected() ? [selected()].filter(sounds) : p.clips.filter((c) => c.trackId === main?.id && sounds(c));
  if (!clips.length) throw new Error('Choose a clip that has sound (not muted, and not on a locked track).');
  const ranges = [];
  for (const c of clips) {
    const quietParts = await api.media.silences(TL.mediaOf(p, c.mediaId).path, { from: c.in, to: c.out, threshold, min: min * (c.speed || 1) });
    ranges.push(...TL.silenceRanges(c, quietParts, { pad, min, fps: p.settings.fps }));
  }
  if (editor.get().path !== path || P().clips !== p.clips) throw new Error('The timeline changed while listening; try again.');
  const merged = TL.mergeRanges(ranges);
  return { ranges: merged, seconds: merged.reduce((s, r) => s + r.end - r.start, 0), clips: clips.length, cutTracks: [...new Set(clips.filter((c) => c.kind === 'audio').map((c) => c.trackId))], of: p.clips };
}
export function cutSilences({ ranges, cutTracks, of }) {
  const p = P();
  if (p.clips !== of) throw new Error('The timeline changed since the silences were found; press Find again.');
  const t = clock.get().t;
  commit(TL.cutRanges(p, ranges, { cutTracks }), { select: null });
  clock.set({ t: TL.snap(TL.timeAfterCuts(ranges, t), p.settings.fps) });
}

// text bitmaps for the exporter
export function textBitmaps(project) {
  const out = {};
  for (const c of project.clips) if (c.kind === 'text') {
    const b = renderText(c.text, TL.textScale(project), project.settings.width);
    out[c.id] = { data: b.url, width: b.width, height: b.height };
  }
  return out;
}

// ── effects, filters, LUTs, transitions ──
// an effect clip on an effect track: its effects change everything on the tracks below it
export function addEffectClip({ start = clock.get().t, duration = 3, effects = [], trackId, label } = {}) {
  let p = P();
  const s = TL.snap(Math.max(0, start), p.settings.fps), d = Math.max(1 / p.settings.fps, duration);
  const r = TL.freeTrack(p, 'effect', s, s + d, trackId);
  p = r.project;
  const clip = { id: TL.uid('c'), trackId: r.trackId, kind: 'effect', start: s, in: 0, out: d, speed: 1, volume: 0, opacity: 1, transform: { x: 0, y: 0, scale: 1, rotation: 0 }, keyframes: {}, fadeIn: 0, fadeOut: 0, effects, label: label || effects.map((e) => effectLabel(e, p)).join(' + ') || 'Effects' };
  commit({ ...p, clips: [...p.clips, clip] }, { select: clip.id });
  return clip;
}
// add an effect to clips (the selected one by default), or as an effect clip when there is no
// picture clip to put it on. A clip has at most one Filter: a new one replaces the old.
export function addEffect(type, { clipIds, params, strength, asLayer, start, duration, trackId } = {}) {
  const p = P();
  const ids = clipIds ?? (editor.get().selection ? [editor.get().selection] : []);
  const targets = ids.map((id) => p.clips.find((c) => c.id === id)).filter((c) => c && c.kind !== 'audio');
  const make = () => newEffect(type, { strength, params });
  if (asLayer || !targets.length) { const c = addEffectClip({ start, duration, trackId, effects: [make()] }); return { layer: c }; }
  let next = p;
  for (const c of targets) {
    const list = [...(c.effects || [])], e = make();
    const i = type === 'filter' ? list.findIndex((x) => x.type === 'filter') : -1;
    if (i >= 0) list[i] = { ...e, id: list[i].id, strength: list[i].strength }; else list.push(e);
    next = TL.updateClip(next, c.id, { effects: list });
  }
  commit(next, { select: targets[0].id });
  return { clips: targets.map((c) => c.id) };
}
export function patchEffect(p, clipId, fxId, patch) {
  const c = p.clips.find((x) => x.id === clipId);
  if (!c) return p;
  const effects = (c.effects || []).map((e) => (e.id === fxId ? { ...e, ...patch, params: { ...e.params, ...(patch.params || {}) } } : e));
  return TL.updateClip(p, clipId, { effects });
}
export function removeEffect(p, clipId, fxId) {
  const c = p.clips.find((x) => x.id === clipId);
  return c ? TL.updateClip(p, clipId, { effects: (c.effects || []).filter((e) => e.id !== fxId) }) : p;
}
export function moveEffect(p, clipId, fxId, dir) {
  const c = p.clips.find((x) => x.id === clipId);
  const list = [...(c?.effects || [])], i = list.findIndex((e) => e.id === fxId), j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return p;
  [list[i], list[j]] = [list[j], list[i]];
  return TL.updateClip(p, clipId, { effects: list });
}
// a transition into this clip (type null removes it)
export function setTransition(clipId, type, duration) {
  const p = P(), c = p.clips.find((x) => x.id === clipId);
  if (!c) throw new Error(`no clip with id ${clipId}`);
  if (c.kind === 'audio' || c.kind === 'effect') throw new Error('transitions go on video, image and text clips');
  if (type && !transitionById(type)) throw new Error(`unknown transition "${type}"`);
  const tr = type ? { type, duration: Math.max(0.05, Math.min(5, duration ?? c.transition?.duration ?? transitionById(type).def)) } : undefined;
  commit(TL.updateClip(p, clipId, { transition: tr }), { select: clipId });
  return TL.transitionWindow(P(), P().clips.find((x) => x.id === clipId));
}
// the clip a transition dropped at time t on a track belongs to: the clip starting nearest to t
export function transitionTarget(p, trackId, t) {
  const on = p.clips.filter((c) => c.trackId === trackId && c.kind !== 'effect').sort((a, b) => a.start - b.start);
  let best = null, bd = Infinity;
  for (const c of on) { const d = Math.abs(c.start - t); if (d < bd) { bd = d; best = c; } }
  return best;
}
export async function importLuts(paths) {
  const list = await api.luts.import(paths);
  if (!list?.length) return [];
  const p = P(), have = p.luts || [];
  const added = [];
  for (const L of list) {
    const old = have.find((x) => x.path === L.path);
    if (old) { added.push(old); continue; }
    const e = { id: TL.uid('lut'), name: L.name, path: L.path };
    added.push(e);
  }
  const fresh = added.filter((x) => !have.includes(x));
  if (fresh.length) commit({ ...p, luts: [...have, ...fresh] });
  return added;
}
// the exporter's colour tables: one .cube per distinct set of colour effects
export async function exportLuts(project) {
  const tables = {}, of = {};
  for (const c of project.clips) {
    const key = colourKey(c.effects);
    if (key === '[]') continue;
    if (!(key in tables)) {
      const L = await lutTable(project, c.effects);
      tables[key] = L ? toCube(L) : null;
    }
    if (tables[key]) of[c.id] = key;
  }
  const keys = Object.keys(tables).filter((k) => tables[k]);
  return { tables: Object.fromEntries(keys.map((k, i) => [`t${i}`, tables[k]])), of: Object.fromEntries(Object.entries(of).map(([id, k]) => [id, `t${keys.indexOf(k)}`])) };
}
// the exporter's transitions and picture effects, worked out with the same code as the preview
export function exportPlan(project) {
  const short = Math.min(project.settings.width, project.settings.height);
  const windows = TL.transitionWindows(project).map((w) => {
    const def = transitionById(w.type) || transitionById('fade');
    return { trackId: w.trackId, aId: w.a?.id || null, bId: w.b.id, t0: w.t0, t1: w.t1, type: w.type, name: def.name, xf: def.xf, whip: def.whip ? (WHIP_SIGMA * short) / 1080 : 0 };
  });
  const fx = {};
  for (const c of project.clips) { const f = pictureFx(c.effects); if (f.length) fx[c.id] = f; }
  return { windows, fx };
}
// something from the library (a filter, LUT, effect or transition) dropped or clicked:
// onto a clip (the selected one by default), or as an effect clip at a time
export function applyLibraryItem(item, { clipId, start, asLayer, trackId } = {}) {
  if (item.kind === 'transition') {
    const id = clipId || editor.get().selection;
    if (!id) throw new Error('Drop the transition on a clip, or select one first.');
    return { window: setTransition(id, item.id) };
  }
  const type = item.kind === 'effect' ? item.id : item.kind;
  const params = item.kind === 'filter' ? { preset: item.id } : item.kind === 'lut' ? { lut: item.id } : undefined;
  return addEffect(type, { clipIds: clipId ? [clipId] : undefined, params, asLayer: asLayer || (!clipId && start != null), start, trackId });
}
