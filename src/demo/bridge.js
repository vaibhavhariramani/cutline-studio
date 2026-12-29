// The editor in a web page: stands in for electron/preload.cjs so the same interface runs in a browser.
// Files stay in this tab. What needs the desktop app (export, the full assistant, speech recognition,
// motion graphics, sending to other editors) says so. Built with `npm run build:demo`.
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

// ── a scripted assistant: a few requests, carried out with the editor's real tools, so the way of working can be
// tried without an account. Anything else gets an honest answer.
const waiting = new Map();
let stopped = false;
const say = (delta) => send('agent:event', { type: 'text', delta });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function tool(name, input = {}) {
  if (stopped) throw new Error('Stopped.');
  send('agent:event', { type: 'tool', name, input });
  await wait(500);
  const id = ++ids;
  return new Promise((resolve, reject) => { waiting.set(id, { resolve, reject }); send('agent:tool-call', { id, name, input }); });
}
const SCRIPT = [
  [/pause|silence|gap/i, async () => { const r = await tool('remove_silences', { min_silence: 0.35 }); say(r.removed ? `I cut ${r.removed} pauses, ${r.seconds.toFixed(1)} seconds in all. The captions and the pictures moved with the voice, and the music plays on.` : 'I found no pauses left to cut.'); }],
  [/zoom/i, async (text) => {
    const word = /["“']([^"”']+)["”']/.exec(text)?.[1] || 'lighthouse', p = await tool('get_project'), found = await tool('search_text', { query: word }), hit = found.matches.find((m) => m.track === 'cap') || found.matches[0];
    if (!hit) { say(`Nobody says "${word}" in this film.`); return; }
    await tool('punch_in', { start: hit.start, end: Math.min(p.duration, hit.end + 1.2), scale: 1.18, focus_y: 0.45, ease: 'smooth' });
    say(`The picture now eases in to 118% when "${word}" is said, at ${hit.start.toFixed(1)} s, and back out after.`);
  }],
  [/title|text/i, async () => {
    const p = await tool('get_project'), start = Math.max(0, p.duration - 3.4);
    const r = await tool('list_clips', { kind: 'text', from: start });
    if (r.clips.length) await tool('delete_clips', { clip_ids: r.clips.map((c) => c.id) });
    const t = await tool('add_text', { text: 'See you *out there*', start, duration: 3, preset: 'title', y: -90, size: 96, accent: '#5fd0d6' });
    say(`There is a new end title at ${t.added.start.toFixed(1)} s. Double-check the words: you can retype them in the Inspector.`);
  }],
  [/beat|music/i, async () => { const l = await tool('list_clips', { kind: 'audio' }), song = l.clips.find((c) => /song|music/i.test(c.media)); const r = await tool('find_beats', { clip_id: song.id }); say(`I marked ${r.beats} beats at about ${Math.round(r.bpm)} beats a minute. Clips snap to the marks when you move or trim them.`); }],
];
const agent = {
  send: async (history, text) => {
    stopped = false;
    const step = SCRIPT.find(([re]) => re.test(text.split('\n\nPointing at:')[0]));
    await wait(400);
    if (step) await step[1](text); else say('I am a short script in this browser demo, so I only know a few requests: cut the pauses, zoom in on a word, add an end title, mark the beats. In the desktop app the assistant takes any request.');
    return history;
  },
  stop: async () => { stopped = true; },
  toolResult: (id, r, error) => { const w = waiting.get(id); waiting.delete(id); if (error) w?.reject(new Error(error)); else w?.resolve(r); },
};
const versions = new Map();
// the app's own fonts as text, for a preview frame that can load nothing itself
const fontText = new Map();
async function motionFonts(html) {
  const out = [];
  for (const sheet of document.styleSheets) for (const r of sheet.cssRules) {
    if (!(r instanceof CSSFontFaceRule)) continue;
    const family = r.style.getPropertyValue('font-family').replace(/["']/g, ''), src = /url\("?([^")]+\.woff2)"?\)/.exec(r.cssText)?.[1];
    if (!src || !html.toLowerCase().includes(family.toLowerCase()) || !/latin-\d/.test(src)) continue;
    const at = new URL(src, sheet.href || location.href).href;
    if (!fontText.has(at)) fontText.set(at, await fetch(at).then((x) => x.blob()).then((b) => new Promise((ok) => { const f = new FileReader(); f.onload = () => ok(f.result); f.readAsDataURL(b); })));
    out.push(`@font-face{font-family:"${family}";font-weight:${r.style.getPropertyValue('font-weight')};font-style:${r.style.getPropertyValue('font-style') || 'normal'};src:url(${fontText.get(at)}) format("woff2")}`);
  }
  return out.join('');
}

window.cutline = {
  info: async () => ({ version: 'demo', demo: true, platform: 'web', models: { demo: { label: 'Desktop app only' } } }),
  closeOk() {},
  settings: { get: async () => ({ model: 'demo', effort: 'medium', hasKey: true }), set: async () => ({}), setKey: async () => desktopOnly('The assistant works') },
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
  watch: { open: async () => desktopOnly('Projects play from this page'), make: async () => ({}), cancel: async () => {} },
  capcut: { list: async () => ({ found: false, drafts: [] }), import: async () => desktopOnly('Importing from CapCut works'), cancel: async () => {} },
  scan: { last: async () => null, start: async () => desktopOnly('The scan works'), cancel: async () => {} },
  shell: { reveal: async () => {}, open: async () => {} },
  agent,
  agents: { get: async () => ({ on: false }), set: async () => desktopOnly('Other agents connect') },
  versions: {
    list: async (p) => (versions.get(p) || []).map(({ project, ...v }) => v),
    save: async (p, project, { name, auto = false }) => { const v = { id: `v${++ids}`, at: Date.now(), auto, name, clips: project.clips.length, project: structuredClone(project) }; versions.set(p, [v, ...(versions.get(p) || [])]); return v; },
    read: async (p, id) => structuredClone(versions.get(p).find((v) => v.id === id).project),
    remove: async (p, id) => { versions.set(p, versions.get(p).filter((v) => v.id !== id)); },
  },
  motion: { render: async () => desktopOnly('Motion graphics are drawn'), fonts: motionFonts },
  on,
};
