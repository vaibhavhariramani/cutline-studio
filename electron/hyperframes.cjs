// Opens a Hyperframes project in the editor. Hyperframes compositions are web pages that the
// Hyperframes renderer turns into video, so what the editor works with is that rendered video:
// trim it, put text, music or other clips around it, export it again. (Changing the animation
// itself means editing the composition and rendering again.)
// The rendered file is looked for inside the project folder, then in nearby exports / renders /
// output folders for a file named after the project.
const fs = require('node:fs');
const path = require('node:path');
const { mediaEntry } = require('./media.cjs');

const VIDEO = /\.(mp4|mov|webm|m4v|mkv)$/i;
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

function listVideos(dir, depth) {
  const out = [];
  const walk = (d, n) => {
    let es = [];
    try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of es) {
      const p = path.join(d, e.name);
      if (e.isFile() && VIDEO.test(e.name) && !/\.part\./i.test(e.name)) out.push(p);
      else if (e.isDirectory() && n > 0 && !/^(node_modules|\.git|assets|\.cache)$/i.test(e.name) && !e.name.endsWith('.cutline-cache')) walk(p, n - 1);
    }
  };
  walk(dir, depth);
  return out;
}

// rendered videos for this project, best guess first
function findRenders(dir) {
  const key = norm(path.basename(dir));
  const found = new Map();
  const add = (f, score) => { try { const st = fs.statSync(f); if (st.size > 10000 && (!found.has(f) || found.get(f).score < score)) found.set(f, { path: f, score, modified: st.mtimeMs, size: st.size }); } catch { /* gone */ } };
  for (const f of listVideos(dir, 3)) add(f, 3);
  // up to three folders up: exports / renders / output folders, files named after the project
  let up = dir;
  for (let i = 0; i < 3; i++) {
    up = path.dirname(up);
    for (const sub of ['exports', 'export', 'renders', 'render', 'output', 'out']) {
      const d = path.join(up, sub);
      if (fs.existsSync(d)) for (const f of listVideos(d, 1)) if (norm(path.basename(f)).includes(key)) add(f, 2 - i * 0.1);
    }
  }
  return [...found.values()].sort((a, b) => b.score - a.score || b.modified - a.modified);
}

function buildProject(dir, file, ids) {
  const m = mediaEntry(file, ids.next('m'));
  const media = [m];
  const base = { speed: 1, volume: 1, opacity: 1, transform: { x: 0, y: 0, scale: 1, rotation: 0 }, keyframes: {}, fadeIn: 0, fadeOut: 0 };
  const clips = [{ ...base, id: ids.next('c'), trackId: 'v_main', kind: 'video', mediaId: m.id, start: 0, in: 0, out: m.duration, label: m.name }];
  // a render without sound: put the project's own sound file under it
  const sfx = ['sfx.wav', 'audio.wav', 'sound.wav', 'music.mp3'].map((f) => path.join(dir, f)).find((f) => fs.existsSync(f));
  if (!m.hasAudio && sfx) {
    const a = mediaEntry(sfx, ids.next('m'));
    media.push(a);
    clips.push({ ...base, id: ids.next('c'), trackId: 'a_1', kind: 'audio', mediaId: a.id, start: 0, in: 0, out: Math.min(a.duration, m.duration), label: a.name });
  }
  return {
    version: 1, name: path.basename(dir), createdAt: new Date().toISOString(),
    settings: { width: m.width || 1920, height: m.height || 1080, fps: Math.round(m.fps * 1000) / 1000 || 30, background: '#000000' },
    media,
    tracks: [{ id: 'v_main', kind: 'video', name: 'Render' }, { id: 't_1', kind: 'text', name: 'Text 1' }, { id: 'a_1', kind: 'audio', name: 'Audio 1' }],
    clips, chat: [], agentMessages: [], view: { pxPerSec: 120, playhead: 0 },
    hyperframes: { dir, render: file },
  };
}

module.exports = { findRenders, buildProject };
