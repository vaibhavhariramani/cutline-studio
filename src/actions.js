// Editor commands used by the menus, the keyboard, the panels and the assistant.
import { editor, clock, commit, quiet, toast } from './store.js';
import * as TL from './shared/timeline.js';
import { renderText } from './lib/textRender.js';
import { pause } from './playback.js';
import { snapshot } from './components/Preview.jsx';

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

export function setProject({ path, project }, report) {
  clock.set({ t: project.view?.playhead || 0, playing: false });
  editor.set({ project, path, past: [], future: [], selection: null, dirty: false, modal: null });
  const need = project.media.filter((m) => !m.missing && !m.proxy);
  if (need.length) api.media.makeProxies(path, need);
  const missing = project.media.filter((m) => m.missing);
  if (missing.length) toast(`${missing.length} media file(s) are missing: ${missing.slice(0, 3).map((m) => m.name).join(', ')}`, 'error');
  if (report) editor.set({ modal: { type: 'report', report } });
}

export async function save() {
  const s = editor.get();
  if (!s.project || !s.path) return;
  await api.project.save(s.path, { ...s.project, updatedAt: new Date().toISOString(), view: { ...s.project.view, playhead: clock.get().t } });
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
    if (r.render) toast(`Opened the render ${r.render.split(/[\/]/).pop()}${r.others?.length ? ` (${r.others.length} other render(s) found)` : ''}`);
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

// text bitmaps for the exporter
export function textBitmaps(project) {
  const out = {};
  for (const c of project.clips) if (c.kind === 'text') {
    const b = renderText(c.text, TL.textScale(project), project.settings.width);
    out[c.id] = { data: b.url, width: b.width, height: b.height };
  }
  return out;
}
