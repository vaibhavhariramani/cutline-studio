// Editor commands used by the menus, the keyboard, the panels and the assistant.
import { editor, clock, commit, quiet, toast } from './store.js';
import * as TL from '@cutline/engine';
import { renderText, loadTextFonts } from './lib/textRender.js';
import { pause } from './playback.js';
import { snapshot } from './components/Preview.jsx';
import { newEffect, effectLabel, transitionById, toCube, colourKey, pictureFx, keyOf, WHIP_SIGMA } from '@cutline/engine';
import { lutTable } from './lib/luts.js';
import { convertScript, parseTranscriptJson, applyAutoEmojis } from '@captioner/core';
import { motionTemplate } from './lib/motionTemplates.js';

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
  editor.set({ thumbs: {}, strips: {}, viewer: null, refs: [], flash: null, stretch: null });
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

export async function newProject(ask) {
  const path = await api.project.choosePath('Untitled');
  if (!path) return false;
  const name = path.split(/[\\/]/).pop().replace(/\.cutline$/, '');
  const project = TL.newProject({ name });
  await api.project.save(path, project);
  setProject({ path, project });
  if (typeof ask === 'string') editor.set({ ask, chatOpen: true });
  return true;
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
    text: { ...TL.textDefaults(preset), ...style, content: text }, label: text.replace(/\*/g, '').replace(/\s+/g, ' ').slice(0, 40),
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
// a guess from the names people give things, used only when nobody has said which clips hold speech
const isMusic = (p, c) => c.kind === 'audio' && /music|song|bgm|beat|sfx|soundtrack|score/i.test(`${c.label} ${TL.mediaOf(p, c.mediaId)?.name} ${TL.trackOf(p, c.trackId)?.name}`);
// The silent parts of clips, as stretches of the timeline to cut. With no ids: the selected clip, or else every
// clip with sound on the lowest unlocked video track that has any.
export async function findSilences({ clipIds, threshold = -35, min = 0.5, pad = 0.12 } = {}) {
  const p = P(), path = editor.get().path;
  const sounds = (c) => { const m = TL.mediaOf(p, c.mediaId); return Boolean(m && !m.missing && (m.kind === 'audio' || m.hasAudio) && (c.volume ?? 1) > 0 && !TL.trackOf(p, c.trackId)?.locked); };
  const main = p.tracks.find((t) => t.kind === 'video' && p.clips.some((c) => c.trackId === t.id && sounds(c))) || p.tracks.find((t) => t.kind === 'audio' && p.clips.some((c) => c.trackId === t.id && sounds(c) && !isMusic(p, c)));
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
export async function textBitmaps(project) {
  await loadTextFonts(project.clips.filter((c) => c.kind === 'text').map((c) => c.text));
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
  if (type === 'key' && (asLayer || !targets.some((c) => c.mediaId))) throw new Error('Green screen works on a video or picture clip: select one first.');
  if (asLayer || !targets.length) { const c = addEffectClip({ start, duration, trackId, effects: [make()] }); return { layer: c }; }
  let next = p;
  for (const c of type === 'key' ? targets.filter((x) => x.mediaId) : targets) {
    const list = [...(c.effects || [])], e = make();
    const i = type === 'filter' || type === 'key' ? list.findIndex((x) => x.type === type) : -1; // a clip has one of these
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
  const fx = {}, key = {};
  for (const c of project.clips) { const f = pictureFx(c.effects); if (f.length) fx[c.id] = f; const k = c.kind !== 'effect' && keyOf(c.effects); if (k) key[c.id] = k; }
  return { windows, fx, key };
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

// ── captions ──
// clips whose sound can be listened to: video with sound, or audio
export function soundClips(p, onlyId) {
  return p.clips.filter((c) => {
    if (onlyId && c.id !== onlyId) return false;
    const m = c.mediaId && TL.mediaOf(p, c.mediaId), tr = TL.trackOf(p, c.trackId);
    return m && !m.missing && (m.kind === 'audio' || m.hasAudio) && tr && !tr.muted && (c.kind === 'video' || c.kind === 'audio');
  }).sort((a, b) => a.start - b.start);
}
export const speechClips = (p) => soundClips(p).filter((c) => (c.volume ?? 1) > 0 && !isMusic(p, c));
export async function speechReady() { const e = await api.captions.engines(); return Boolean((e.whisperCpp.bin && e.whisperCpp.models.length) || e.fasterWhisper.ready); }
// listens to clips on this computer and adds one caption clip with every word at its time
export async function captionClips({ clips, language = null, script = 'auto', presetId = TL.DEFAULT_CAPTION_PRESET, emojis = false, onClip } = {}) {
  const p0 = P(), path = editor.get().path, targets = clips || speechClips(p0);
  if (!targets.length) throw new Error('Put a video or audio clip with speech on the timeline first.');
  const all = [];
  let provider = null;
  for (const [i, c] of targets.entries()) {
    // only the part of the file the clip uses, with a little margin
    const start = Math.max(0, c.in - 0.3), duration = c.out - c.in + 0.6;
    const raw = await api.captions.transcribe(TL.mediaOf(p0, c.mediaId).path, { language: language || undefined, script, start, duration });
    let tr = parseTranscriptJson(raw, language || 'en');
    if (script === 'roman') tr = convertScript(tr, 'roman');
    language = language || tr.language; provider = raw.provider || provider;
    all.push(...TL.wordsOnTimeline(tr.words, c));
    onClip?.(i + 1, targets.length);
  }
  if (!all.length) throw new Error('No speech was found in that sound.');
  if (editor.get().path !== path) throw new Error('The project was closed.');
  // the words sit where the clips were; if those have moved meanwhile they would be in the wrong place
  if (targets.some((c) => P().clips.find((x) => x.id === c.id) !== c && !sameTime(P().clips.find((x) => x.id === c.id), c))) throw new Error('The clips moved while listening; try again.');
  all.sort((a, b) => a.start - b.start);
  const ids = [...new Set(targets.map((c) => c.mediaId))];
  const r = TL.addCaptionClip(P(), all, { presetId, language: language || 'en', provider, sourceMediaId: ids.length === 1 ? ids[0] : undefined, sourceMediaIds: ids });
  commit(emojis ? TL.editCaption(r.project, r.clip.id, applyAutoEmojis) : r.project, { select: r.clip.id });
  return { clip: P().clips.find((c) => c.id === r.clip.id), words: all.length };
}
const sameTime = (a, b) => a && a.start === b.start && a.in === b.in && a.out === b.out && a.speed === b.speed;

// ── cutting by time and by words ──
export function cutTimes(ranges) {
  const p = P(), end = TL.projectDuration(p), fps = p.settings.fps;
  const list = TL.mergeRanges(ranges.map((r) => ({ start: TL.snap(Math.max(0, r.start), fps), end: TL.snap(Math.min(end, r.end), fps) })).filter((r) => r.end - r.start > 0.5 / fps));
  if (!list.length) throw new Error('Nothing to cut there.');
  const t = clock.get().t, next = TL.cutSpeech(p, list);
  commit(next, { select: null });
  clock.set({ t: TL.snap(TL.timeAfterCuts(list, t), fps) });
  return { cuts: list.length, seconds: list.reduce((s, r) => s + r.end - r.start, 0) };
}
// the one-click rough cut: pauses out, then captions
export async function roughCut({ language = null, script = 'auto', presetId, onStep } = {}) {
  editor.set({ selection: null });
  const did = [];
  onStep?.('Finding the pauses');
  const f = await findSilences({});
  if (f.ranges.length) { cutSilences(f); did.push(`${f.ranges.length} pause${f.ranges.length === 1 ? '' : 's'} cut (${f.seconds.toFixed(1)} s)`); } else did.push('no long pauses found');
  if (P().clips.some((c) => c.kind === 'caption')) did.push('the captions you had moved with the cuts');
  else if (await speechReady()) {
    onStep?.('Listening to the words');
    const r = await captionClips({ language, script, presetId });
    did.push(`${r.words} words captioned`);
  } else did.push('no captions yet: install the free speech engine in Captions first');
  return did.join(', ');
}

// ── motion graphics: a web page drawn to a clip with a transparent background ──
const proxyOf = (id) => new Promise((resolve) => {
  const done = (p) => { clearTimeout(timer); off(); resolve(p); };
  const off = api.on('media:proxy', (m) => { if (m.id === id) done(m.proxy); });
  const timer = setTimeout(() => done(null), 120000);
});
async function drawMotion(name, motion) {
  const path = editor.get().path;
  const { media, problems } = await api.motion.render(path, { ...motion, html: TL.fillMotion(motion.html, motion.values), name });
  const ready = proxyOf(media.id); // the preview plays a copy; wait for it so the picture never goes blank
  api.media.makeProxies(path, [media]);
  const proxy = await ready;
  if (editor.get().path !== path) throw new Error('The project was closed.');
  api.media.thumbs(path, [media]);
  return { media: { ...media, name, motion, ...(proxy ? { proxy } : {}) }, problems };
}
const cleanValues = (html, values = {}) => {
  const known = TL.motionFields(html).map((x) => x.name), extra = Object.keys(values).filter((k) => !known.includes(k));
  if (extra.length) throw new Error(`There is no field called ${extra.join(', ')}. The fields are: ${known.join(', ') || 'none'}.`);
  return values;
};
export async function makeMotion({ name, template, html, values, start = clock.get().t, duration, trackId }) {
  const t = template ? motionTemplate(template) : null;
  if (template && !t) throw new Error(`There is no template called "${template}".`);
  const page = html || t?.html;
  if (!page) throw new Error('Give a template or a page.');
  const { width, height, fps } = P().settings;
  const { media, problems } = await drawMotion(name || t.name, { html: page, values: cleanValues(page, values), width, height, fps, duration: duration || t?.duration || 4 });
  const p = P(), s = TL.snap(Math.max(0, start), fps), r = TL.freeTrack(...trackOnTop(p, s, s + media.duration, trackId));
  const clip = { id: TL.uid('c'), trackId: r.trackId, kind: 'video', mediaId: media.id, start: s, in: 0, out: media.duration, speed: 1, volume: 1, opacity: 1, transform: { x: 0, y: 0, scale: 1, rotation: 0 }, keyframes: {}, fadeIn: 0, fadeOut: 0, label: media.name };
  commit({ ...r.project, media: [...r.project.media, media], clips: [...r.project.clips, clip] }, { select: clip.id });
  return { clip, problems };
}
// graphics go over the picture: a free video track above every one in use there, or a new one
function trackOnTop(p, a, b, trackId) {
  const vids = p.tracks.filter((t) => t.kind === 'video'), top = vids.findLastIndex((t) => TL.overlaps(p, t.id, a, b));
  const id = trackId || vids.slice(top + 1).find((t) => !t.locked)?.id;
  if (id) return [p, 'video', a, b, id];
  const track = { id: TL.uid('v'), kind: 'video', name: `${TL.TRACK_NAME.video} ${vids.length + 1}` };
  return [{ ...p, tracks: TL.insertTrack(p.tracks, track) }, 'video', a, b, track.id];
}
export async function editMotion(clipId, { html, values, duration } = {}) {
  const c0 = P().clips.find((c) => c.id === clipId), m0 = c0 && TL.mediaOf(P(), c0.mediaId);
  if (!m0?.motion) throw new Error('That clip is not a motion graphic.');
  const page = html || m0.motion.html, known = new Set(TL.motionFields(page).map((f) => f.name));
  const kept = Object.fromEntries(Object.entries(m0.motion.values || {}).filter(([k]) => known.has(k)));
  const { media, problems } = await drawMotion(m0.name, { ...m0.motion, html: page, values: { ...kept, ...cleanValues(page, values) }, duration: duration || m0.motion.duration });
  const p = P(), c = p.clips.find((x) => x.id === clipId);
  if (!c) throw new Error('That clip was removed while it was being drawn.');
  const whole = Math.abs(c.in) < 0.05 && Math.abs(c.out - m0.duration) < 0.05;
  const room = Math.min(Infinity, ...p.clips.filter((x) => x.trackId === c.trackId && x.start >= TL.clipEnd(c) - 1e-3).map((x) => (x.start - c.start) * (c.speed || 1) + c.in));
  const out = Math.min(whole ? media.duration : Math.min(c.out, media.duration), room);
  const next = TL.updateClip({ ...p, media: [...p.media, media] }, clipId, { mediaId: media.id, out, in: Math.min(c.in, Math.max(0, out - 0.1)) });
  commit({ ...next, media: next.media.filter((m) => m.id !== m0.id || next.clips.some((x) => x.mediaId === m0.id)) });
  return { clip: P().clips.find((x) => x.id === clipId), problems };
}

// ── versions ──
export async function saveVersion(name, auto = false) {
  const s = editor.get();
  if (!s.project || !s.path) return null;
  return api.versions.save(s.path, s.project, { name, auto });
}
// brings an earlier edit back as one change, so undo returns to where you were
export async function restoreVersion(id) {
  const path = editor.get().path, v = TL.migrate(await api.versions.read(path, id));
  if (editor.get().path !== path) return;
  const now = P(), have = new Map(now.media.map((m) => [m.id, m]));
  pause();
  commit({ ...now, settings: v.settings, tracks: v.tracks, clips: v.clips, markers: v.markers, luts: v.luts, media: [...v.media.map((m) => have.get(m.id) || m), ...now.media.filter((m) => !v.media.some((x) => x.id === m.id))] }, { select: null });
  clock.set({ t: Math.min(clock.get().t, TL.projectDuration(P())) });
}
