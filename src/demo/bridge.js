// The editor in a web page: stands in for electron/preload.cjs so the same interface runs in a browser.
// Files stay in this tab. What needs the desktop app (export, the assistant, speech recognition, sending to
// other editors) says so. Built with `npm run build:demo`.
import { findBeats, RATE } from '../../electron/beats.cjs';
import { sampleProject } from './sample.js';

const files = import.meta.glob('./media/*.{webm,mp3}', { eager: true, query: '?url', import: 'default' });
const url = (name) => new URL(files[`./media/${name}`], location.href).href;
const SAMPLE = 'Weekend in the west.cutline';
const saved = new Map([[SAMPLE, sampleProject(url)]]); // projects live as long as the tab
const luts = new Map();

const subs = new Map();
const on = (ch, fn) => { if (!subs.has(ch)) subs.set(ch, new Set()); subs.get(ch).add(fn); return () => subs.get(ch).delete(fn); };
const send = (ch, payload) => subs.get(ch)?.forEach((fn) => fn(payload));
const desktopOnly = (what) => { throw new Error(`${what} in the desktop app. This page is a demo.`); };
let ids = 0;

const pick = (accept, multiple) => new Promise((resolve) => {
  const i = Object.assign(document.createElement('input'), { type: 'file', accept, multiple });
  i.onchange = () => resolve([...i.files]);
  i.oncancel = () => resolve([]);
  i.click();
});
const once = (el, ok, setup) => new Promise((resolve, reject) => { el.addEventListener(ok, () => resolve(el), { once: true }); el.addEventListener('error', () => reject(new Error('This browser cannot play that file.')), { once: true }); setup?.(); });
const video = (src) => { const v = Object.assign(document.createElement('video'), { muted: true, preload: 'auto' }); return once(v, 'loadeddata', () => { v.src = src; }); };
async function frame(v, t, w, h, cv = Object.assign(document.createElement('canvas'), { width: w, height: h }), x = 0) {
  const at = Math.max(0, Math.min((v.duration || 0) - 0.05, t));
  if (Math.abs(v.currentTime - at) > 1e-3) await once(v, 'seeked', () => { v.currentTime = at; });
  cv.getContext('2d').drawImage(v, x, 0, w, h);
  return cv;
}
const blobUrl = (cv, type) => new Promise((r) => cv.toBlob((b) => r(URL.createObjectURL(b)), type, 0.85));
// sound as mono samples at a rate
async function samples(src, rate) {
  const data = await new Promise((resolve, reject) => { const r = new XMLHttpRequest(); r.open('GET', src); r.responseType = 'arraybuffer'; r.onload = () => resolve(r.response); r.onerror = () => reject(new Error('The sound could not be read.')); r.send(); });
  const a = await new OfflineAudioContext(1, 1, rate).decodeAudioData(data);
  const out = new Float32Array(a.length);
  for (let c = 0; c < a.numberOfChannels; c++) { const d = a.getChannelData(c); for (let i = 0; i < d.length; i++) out[i] += d[i] / a.numberOfChannels; }
  return out;
}
async function wave(m, w, h, colour) {
  const x = await samples(m.path, 8000), cv = Object.assign(document.createElement('canvas'), { width: w, height: h }), g = cv.getContext('2d'), n = x.length / w;
  g.fillStyle = colour;
  for (let i = 0; i < w; i++) { let p = 0; for (let j = Math.floor(i * n); j < (i + 1) * n; j++) p = Math.max(p, Math.abs(x[j])); const y = Math.max(1, Math.sqrt(p) * h); g.fillRect(i, (h - y) / 2, 1, y); }
  return blobUrl(cv, 'image/png');
}
async function pictures(m) {
  if (m.kind === 'image') { send('media:thumb', { id: m.id, file: m.path }); return; }
  if (m.kind === 'video') {
    const v = await video(m.path), tiles = Math.max(4, Math.min(40, Math.ceil(m.duration / 2))), tileH = 60, tileW = Math.round((tileH * m.width) / m.height);
    send('media:thumb', { id: m.id, file: await blobUrl(await frame(v, m.duration / 3, 320, Math.round((320 * m.height) / m.width)), 'image/jpeg') });
    const cv = Object.assign(document.createElement('canvas'), { width: tiles * tileW, height: tileH });
    for (let i = 0; i < tiles; i++) await frame(v, ((i + 0.5) / tiles) * m.duration, tileW, tileH, cv, i * tileW);
    send('media:strip', { id: m.id, kind: 'film', file: await blobUrl(cv, 'image/jpeg'), tiles, tileW, tileH, duration: m.duration });
  }
  if (m.kind === 'audio' || m.hasAudio) {
    if (m.kind === 'audio') send('media:thumb', { id: m.id, file: await wave(m, 480, 120, '#5fd39a') });
    send('media:strip', { id: m.id, kind: 'wave', file: await wave(m, Math.min(4000, Math.round(m.duration * 40)), 64, '#d6dbe4'), duration: m.duration });
  }
}
async function entry(file) {
  const path = URL.createObjectURL(file), id = `m_file${++ids}`, kind = file.type.split('/')[0];
  if (kind === 'image') { const im = new Image(); await once(im, 'load', () => { im.src = path; }); return { id, name: file.name, path, kind, duration: 5, width: im.naturalWidth, height: im.naturalHeight, hasAudio: false }; }
  if (kind === 'audio') { const a = new Audio(); await once(a, 'loadedmetadata', () => { a.src = path; }); return { id, name: file.name, path, kind, duration: a.duration, hasAudio: true }; }
  if (kind !== 'video') throw new Error(`${file.name}: not a video, sound or picture`);
  const v = await video(path);
  const hasAudio = await samples(path, 8000).then((x) => x.length > 0, () => false);
  return { id, name: file.name, path, proxy: path, kind, duration: v.duration, width: v.videoWidth, height: v.videoHeight, fps: 30, hasAudio };
}

window.cutline = {
  info: async () => ({ version: 'demo', demo: true, platform: 'web', models: { demo: { label: 'Desktop app only' } } }),
  closeOk() {},
  settings: { get: async () => ({ model: 'demo', effort: 'medium', hasKey: false }), set: async () => ({}), setKey: async () => desktopOnly('The assistant works') },
  project: {
    last: async () => ({ path: SAMPLE, project: structuredClone(saved.get(SAMPLE)) }),
    open: async (p) => { const project = saved.get(p || SAMPLE); return { path: p || SAMPLE, project: structuredClone(project) }; },
    choosePath: async (name) => `${name} ${saved.size}.cutline`,
    save: async (p, project) => { saved.set(p, structuredClone(project)); return {}; },
    recent: async () => [...saved.keys()],
    recentInfo: async () => [...saved].map(([path, j]) => ({ path, name: j.name, modified: Date.now(), clips: j.clips.length, duration: j.clips.reduce((d, c) => Math.max(d, c.start + (c.out - c.in) / (c.speed || 1)), 0), size: `${j.settings.width}×${j.settings.height}`, thumb: j.thumb, thumbAt: 0 })),
    forget: async (p) => { if (p !== SAMPLE) saved.delete(p); },
    thumb: async () => {},
    importPipeline: async () => desktopOnly('Projects on your computer open'),
    openHyperframes: async () => desktopOnly('Projects on your computer open'),
    chooseVideo: async () => null,
  },
  media: {
    import: async () => {
      const media = [], errors = [];
      for (const f of await pick('video/*,audio/*,image/*', true)) { try { media.push(await entry(f)); } catch (e) { errors.push(e.message); } }
      return { media, errors };
    },
    makeProxies: async () => {},
    thumbs: async (_, media) => { for (const m of media) await pictures(m).catch(() => {}); },
    silences: async (file, { from = 0, to, threshold = -35, min = 0.4 } = {}) => {
      const rate = 8000, x = await samples(file, rate), limit = 10 ** (threshold / 20), end = Math.min(x.length, Math.round((to ?? Infinity) * rate)), out = [];
      let open = null;
      for (let i = Math.round(from * rate); i <= end; i++) {
        const quiet = i < end && Math.abs(x[i]) < limit;
        if (quiet && open === null) open = i;
        else if (!quiet && open !== null) { if ((i - open) / rate >= min) out.push({ start: open / rate, end: i / rate }); open = null; }
      }
      return out;
    },
    beats: async (file) => findBeats(await samples(file, RATE)),
    still: async (_, file, t, name) => {
      const v = await video(file), path = await blobUrl(await frame(v, t, v.videoWidth, v.videoHeight), 'image/png');
      return { id: `m_file${++ids}`, name: `${name.replace(/\.[^.]+$/, '')} ${t.toFixed(2)}s.png`, path, kind: 'image', duration: 5, width: v.videoWidth, height: v.videoHeight, hasAudio: false };
    },
    url: (file) => file,
  },
  luts: {
    import: async () => Promise.all((await pick('.cube', true)).map(async (f) => { const path = `lut:${++ids}`; luts.set(path, await f.text()); return { name: f.name.replace(/\.cube$/i, ''), path }; })),
    read: async (f) => luts.get(f),
  },
  captions: {
    engines: async () => ({ whisperCpp: { bin: null, models: [], available: [{ id: 'small', size: '466 MB', note: 'desktop app' }] }, fasterWhisper: { ready: false } }),
    transcribe: async () => desktopOnly('Speech is turned into captions'),
    install: async () => desktopOnly('The speech engine is installed'),
    cancel: async () => {},
    saveSubtitles: async (name, ext, text) => { const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text])), download: `${name}.${ext}` }); a.click(); return a.download; },
  },
  handoff: { available: async () => ({ capcut: true, resolve: true }), start: async () => desktopOnly('Sending to other editors works'), cancel: async () => {}, launch: async () => desktopOnly('Other editors are opened'), installResolveScript: async () => {} },
  exporter: { choose: async () => desktopOnly('Videos are exported'), start: async () => {}, cancel: async () => {} },
  scan: { last: async () => null, start: async () => desktopOnly('The scan works'), cancel: async () => {} },
  shell: { reveal: async () => {}, open: async () => {} },
  agent: { send: async () => desktopOnly('The assistant works'), stop: async () => {}, toolResult() {} },
  on,
};
