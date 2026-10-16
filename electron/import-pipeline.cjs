// Imports a video made with the talking-head-editor pipeline (or the scripts it grew out of)
// as an editable timeline: the source cut into its kept stretches, every graphic as a clip,
// backgrounds and picture-in-picture as their own layers, zooms as keyframes, captions as text
// clips and the sound effects as audio clips.
// Supported layouts:
//   skill layout:  edit.config.json, edit/cues.resolved.json, renders/, working/cuts.json (frames),
//                  edit/zooms.resolved.json, working/sounds.json, working/segments/*.ass
//   older layout:  animations/hf/cues.resolved.json, animations/renders/, working/cuts.json (seconds),
//                  working/zooms.resolved.json, working/sounds.json, working/segmentsN/*.ass
const path = require('node:path');
const fs = require('node:fs');
const { mediaEntry } = require('./media.cjs');

const J = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, ''));
const first = (...c) => c.find((f) => f && fs.existsSync(f));
const VIDEO = /\.(mp4|mov|mkv|m4v|webm)$/i;

async function importPipeline(dir, { ids }) {
  const P = (...p) => path.join(dir, ...p);
  const warnings = [];
  const cfg = fs.existsSync(P('edit.config.json')) ? J(P('edit.config.json')) : null;
  let src = cfg?.source ? P(cfg.source) : null;
  if (!src) {
    const vids = fs.readdirSync(dir).filter((f) => VIDEO.test(f)).map((f) => P(f)).sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
    src = vids[0];
  }
  if (!src || !fs.existsSync(src)) throw new Error('No source video found in this folder.');
  const resolvedFile = first(P('edit', 'cues.resolved.json'), P('animations', 'hf', 'cues.resolved.json'));
  if (!resolvedFile) throw new Error('This folder has no cues.resolved.json: it does not look like a talking-head-editor project. Use File > Import media instead.');
  const rendersDir = first(P('renders'), P('animations', 'renders'));
  const zoomsFile = first(P('edit', 'zooms.resolved.json'), P('working', 'zooms.resolved.json'));

  const media = [], byPath = new Map();
  const addMedia = (file) => {
    if (byPath.has(file)) return byPath.get(file);
    const m = mediaEntry(file, ids.next('m'));
    media.push(m);
    byPath.set(file, m);
    return m;
  };
  const srcM = addMedia(src);
  const W = srcM.width, H = srcM.height, fps = Math.round(srcM.fps * 1000) / 1000 || 30, k = W / 1920;

  // ── pacing cuts -> kept stretches of the source, laid end to end ──
  const rawCuts = fs.existsSync(P('working', 'cuts.json')) ? J(P('working', 'cuts.json')) : [];
  const cuts = rawCuts.map((c) => (c.fa != null ? { a: c.fa / fps, b: c.fb / fps } : { a: c.a, b: c.b })).sort((x, y) => x.a - y.a);
  const tracks = [
    { id: 'v_main', kind: 'video', name: 'Main video' },
    { id: 'v_bg', kind: 'video', name: 'Insert backgrounds' },
    { id: 'v_pip', kind: 'video', name: 'Picture-in-picture' },
    { id: 'v_ins', kind: 'video', name: 'Inserts' },
  ];
  const clips = [];
  const base = (o) => ({ speed: 1, volume: 1, opacity: 1, transform: { x: 0, y: 0, scale: 1, rotation: 0 }, keyframes: {}, fadeIn: 0, fadeOut: 0, ...o });
  let pos = 0, t = 0;
  const mainClips = [];
  for (const c of [...cuts, { a: srcM.duration, b: srcM.duration }]) {
    if (c.a - pos > 0.01) {
      const clip = base({ id: ids.next('c'), trackId: 'v_main', kind: 'video', mediaId: srcM.id, start: t, in: pos, out: c.a, label: srcM.name });
      clips.push(clip); mainClips.push(clip);
      t += c.a - pos;
    }
    pos = c.b;
  }

  // ── graphics ──
  const cues = J(resolvedFile).sort((a, b) => a.start - b.start);
  const lanes = { full: [], over: [] };
  const laneFor = (layer, s, e) => {
    const L = lanes[layer];
    let i = L.findIndex((end) => end <= s + 1e-3);
    if (i < 0) { i = L.length; L.push(0); }
    L[i] = e;
    return i;
  };
  let missing = 0;
  for (const c of cues) {
    const mov = rendersDir && P(path.relative(dir, rendersDir), `${c.id}.mov`);
    if (!mov || !fs.existsSync(mov)) { missing++; continue; }
    if (c.layer === 'full') {
      (c.slides || []).forEach((sl, n) => {
        const bg = P(path.relative(dir, rendersDir), `bg_${c.id}_${n}.mp4`);
        if (!fs.existsSync(bg)) { warnings.push(`background ${n + 1} of "${c.id}" was never rendered; skipped`); return; }
        const m = addMedia(bg);
        const dur = Math.min(sl.end - sl.start, m.duration || sl.end - sl.start);
        clips.push(base({ id: ids.next('c'), trackId: 'v_bg', kind: 'video', mediaId: m.id, start: sl.start, in: 0, out: dur, volume: 0, label: `${c.id} background`, fadeIn: n === 0 ? 0.2 : 0, fadeOut: n === c.slides.length - 1 ? 0.2 : 0 }));
      });
      if (c.pip) { // the talking head in a box: the matching stretches of the main video, scaled down
        const [x, y, w, h] = c.pip;
        const parts = mainClips.filter((mc) => mc.start < c.end && mc.start + (mc.out - mc.in) > c.start);
        parts.forEach((mc, n) => {
          const s = Math.max(c.start, mc.start), e = Math.min(c.end, mc.start + (mc.out - mc.in));
          clips.push(base({ id: ids.next('c'), trackId: 'v_pip', kind: 'video', mediaId: srcM.id, start: s, in: mc.in + (s - mc.start), out: mc.in + (e - mc.start), volume: 0, label: `${c.id} picture-in-picture`,
            transform: { x: (x + w / 2 - 960) * k, y: (y + h / 2 - 540) * k, scale: w / 1920, rotation: 0 }, fadeIn: n === 0 ? 0.2 : 0, fadeOut: n === parts.length - 1 ? 0.2 : 0 }));
        });
      }
    }
    const m = addMedia(mov);
    const lane = laneFor(c.layer === 'full' ? 'full' : 'over', c.start, c.end);
    const trackId = c.layer === 'full' ? (lane ? `v_ins${lane + 1}` : 'v_ins') : `v_gfx${lane + 1}`;
    if (!tracks.some((tr) => tr.id === trackId)) tracks.push({ id: trackId, kind: 'video', name: c.layer === 'full' ? `Inserts ${lane + 1}` : `Graphics ${lane + 1}` });
    clips.push(base({ id: ids.next('c'), trackId, kind: 'video', mediaId: m.id, start: c.start, in: 0, out: Math.min(c.end - c.start, m.duration || c.end - c.start), volume: 0, label: `${c.id}: ${c.label || c.type}` }));
  }
  if (missing) warnings.push(`${missing} graphic(s) had no rendered clip and were skipped`);
  // graphics above inserts, in lane order
  const order = (id) => (id === 'v_main' ? 0 : id === 'v_bg' ? 1 : id === 'v_pip' ? 2 : id.startsWith('v_ins') ? 3 + Number(id.slice(5) || 1) / 100 : 4 + Number(id.slice(5)) / 100);
  tracks.sort((a, b) => order(a.id) - order(b.id));

  // ── zooms -> hold keyframes on the main video (the anchor 30% from the top becomes a y shift) ──
  const anchorY = cfg?.zoom?.anchor?.[1] ?? 0.3;
  const zooms = zoomsFile ? J(zoomsFile) : [];
  for (const mc of mainClips) {
    const d = mc.out - mc.in;
    const hits = zooms.filter((z) => z.start < mc.start + d && z.end > mc.start).sort((a, b) => a.start - b.start);
    if (!hits.length) continue;
    const sc = [{ t: 0, v: 1, ease: 'hold' }], yy = [{ t: 0, v: 0, ease: 'hold' }];
    for (const z of hits) {
      const a = Math.max(0, z.start - mc.start), b = Math.min(d, z.end - mc.start);
      const set = (arr, tt, v) => { const i = arr.findIndex((q) => Math.abs(q.t - tt) < 1e-3); if (i >= 0) arr[i] = { t: tt, v, ease: 'hold' }; else arr.push({ t: tt, v, ease: 'hold' }); };
      set(sc, +a.toFixed(3), z.z); set(yy, +a.toFixed(3), (z.z - 1) * H * (0.5 - anchorY));
      if (b < d - 1e-3) { set(sc, +b.toFixed(3), 1); set(yy, +b.toFixed(3), 0); }
    }
    mc.keyframes = { scale: sc.sort((p, q) => p.t - q.t), y: yy.sort((p, q) => p.t - q.t) };
  }

  // ── captions, read back from the subtitle scripts the assembly burned in ──
  const segDirs = ['segments', ...fs.readdirSync(P('working')).filter((f) => /^segments\d+$/.test(f)).sort((a, b) => Number(b.slice(8)) - Number(a.slice(8)))].map((d) => P('working', d));
  const segDir = segDirs.find((d) => fs.existsSync(d) && fs.readdirSync(d).some((f) => /^seg_.*\.ass$/.test(f) && !/_test\.ass$/.test(f)));
  const captions = [];
  let capStyle = null;
  if (segDir) {
    const unitFrames = Boolean(cfg); // the skill names segments by frame number, the older scripts by second
    const ts = (s) => { const [h, m, x] = s.split(':'); return +h * 3600 + +m * 60 + parseFloat(x); };
    const assColor = (s) => { const m = /&H([0-9A-F]{2})?([0-9A-F]{2})([0-9A-F]{2})([0-9A-F]{2})&?/i.exec(s); return m ? `#${m[4]}${m[3]}${m[2]}`.toUpperCase() : null; };
    for (const f of fs.readdirSync(segDir).filter((x) => /^seg_[\d.]+_(\d+|end)\.ass$/.test(x))) {
      const [, a] = /^seg_([\d.]+)_/.exec(f);
      const off = unitFrames ? Number(a) / fps : Number(a);
      for (const line of fs.readFileSync(path.join(segDir, f), 'utf8').split(/\r?\n/)) {
        if (line.startsWith('Style:') && !capStyle) { const s = line.slice(6).split(','); capStyle = { size: Number(s[2]), color: assColor(s[3]), stroke: assColor(s[5]) }; }
        if (!line.startsWith('Dialogue:')) continue;
        const parts = line.slice(9).split(',');
        const s0 = ts(parts[1].trim()), e0 = ts(parts[2].trim());
        let text = parts.slice(9).join(','), hot = false, out = '', accent = null;
        // colour switches mark the highlighted words: turn them into *word*
        text.replace(/\{([^}]*)\}|([^{]+)/g, (_, tag, plain) => {
          if (tag) { const m = /\\c(&H[0-9A-F]+&)/i.exec(tag); if (m) { const col = assColor(m[1]); if (capStyle && col !== capStyle.color) { hot = true; accent ??= col; out += '*'; } else if (hot) { hot = false; out += '*'; } } }
          else out += plain;
          return '';
        });
        out = out.replace(/\*\s*\*/g, ' ').replace(/\s+/g, ' ').trim();
        if (capStyle && accent) capStyle.accent ??= accent;
        captions.push({ s: off + s0, e: off + e0, text: out });
      }
    }
  } else warnings.push('no burned-in caption scripts found (the video was never assembled?): no captions imported');
  captions.sort((a, b) => a.s - b.s);
  const seen = new Set();
  const capClips = [];
  for (const c of captions) {
    const key = `${c.s.toFixed(2)}|${c.text}`;
    if (seen.has(key) || c.e - c.s < 0.05) continue;
    seen.add(key);
    capClips.push(c);
  }
  // join a caption split across a segment boundary
  for (let i = capClips.length - 1; i > 0; i--) if (capClips[i].text === capClips[i - 1].text && Math.abs(capClips[i].s - capClips[i - 1].e) < 0.02) { capClips[i - 1].e = capClips[i].e; capClips.splice(i, 1); }
  if (capClips.length) tracks.push({ id: 't_cap', kind: 'text', name: 'Captions' });
  for (const c of capClips) {
    clips.push(base({ id: ids.next('c'), trackId: 't_cap', kind: 'text', start: c.s, in: 0, out: c.e - c.s, label: c.text.replace(/\*/g, ''),
      transform: { x: 0, y: 0.4 * H, scale: 1, rotation: 0 },
      text: { content: c.text, preset: 'caption', font: 'Segoe UI', size: capStyle?.size || 78, color: capStyle?.color || '#F5F1E8', accent: capStyle?.accent || '#FCA311', weight: 800, stroke: capStyle?.stroke || '#14213D', strokeWidth: 10, bg: null, shadow: true, maxWidth: 0.8, align: 'center' } }));
  }

  // ── sound effects ──
  const soundsFile = P('working', 'sounds.json');
  if (fs.existsSync(soundsFile)) {
    const plan = J(soundsFile);
    const sfxDir = P('assets', 'sfx');
    const supplied = fs.existsSync(path.join(sfxDir, 'supplied')) ? fs.readdirSync(path.join(sfxDir, 'supplied')) : [];
    const ALIAS = { pop: /pop/i, bell: /bell/i, chaching: /cha-?ching|cash/i, cash: /cha-?ching|cash/i };
    const samples = cfg?.sound?.samples || {};
    const fileFor = (fx) => {
      if (samples[fx]) { const w = path.join(sfxDir, `_${path.basename(samples[fx]).replace(/\.[^.]+$/, '')}.wav`); if (fs.existsSync(w)) return w; }
      const sup = ALIAS[fx] && (supplied.find((f) => ALIAS[fx].test(f) && /\.wav$/i.test(f)) || supplied.find((f) => ALIAS[fx].test(f)));
      if (sup && !cfg) return path.join(sfxDir, 'supplied', sup);
      const own = path.join(sfxDir, `${fx}.wav`);
      return fs.existsSync(own) ? own : null;
    };
    const audioLanes = [];
    let skipped = 0;
    for (const s of plan.sounds) {
      const f = fileFor(s.fx);
      if (!f) { skipped++; continue; }
      const m = addMedia(f);
      const dur = Math.min(m.duration || 1, 3);
      let lane = audioLanes.findIndex((end) => end <= s.t + 1e-3);
      if (lane < 0) { lane = audioLanes.length; audioLanes.push(0); }
      audioLanes[lane] = s.t + dur;
      clips.push(base({ id: ids.next('c'), trackId: `a_sfx${lane + 1}`, kind: 'audio', mediaId: m.id, start: s.t, in: 0, out: dur, volume: Math.round(10 ** ((s.gain || 0) / 20) * 100) / 100, label: s.fx }));
    }
    audioLanes.forEach((_, i) => tracks.push({ id: `a_sfx${i + 1}`, kind: 'audio', name: `Sound effects ${i + 1}` }));
    if (skipped) warnings.push(`${skipped} sound effect(s) had no file and were skipped`);
    if (plan.spans?.length) warnings.push(`${plan.spans.length} ticking-clock span(s) were not imported (add a sound clip if you want them)`);
    warnings.push('sound-effect levels are approximate: the original mix normalised some supplied sounds differently');
  }
  if (!clips.some((c) => c.kind === 'audio')) tracks.push({ id: 'a_1', kind: 'audio', name: 'Audio 1' });

  const used = new Set(clips.map((c) => c.mediaId));
  return {
    project: {
      version: 1, name: path.basename(dir), createdAt: new Date().toISOString(),
      settings: { width: W, height: H, fps, background: '#000000' },
      media: media.filter((m) => used.has(m.id)), tracks, clips, chat: [], agentMessages: [],
      view: { pxPerSec: 40, playhead: 0 },
      importedFrom: dir,
    },
    report: { clips: clips.length, graphics: cues.length - missing, captions: capClips.length, sounds: clips.filter((c) => c.kind === 'audio').length, cuts: cuts.length, zooms: zooms.length, warnings },
  };
}

module.exports = { importPipeline };
