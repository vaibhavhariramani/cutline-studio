// Opens a vertical reel made with the older HTML reel editor (editor/project.json + editor.html):
// main clips back to back, captions, pills, big text, sticker images and sound effects.
// Overlay and sound times in that format are source times inside a main clip, so
// timeline time = clip start + (at - clip.in). Positions are canvas pixels, centre at (W/2, H/2).
const fs = require('node:fs');
const path = require('node:path');
const { mediaEntry } = require('./media.cjs');

const VIDEO = /\.(mp4|mov|webm|m4v|mkv)$/i;
const isReel = (dir) => {
  try { const p = JSON.parse(fs.readFileSync(path.join(dir, 'editor', 'project.json'), 'utf8')); return Array.isArray(p.main) && Array.isArray(p.overlays); } catch { return false; }
};

function importReel(dir, { ids }) {
  const ed = path.join(dir, 'editor');
  const P = JSON.parse(fs.readFileSync(path.join(ed, 'project.json'), 'utf8'));
  const W = P.width || 1080, H = P.height || 1920;
  const report = { kind: 'reel', clips: 0, overlays: 0, sounds: 0, extraMedia: 0, missing: [] };
  const media = [], byOld = new Map(), byPath = new Map();
  const add = (file) => {
    if (byPath.has(file)) return byPath.get(file);
    const m = mediaEntry(file, ids.next('m'));
    media.push(m); byPath.set(file, m); return m;
  };
  for (const m of P.media || []) {
    const file = path.resolve(ed, m.path);
    if (!fs.existsSync(file)) { report.missing.push(m.path); continue; }
    try { byOld.set(m.id, add(file)); } catch (e) { report.missing.push(`${m.path} (${e.message})`); }
  }
  const base = (o) => ({ speed: 1, volume: 1, opacity: 1, transform: { x: 0, y: 0, scale: 1, rotation: 0 }, keyframes: {}, fadeIn: 0, fadeOut: 0, ...o });
  const clips = [];
  const tracks = [{ id: 'v_main', kind: 'video', name: 'Main' }];

  // main clips back to back; the old editor zooms by cropping toward y=640, with a slow 2.5% drift
  const startOf = new Map();
  let t = 0;
  for (const c of P.main) {
    const m = byOld.get(c.media); const dur = c.out - c.in;
    startOf.set(c.id, { start: t, in: c.in });
    if (m) {
      const cover = Math.max(W / (m.width || W), H / (m.height || H));
      const z = c.zoom || 1, z1 = z * (c.drift === false ? 1 : 1.025);
      const meme = c.kind === 'meme';
      const s0 = meme ? (W / (m.width || W)) * 1.35 * z / cover : z;
      const kf = !meme && z1 !== z ? { scale: [{ t: 0, v: z, ease: 'linear' }, { t: dur, v: z1, ease: 'linear' }] } : {};
      clips.push(base({ id: ids.next('c'), trackId: 'v_main', kind: m.kind === 'image' ? 'image' : 'video', mediaId: m.id, start: t, in: m.kind === 'image' ? 0 : c.in, out: m.kind === 'image' ? dur : c.out,
        volume: c.volume ?? 1, label: c.label || m.name, transform: { x: 0, y: meme ? -60 : (z - 1) * (H / 2 - 640), scale: s0, rotation: 0 }, keyframes: kf }));
      report.clips++;
    }
    t += dur;
  }
  const timeOf = (clipId, at) => { const s = startOf.get(clipId); return s ? s.start + (at - s.in) : at; };

  // overlays: one track per overlapping layer, captions on top
  const lane = (kind, prefix, name, start, end) => {
    for (const tr of tracks.filter((x) => x.id.startsWith(prefix))) if (!clips.some((c) => c.trackId === tr.id && c.start < end - 1e-6 && c.start + (c.out - c.in) > start + 1e-6)) return tr.id;
    const n = tracks.filter((x) => x.id.startsWith(prefix)).length + 1;
    const id = `${prefix}${n}`; tracks.push({ id, kind, name: `${name} ${n}` }); return id;
  };
  const anim = (o, dur) => {
    const k = o.kind === 'caption' ? 'caption' : (o.anim || 'pop'), s = o.scale || 1, kf = {};
    if (k === 'caption') kf.scale = [{ t: 0, v: 0.75 * s, ease: 'ease' }, { t: Math.min(0.16, dur), v: s, ease: 'linear' }];
    else if (k === 'pop' || k === 'stamp') kf.scale = [{ t: 0, v: (k === 'pop' ? 0.3 : 1.8) * s, ease: 'ease' }, { t: Math.min(0.22, dur), v: s, ease: 'linear' }];
    else if (k === 'drop') kf.y = [{ t: 0, v: o.y - H / 2 - 120, ease: 'ease' }, { t: Math.min(0.25, dur), v: o.y - H / 2, ease: 'linear' }];
    else if (k === 'slide') kf.x = [{ t: 0, v: o.x - W / 2 - 500, ease: 'ease' }, { t: Math.min(0.25, dur), v: o.x - W / 2, ease: 'linear' }];
    return kf;
  };
  const FONT = 'Poppins';
  for (const o of P.overlays) {
    const start = timeOf(o.clip, o.at ?? 0), dur = o.dur || 1;
    const tr = { x: (o.x ?? W / 2) - W / 2, y: (o.y ?? H / 2) - H / 2, scale: o.scale || 1, rotation: o.rot || 0 };
    const common = { start, in: 0, out: dur, transform: tr, keyframes: anim(o, dur), fadeIn: 0.05, fadeOut: 0.1 };
    if (o.kind === 'image') {
      const m = byOld.get(o.media); if (!m) continue;
      const h = o.h || 140; tr.scale = (o.scale || 1) * h / (m.height || h);
      common.keyframes = anim({ ...o, scale: tr.scale }, dur);
      clips.push(base({ id: ids.next('c'), trackId: lane('video', 'v_st', 'Stickers', start, start + dur), kind: 'image', mediaId: m.id, label: m.name, ...common }));
    } else {
      let style;
      if (o.kind === 'caption') {
        const content = [o.pre, o.key && `*${o.key}*`, o.post].filter(Boolean).join('\n');
        style = { content, preset: 'caption', font: FONT, size: 74, color: '#FFFFFF', accent: o.color || '#FF9F1C', weight: 900, stroke: '#000000', strokeWidth: 10, bg: null, shadow: true, maxWidth: 0.92, align: 'center' };
      } else if (o.kind === 'pill') {
        style = { content: o.text || '', preset: 'lower', font: FONT, size: o.size || 56, color: o.fg || '#141418', accent: o.fg || '#141418', weight: o.weight || 900, stroke: null, strokeWidth: 0, bg: o.bg || '#FF9F1C', shadow: true, maxWidth: 0.9, align: 'center' };
      } else {
        style = { content: o.text || '', preset: 'title', font: FONT, size: o.size || 160, color: o.color || '#2EC466', accent: o.color || '#2EC466', weight: 900, stroke: '#001E0A', strokeWidth: 16, bg: null, shadow: true, maxWidth: 0.95, align: 'center' };
      }
      const prefix = o.kind === 'caption' ? 't_cap' : 't_gfx';
      clips.push(base({ id: ids.next('c'), trackId: lane('text', prefix, o.kind === 'caption' ? 'Captions' : 'Graphics', start, start + dur), kind: 'text', label: (style.content || o.kind).replace(/\s+/g, ' ').slice(0, 40), text: style, ...common }));
    }
    report.overlays++;
  }

  // sounds: gain in dB, plus the master gain
  const master = P.master?.gainDb || 0;
  for (const s of P.sounds || []) {
    const m = byOld.get(s.media); if (!m) continue;
    const start = timeOf(s.clip, s.at ?? 0), dur = Math.min(s.dur || m.duration, m.duration - (s.in || 0));
    clips.push(base({ id: ids.next('c'), trackId: lane('audio', 'a_sfx', 'SFX', start, start + dur), kind: 'audio', mediaId: m.id, start, in: s.in || 0, out: (s.in || 0) + dur, volume: Math.min(4, Math.pow(10, ((s.gain || 0) + master) / 20)), label: m.name }));
    report.sounds++;
  }
  if (master) for (const c of clips) if (c.trackId === 'v_main') c.volume = Math.min(4, c.volume * Math.pow(10, master / 20));

  // everything else in the folder goes to the media bin
  for (const sub of ['footage', 'output', 'refrence_video', 'reference_video', 'work/clips', 'work/memeprev']) {
    const d = path.join(dir, sub);
    let es = []; try { es = fs.readdirSync(d); } catch { continue; }
    for (const f of es) if (VIDEO.test(f)) { const p = path.join(d, f); if (!byPath.has(p)) { try { add(p); report.extraMedia++; } catch (e) { report.missing.push(`${sub}/${f} (${e.message})`); } } }
  }

  // visual tracks run bottom to top: main, stickers, graphics, captions; then audio
  const order = (tr) => ({ v_main: 0, v_st: 1, t_gfx: 2, t_cap: 3, a_sfx: 4 })[tr.id.replace(/\d+$/, '')] ?? 5;
  tracks.sort((a, b) => order(a) - order(b) || a.id.localeCompare(b.id, undefined, { numeric: true }));
  return {
    project: {
      version: 1, name: P.name || path.basename(dir), createdAt: new Date().toISOString(),
      settings: { width: W, height: H, fps: P.fps || 30, background: '#000000', textRef: 'short' },
      media, tracks, clips, chat: [], agentMessages: [], view: { pxPerSec: 80, playhead: 0 },
      reel: { dir },
    },
    report,
  };
}

module.exports = { isReel, importReel };
