// Opens CapCut (desktop) drafts as Cutline projects: the reverse of handoff/capcut.cjs. Drafts are only
// read, never changed. Every timeline of a draft becomes its own project file that points at the original
// footage. What Cutline has no equivalent for is counted in the project's import notes, not hidden.
// In a draft, times are microseconds; positions are fractions of half the canvas, y up; keyframe times
// on video and sound are positions in the source file, on photos and text they count from the clip's start.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const { probeAsync } = require('./tools.cjs');

const TEXT_PX = 6.2; // CapCut text size 1, in pixels on a canvas whose short side is 1080 (see handoff/capcut.cjs)
const r4 = (x) => Math.round(x * 1e4) / 1e4;
const sec = (us) => (us || 0) / 1e6;
const defaultRoot = () => path.join(process.env.LOCALAPPDATA || '', 'CapCut', 'User Data', 'Projects', 'com.lveditor.draft');
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
const safeName = (s) => String(s).replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '') || 'Untitled';

// CapCut's presets are its own; these are the nearest of ours, by name
const TRANSITIONS = [
  [/black|dark/i, 'fadeblack'], [/glitch|pixel/i, 'pixelize'], [/swipe right|pull right/i, 'whipright'], [/swipe|whip|woosh/i, 'whipleft'], [/slide left|^left/i, 'slideleft'], [/slide right|^right/i, 'slideright'],
  [/^up$|slide up/i, 'slideup'], [/^down$|slide down|scroll/i, 'slidedown'], [/flash|glare|glow|white/i, 'fadewhite'], [/circle|iris/i, 'circleopen'], [/zoom|pull ?(in|out)|snap/i, 'zoomin'], [/dissolve|mix|fade/i, 'fade'],
];
const LOOKS = [
  [/b&w|\bbw\b|black (and|&) white|mono/i, 'mono'], [/noir|manga/i, 'noir'], [/vivid|rich|enhance|clear|4k/i, 'vivid'], [/teal|green orange|orange/i, 'teal-orange'], [/sunset|tangerine|fiery/i, 'sunset'], [/golden|amber|radiance|summer/i, 'golden'],
  [/film|hollywood|kodak/i, 'film'], [/retro|vintage|vhs|brown/i, 'vintage'], [/moody|somber|dark/i, 'moody'], [/cinema|wong/i, 'cinematic'],
];
const VIDEO_FX = [
  [/blur|losing focus/i, () => ['blur', { amount: 12 }]], [/glow|bloom/i, () => ['glow', { radius: 24 }]], [/\bbw\b/i, () => ['filter', { preset: 'mono' }]], [/vignette|dark cinema/i, () => ['vignette', { amount: 0.5 }]],
  [/grain|noise/i, () => ['grain', { amount: 10 }]], [/glitch|rgb|chroma/i, () => ['rgbsplit', { amount: 10 }]], [/sharpen/i, () => ['sharpen', { amount: 0.8 }]],
];
const pick = (list, name) => list.find(([re]) => re.test(name || ''))?.[1];

function fontOf(file, bold) {
  let n = String(file || '').split(/[\\/]/).pop().replace(/\.[a-z0-9]+$/i, '').replace(/_副本$/, '');
  if (!n || /^(font|en|zh.*|fontl_*)$/i.test(n)) return { font: 'Inter', weight: bold ? 600 : 400 }; // CapCut's own default font; Inter is as wide, so lines break in the same places
  const W = { thin: 100, extralight: 200, light: 300, regular: 400, medium: 500, semibold: 600, bold: 700, extrabold: 800, black: 900 };
  let weight = 0;
  n = n.replace(/[-_ ](Thin|ExtraLight|Light|Regular|Medium|SemiBold|Bold|ExtraBold|Black)(Italic)?$/i, (_, w) => { weight = W[w.toLowerCase()]; return ''; });
  return { font: n.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2'), weight };
}
const hex = (c) => '#' + c.slice(0, 3).map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
// line_max_width 0.82 is what CapCut always writes, and it does not wrap there; a box the user dragged is fixed_width
function textStyle(mats, W = 1080) {
  const m = mats[0];
  const read = (x) => {
    try { const j = JSON.parse(x.content); return { text: j.text || '', styles: j.styles || [] }; } catch { return { text: String(x.content || '').replace(/<[^>]*>/g, '').replace(/^\[|\]$/g, ''), styles: [] }; }
  };
  const parts = mats.map(read), { styles } = parts[0];
  const long = [...styles].sort((a, b) => (b.range[1] - b.range[0]) - (a.range[1] - a.range[0]))[0] || {};
  const colour = (s) => { const c = s?.fill?.content?.solid?.color; return c ? hex(c) : null; };
  const color = colour(long) || (m.text_color || '#FFFFFF').slice(0, 7).toUpperCase();
  let accent = null, body = parts[0].text;
  // *word* is our accent colour: the first colour that differs from the main one
  const hot = styles.filter((s) => { const c = colour(s); if (!c || c === color) return false; accent ??= c; return c === accent; }).sort((a, b) => b.range[0] - a.range[0]);
  body = body.replace(/\*/g, '\u2217');
  for (const s of hot) {
    const seg = body.slice(s.range[0], s.range[1]);
    if (seg.trim() && !seg.includes('\n')) body = body.slice(0, s.range[0]) + seg.replace(/^(\s*)([\s\S]*?)(\s*)$/, '$1*$2*$3') + body.slice(s.range[1]);
  }
  const { font, weight } = fontOf(long.font?.path || m.font_path, long.bold);
  const size = r4((long.size || m.font_size || 10) * TEXT_PX);
  const st = (long.strokes || [])[0], sc = st?.content?.solid?.color;
  const width = st ? st.width : m.border_color && m.border_width ? m.border_width : 0;
  const bg = m.background_style && m.background_color ? m.background_color.slice(0, 7) + Math.round((m.background_alpha ?? 1) * 255).toString(16).padStart(2, '0') : null;
  return {
    content: [body, ...parts.slice(1).map((p) => p.text.replace(/\*/g, '\u2217'))].join('\n'), preset: 'plain', font, size, color, accent: accent || '#FCA311', weight: weight || (long.bold ? 700 : 500),
    stroke: width ? (sc ? hex(sc) : (m.border_color || '#000000').slice(0, 7)) : null, strokeWidth: r4((width * size) / 1.6), bg, shadow: Boolean(m.has_shadow),
    maxWidth: r4(Math.max(0.1, Math.min(1, m.fixed_width > 0 ? m.fixed_width / W : m.line_max_width > 0 && Math.abs(m.line_max_width - 0.82) > 0.001 ? m.line_max_width : 1))), lineHeight: r4(1 + (m.line_spacing ?? 0.02)), align: m.alignment === 0 ? 'left' : m.alignment === 2 ? 'right' : 'center',
  };
}

const kfAt = (ks, t) => {
  if (t <= ks[0].t) return ks[0].v;
  for (let i = 1; i < ks.length; i++) if (t <= ks[i].t) { const a = ks[i - 1], b = ks[i]; return b.t === a.t ? b.v : a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t); }
  return ks[ks.length - 1].v;
};
// the part of a straight-line animation inside [from, to], counted from `from`, played `speed` times as fast
function kfPart(ks, from, to, speed = 1) {
  if (!ks?.length) return null;
  const inside = ks.filter((k) => k.t > from + 1e-3 && k.t < to - 1e-3);
  const out = [{ t: from, v: kfAt(ks, from) }, ...inside, { t: to, v: kfAt(ks, to) }].map((k) => ({ t: r4((k.t - from) / speed), v: r4(k.v), ease: 'linear' }));
  return out.every((k) => k.v === out[0].v) ? out.slice(0, 1) : out;
}

/** One draft timeline as a project. `resolve` turns a path from the draft into { path } on this computer. */
function convertDraft(draft, { name, resolve = (p) => p, now = new Date() } = {}) {
  const notes = new Map();
  const note = (text) => notes.set(text, (notes.get(text) || 0) + 1);
  let n = 0;
  const id = (p) => `${p}_cc${(n++).toString(36)}`;
  const media = [], byKey = new Map();
  const addMedia = (kind, m) => {
    const file = resolve(m.path), key = `${kind}|${file}`;
    if (byKey.has(key)) return byKey.get(key);
    // read from the draft, so nothing has to be opened now; `unprobed` makes the app read the file itself on first open
    const e = { id: id('m'), path: file, name: file.split(/[\\/]/).pop(), kind, duration: kind === 'image' ? 5 : r4(sec(m.duration)), width: m.width || 0, height: m.height || 0, fps: 0, hasAudio: kind === 'audio' || Boolean(m.has_audio), proxy: null, unprobed: true };
    media.push(e); byKey.set(key, e);
    return e;
  };

  // converts one draft (the timeline, or a compound clip inside it) to lanes of clips, on its own canvas
  function lanesOf(d, depth, outer = null) {
    const W = Math.round((d.canvas_config?.width || 1080) / 2) * 2, H = Math.round((d.canvas_config?.height || 1920) / 2) * 2;
    const M = new Map(outer); // a compound clip inside another finds its contents in the outer draft
    for (const [k, v] of Object.entries(d.materials || {})) if (Array.isArray(v)) for (const m of v) if (m && m.id) M.set(m.id, { k, m });
    const lanes = [];
    const fxOf = (refs, on = true) => {
      const v = {}, out = [];
      for (const { k, m } of refs) {
        if (k === 'hsl') note('per-colour (HSL) adjustment left out');
        if (k !== 'effects' || !on) continue;
        if (['lut', 'color_match', 'mix_mode', 'smart_color_adjust', 'color_correct'].includes(m.type)) { if (m.type !== 'lut' || m.name) note({ lut: 'LUT left out: add it again from its .cube file', color_match: 'colour match left out', mix_mode: 'blend mode left out', smart_color_adjust: 'automatic colour left out', color_correct: 'automatic colour left out' }[m.type]); } else if (m.type === 'filter') out.push(...look(m)); else if (Number.isFinite(m.value)) v[m.type] = m.value;
      }
      const p = {
        exposure: (v.brightness || 0) * 0.8 + (v.light_sensation || 0) * 0.5, contrast: (v.contrast || 0) + (v.clear || 0) * 0.3, saturation: v.saturation || 0, temperature: v.temperature || 0, tint: v.tone || 0,
        highlights: (v.highlight || 0) + (v.white || 0) * 0.5, shadows: (v.shadow || 0) + (v.black || 0) * 0.5, fade: Math.max(0, v.fade || 0),
      };
      const params = Object.fromEntries(Object.entries(p).filter(([, x]) => Math.abs(x) > 0.004).map(([a, x]) => [a, r4(Math.max(-1, Math.min(1, x)))]));
      if (Object.keys(params).length) out.unshift({ id: id('fx'), type: 'adjust', on: true, strength: 1, params: { exposure: 0, contrast: 0, highlights: 0, shadows: 0, saturation: 0, vibrance: 0, temperature: 0, tint: 0, fade: 0, ...params } });
      if (v.sharpen > 0.004) out.push({ id: id('fx'), type: 'sharpen', on: true, strength: 1, params: { amount: r4(v.sharpen * 1.5) } });
      if (v.vignetting > 0.004) out.push({ id: id('fx'), type: 'vignette', on: true, strength: 1, params: { amount: r4(Math.min(1, v.vignetting)) } });
      if (v.particle > 0.004) out.push({ id: id('fx'), type: 'grain', on: true, strength: 1, params: { amount: r4(v.particle * 30) } });
      return out;
    };
    const look = (m) => {
      const preset = pick(LOOKS, m.name);
      if (!preset) { note(`filter "${m.name || 'unnamed'}" left out`); return []; }
      note(`filter "${m.name}" replaced with a similar one`);
      return [{ id: id('fx'), type: 'filter', on: true, strength: r4(Math.min(1, m.value ?? 1)), params: { preset } }];
    };

    for (const tr of d.tracks || []) {
      const segs = [...(tr.segments || [])].filter((s) => s.target_timerange).sort((a, b) => a.target_timerange.start - b.target_timerange.start);
      if (!segs.length) continue;
      const kind = { video: 'video', audio: 'audio', text: 'text', filter: 'effect', effect: 'effect', adjust: 'effect' }[tr.type];
      if (!kind) { for (const s of segs) note(tr.type === 'sticker' ? 'sticker left out' : `${tr.type} left out`); continue; }
      const lane = { kind, clips: [], muted: Boolean((tr.attribute || 0) & 1), hidden: Boolean((tr.attribute || 0) & 2), nested: [] };
      let pending = null; // CapCut keeps a transition on the clip before the cut, we keep it on the one after
      for (const s of segs) {
        const { k, m } = M.get(s.material_id) || { k: '?', m: {} };
        const refs = (s.extra_material_refs || []).map((r) => M.get(r)).filter(Boolean);
        const start = sec(s.target_timerange.start), dur = sec(s.target_timerange.duration);
        if (!(dur > 0)) continue;
        const base = { id: id('c'), trackId: '', start: r4(start), in: 0, out: r4(dur), speed: 1, volume: 1, opacity: 1, transform: { x: 0, y: 0, scale: 1, rotation: 0 }, keyframes: {}, fadeIn: 0, fadeOut: 0 };
        const cut = pending && Math.abs(pending.end - start) < 0.05 ? pending.tr : undefined;
        pending = null;

        if (kind === 'effect') {
          let effects = [];
          if (tr.type === 'adjust') effects = fxOf(refs);
          else if (tr.type === 'filter') effects = look(m);
          else { const f = pick(VIDEO_FX, m.name); if (f) { const [type, params] = f(); effects = [{ id: id('fx'), type, on: true, strength: 1, params }]; note(`effect "${m.name}" replaced with a similar one`); } else note(`effect "${m.name || 'unnamed'}" left out`); }
          if (effects.length) lane.clips.push({ ...base, kind: 'effect', label: m.name || 'Adjust', effects });
          continue;
        }

        // speed: the average over a speed curve
        const src = s.source_timerange, sp0 = src && src.duration > 0 ? src.duration / s.target_timerange.duration : 1;
        const still = m.type === 'photo' || m.type === 'gif';
        const speed = kind === 'text' || still ? 1 : Math.abs(sp0 - (s.speed || 1)) < 0.02 ? s.speed || 1 : r4(sp0);
        const inn = kind === 'text' || still ? 0 : sec(src?.start);
        if (refs.some((r) => r.k === 'speeds' && r.m.curve_speed)) note('speed curve flattened to its average speed');
        const c = { ...base, in: r4(inn), out: r4(inn + dur * speed), speed, volume: r4(s.volume ?? 1) };
        const kf = {};
        for (const q of s.common_keyframes || []) {
          const list = (q.keyframe_list || []).filter((x) => Number.isFinite(x.values?.[0])).map((x) => ({ t: (sec(x.time_offset) - inn) / speed, v: x.values[0] })).sort((a, b) => a.t - b.t);
          if (list.length) kf[q.property_type] = list;
        }
        if (kf.KFTypeVolume) { // no volume animation here: keep the loudest level, and a fade where it starts or ends silent
          const ks = kf.KFTypeVolume, top = Math.max(...ks.map((x) => x.v));
          c.volume = r4(top);
          if (kind === 'audio' && top > 0) {
            if (kfAt(ks, 0) < 0.02) c.fadeIn = r4(Math.max(0, Math.min(dur, ks.find((x) => x.v >= top * 0.9)?.t || 0)));
            if (kfAt(ks, dur) < 0.02) c.fadeOut = r4(Math.max(0, Math.min(dur, dur - ([...ks].reverse().find((x) => x.v >= top * 0.9)?.t || dur))));
          }
          note('volume animation simplified');
        }

        const inner = refs.find((r) => r.k === 'drafts')?.m?.draft, open = inner?.tracks && depth < 6;
        if (kind === 'audio') {
          if (open) { lane.nested.push({ clip: c, inner: lanesOf(inner, depth + 1, M), dur, soundOnly: true }); continue; }
          if (!m.path) { note('sound without a file left out'); continue; }
          const f = refs.find((r) => r.k === 'audio_fades')?.m;
          if (f) { c.fadeIn = r4(sec(f.fade_in_duration)); c.fadeOut = r4(sec(f.fade_out_duration)); }
          if (refs.some((r) => r.k === 'audio_effects')) note('voice effect left out');
          if (refs.some((r) => r.k === 'vocal_beautifys')) note('"Enhance voice" left out');
          const e = addMedia('audio', m);
          lane.clips.push({ ...c, kind: 'audio', mediaId: e.id, label: m.name || e.name });
          continue;
        }

        // ── picture and text: position, size, turn, opacity ──
        const cl = s.clip || {}, sc = cl.scale?.x ?? 1;
        const t0 = { x: (cl.transform?.x || 0) * (W / 2), y: -(cl.transform?.y || 0) * (H / 2), scale: sc, rotation: cl.rotation || 0 };
        c.opacity = s.visible === false ? 0 : r4((cl.alpha ?? 1) * (k === 'texts' ? m.global_alpha ?? 1 : 1));
        const keys = { x: kf.KFTypePositionX?.map((q) => ({ t: q.t, v: q.v * (W / 2) })), y: kf.KFTypePositionY?.map((q) => ({ t: q.t, v: -q.v * (H / 2) })), scale: kf.KFTypeScaleX, rotation: kf.KFTypeRotation, opacity: kf.KFTypeAlpha || kf.KFTypeGlobalAlpha };
        for (const r of refs) {
          if (r.k === 'common_mask' || r.k === 'masks') note('mask left out: the whole picture shows');
          if (r.k === 'canvases' && r.m.type === 'canvas_blur') note('blurred background left out');
          if (r.k === 'material_animations') for (const a of r.m.animations || []) {
            if (/^fade in$/i.test(a.name) && a.type === 'in') c.fadeIn = r4(sec(a.duration)); else if (/^fade out$/i.test(a.name) && a.type === 'out') c.fadeOut = r4(sec(a.duration)); else note(k === 'videos' ? 'clip animation left out' : 'text animation left out');
          }
        }
        const finish = () => { c.transform = { x: r4(t0.x), y: r4(t0.y), scale: r4(t0.scale), rotation: r4(t0.rotation) }; for (const [p, ks] of Object.entries(keys)) { const v = kfPart(ks, 0, dur); if (v) c.keyframes[p] = v; } if (cut) c.transition = cut; };

        if (kind === 'text') {
          const texts = k === 'text_templates' ? (m.text_info_resources || []).map((q) => M.get(q.text_material_id)?.m).filter(Boolean) : k === 'texts' ? [m] : [];
          if (!texts.length) { note('text without content left out'); continue; }
          if (k === 'text_templates') note('text template kept as plain text');
          if (refs.some((r) => r.k === 'effects' && r.m.type === 'text_effect' && r.m.effect_id)) note('text effect left out');
          c.text = textStyle(texts, W);
          if (!c.text.content.trim()) continue;
          finish();
          lane.clips.push({ ...c, kind: 'text', label: c.text.content.replace(/\*/g, '').replace(/\s+/g, ' ').slice(0, 60) });
          continue;
        }

        const tn = refs.find((r) => r.k === 'transitions')?.m;
        if (tn) {
          const type = pick(TRANSITIONS, tn.name) || 'fade';
          note(`transition "${tn.name}" replaced with a similar one`);
          pending = { end: start + dur, tr: { type, duration: r4(Math.max(0.1, sec(tn.duration) || 0.4)) } };
        }
        if (cl.flip?.horizontal || cl.flip?.vertical) c.flip = { ...(cl.flip.horizontal ? { h: true } : {}), ...(cl.flip.vertical ? { v: true } : {}) };
        const effects = fxOf(refs, s.enable_adjust !== false), chroma = refs.find((r) => r.k === 'chromas')?.m;
        if (chroma?.color) effects.unshift({ id: id('fx'), type: 'key', on: true, strength: 1, params: keyParams(chroma) });
        if (effects.length) c.effects = effects;

        if (open) { // a compound clip: its contents, in place
          finish();
          if (Object.keys(c.keyframes).length) note('animation of a compound clip left out');
          if (chroma) note('green screen of a compound clip left out');
          if (effects.some((e) => e.type !== 'key')) note('colour of a compound clip left out');
          lane.nested.push({ clip: c, inner: lanesOf(inner, depth + 1, M), dur });
          continue;
        }
        let file = m;
        if (s.reverse) {
          if (m.reverse_path) { file = { ...m, path: m.reverse_path }; note('reversed clip uses CapCut\'s reversed copy'); } else note('reversed clip plays forwards');
        }
        if (!file.path) { note('clip without a file left out'); continue; }
        const e = addMedia(still ? 'image' : 'video', file);
        const q = m.crop, w = m.width, h = m.height;
        if (q && w && h) { // no crop here: the same part of the picture stays in the same place, the rest shows around it
          const x0 = Math.min(q.upper_left_x, q.lower_left_x), x1 = Math.max(q.upper_right_x, q.lower_right_x), y0 = Math.min(q.upper_left_y, q.upper_right_y), y1 = Math.max(q.lower_left_y, q.lower_right_y);
          if ((x0 > 0.002 || y0 > 0.002 || x1 < 0.998 || y1 < 0.998) && x1 > x0 && y1 > y0) {
            const fit = Math.min(W / (w * (x1 - x0)), H / (h * (y1 - y0))), ratio = fit / Math.min(W / w, H / h);
            const dx = (0.5 - (x0 + x1) / 2) * w * fit * (c.flip?.h ? -1 : 1), dy = (0.5 - (y0 + y1) / 2) * h * fit * (c.flip?.v ? -1 : 1);
            const at = (t) => { const S = keys.scale ? kfAt(keys.scale, t) : sc, a = ((keys.rotation ? kfAt(keys.rotation, t) : t0.rotation) * Math.PI) / 180; return [(dx * Math.cos(a) - dy * Math.sin(a)) * S, (dx * Math.sin(a) + dy * Math.cos(a)) * S]; };
            const times = [...new Set([0, dur, ...['x', 'y', 'scale', 'rotation'].flatMap((p) => (keys[p] || []).map((o) => o.t))])].sort((a, b) => a - b);
            const moving = keys.x || keys.y || keys.scale || keys.rotation;
            for (const [p, i] of [['x', 0], ['y', 1]]) { const old = keys[p], b = t0[p]; if (moving) keys[p] = times.map((t) => ({ t, v: (old ? kfAt(old, t) : b) + at(t)[i] })); t0[p] = b + at(0)[i]; }
            t0.scale *= ratio;
            if (keys.scale) keys.scale = keys.scale.map((o) => ({ t: o.t, v: o.v * ratio }));
            note('crop approximated: the cropped-off edges can show');
          }
        }
        finish();
        lane.clips.push({ ...c, kind: 'video', mediaId: e.id, label: m.material_name || e.name });
      }
      lanes.push(lane);
    }
    return { W, H, lanes };
  }

  // compound clips become extra lanes just above the track they were on
  function flatten({ W, H, lanes }) {
    const out = [];
    for (const lane of lanes) {
      const extra = [];
      for (const { clip: p, inner, dur, soundOnly } of lane.nested) {
        const flat = flatten(inner), Wn = flat.W, Hn = flat.H;
        const f = Math.min(W / Wn, H / Hn) * p.transform.scale, a = (p.transform.rotation * Math.PI) / 180;
        const from = p.in, to = p.in + dur * p.speed;
        // the sound taken out of a compound clip: what its sound tracks and its videos can be heard saying
        if (soundOnly) flat.lanes = flat.lanes.filter((L) => L.kind === 'audio' || L.kind === 'video').map((L) => (L.kind === 'audio' ? L : { ...L, kind: 'audio', clips: L.clips.flatMap((c) => { const m = media.find((x) => x.id === c.mediaId); return m?.kind === 'video' && m.hasAudio ? [{ ...c, kind: 'audio', mediaId: addMedia('audio', { path: m.path, duration: m.duration * 1e6, has_audio: true }).id, transform: { x: 0, y: 0, scale: 1, rotation: 0 }, keyframes: {}, effects: undefined, transition: undefined, flip: undefined }] : []; }) }));
        flat.lanes.forEach((L, i) => {
          const clips = [];
          for (const c of L.clips) {
            const d = (c.out - c.in) / c.speed, s = Math.max(c.start, from), e = Math.min(c.start + d, to);
            if (e - s < 0.01 || (c.kind === 'audio' && !(c.volume * p.volume > 0))) continue;
            const q = { ...c, start: r4(p.start + (s - from) / p.speed), in: r4(c.in + (s - c.start) * c.speed), out: r4(c.in + (e - c.start) * c.speed), speed: r4(c.speed * p.speed), opacity: r4(c.opacity * p.opacity), volume: r4(c.volume * p.volume), fadeIn: s > c.start + 1e-3 ? 0 : r4(c.fadeIn / p.speed), fadeOut: e < c.start + d - 1e-3 ? 0 : r4(c.fadeOut / p.speed) };
            if (s > c.start + 1e-3) delete q.transition;
            if (c.kind === 'video' || c.kind === 'text') {
              const m = media.find((x) => x.id === c.mediaId), w = m?.width || Wn, h = m?.height || Hn;
              const k = c.kind === 'text' ? (f * Math.min(Wn, Hn)) / Math.min(W, H) : (Math.min(Wn / w, Hn / h) * f) / Math.min(W / w, H / h);
              const place = (x, y) => [p.transform.x + (x * Math.cos(a) - y * Math.sin(a)) * f, p.transform.y + (x * Math.sin(a) + y * Math.cos(a)) * f];
              const [x, y] = place(c.transform.x, c.transform.y);
              q.transform = { x: r4(x), y: r4(y), scale: r4(c.transform.scale * k), rotation: r4(c.transform.rotation + p.transform.rotation) };
              const ks = {};
              for (const [prop, list] of Object.entries(c.keyframes)) ks[prop] = kfPart(list, s - c.start, e - c.start, p.speed).map((o) => ({ ...o, v: prop === 'scale' ? r4(o.v * k) : prop === 'rotation' ? r4(o.v + p.transform.rotation) : prop === 'opacity' ? r4(o.v * p.opacity) : o.v }));
              if (ks.x || ks.y) {
                const ts = [...new Set([...(ks.x || []), ...(ks.y || [])].map((o) => o.t))].sort((m1, m2) => m1 - m2);
                const pts = ts.map((t) => [t, ...place(ks.x ? kfAt(ks.x, t) : c.transform.x, ks.y ? kfAt(ks.y, t) : c.transform.y)]);
                ks.x = pts.map(([t, v]) => ({ t, v: r4(v), ease: 'linear' })); ks.y = pts.map(([t, , v]) => ({ t, v: r4(v), ease: 'linear' }));
              }
              q.keyframes = ks;
              if (p.flip) note('mirroring of a compound clip left out');
            }
            clips.push(q);
          }
          if (!clips.length) return;
          const free = extra.find((x) => x.i === i && x.kind === L.kind && !clips.some((c) => x.clips.some((o) => o.start < c.start + (c.out - c.in) / c.speed - 1e-3 && o.start + (o.out - o.in) / o.speed > c.start + 1e-3)));
          const muted = lane.muted || L.muted, hidden = lane.hidden || L.hidden;
          if (free && free.muted === muted && free.hidden === hidden) free.clips.push(...clips); else extra.push({ i, kind: L.kind, clips, muted, hidden, compound: true });
        });
        note('compound clip opened up into its parts');
      }
      if (lane.clips.length) out.push(lane);
      out.push(...extra);
    }
    return { W, H, lanes: out };
  }

  const { W, H, lanes } = flatten(lanesOf(draft, 0));
  // bottom to top: pictures, then effects over them, then text; sound last
  const rank = (l) => (l.compound && l.kind !== 'audio' ? 0 : { video: 0, effect: 1, text: 2, audio: 3 }[l.kind]);
  const NAME = { video: 'Video', effect: 'Effects', text: 'Text', audio: 'Audio' }, count = {};
  const tracks = [], clips = [];
  for (const l of lanes.map((l, i) => ({ l, i })).sort((a, b) => rank(a.l) - rank(b.l) || a.i - b.i).map((x) => x.l)) {
    count[l.kind] = (count[l.kind] || 0) + 1;
    const t = { id: `${l.kind[0]}_${count[l.kind]}`, kind: l.kind, name: `${NAME[l.kind]} ${count[l.kind]}`, ...(l.muted ? { muted: true } : {}), ...(l.hidden ? { hidden: true } : {}) };
    tracks.push(t);
    for (const c of l.clips) clips.push({ ...c, trackId: t.id });
  }
  if (!count.video) tracks.unshift({ id: 'v_1', kind: 'video', name: 'Video 1' });
  if (!count.audio) tracks.push({ id: 'a_1', kind: 'audio', name: 'Audio 1' });
  const used = new Set(clips.map((c) => c.mediaId));
  const list = [...notes].map(([text, times]) => (times > 1 ? `${text} (${times} times)` : text));
  return {
    project: {
      version: 2, name: name || 'CapCut draft', createdAt: now.toISOString(), settings: { width: W, height: H, fps: Math.round(draft.fps || 30), background: '#000000', textRef: 'short' },
      media: media.filter((m) => used.has(m.id)), tracks, clips, chat: [], agentMessages: [], view: { pxPerSec: 40, playhead: 0 },
    },
    notes: list,
  };
}

// ── finding files: a draft can name a drive letter or folder the footage has since moved from ──
function fileFinder(draftDir) {
  const seen = new Map(), moved = new Map();
  let roots = null;
  const exists = (p) => { if (!seen.has(p)) seen.set(p, fs.existsSync(p)); return seen.get(p); };
  const drives = () => (roots ??= process.platform === 'win32' ? 'CDEFGHIJKLMNOPQRSTUVWXYZAB'.split('').map((c) => `${c}:\\`).filter((d) => fs.existsSync(d)).flatMap((d) => { let subs = []; try { subs = fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && !/^[$.]|^(windows|program|recovery|system volume)/i.test(e.name)).map((e) => path.join(d, e.name)); } catch { /* not ready */ } return [d, ...subs]; }) : []);
  return (raw, dir = draftDir) => {
    const p = path.normalize(String(raw || '').replace(/^##_draftpath_placeholder_[^#]*##/, () => dir.replace(/\\/g, '/')));
    if (exists(p)) return p;
    for (const [from, to] of moved) if (p.startsWith(from)) { const q = to + p.slice(from.length); if (exists(q)) return q; }
    const parts = p.split(path.sep);
    // the same folders under another drive, or one folder down on it (at least a folder and the file must match)
    for (let i = 1; i < parts.length - 1; i++) for (const r of drives()) {
      const q = path.join(r, ...parts.slice(i));
      if (exists(q)) { moved.set(parts.slice(0, i).join(path.sep) + path.sep, r.endsWith(path.sep) ? r : r + path.sep); return q; }
    }
    return p;
  };
}

// Footage that was sorted into other folders: every file with a wanted name is looked up on the drives (and in the
// usual folders of the home folder), then the one from the most alike place is taken.
const SKIP = /^([$.].*|windows.*|program.*|recovery|system volume.*|perflogs|appdata|node_modules|.*\.cutline-cache)$/i;
const names = (p) => String(p).toLowerCase().split(/[\\/]+/).filter(Boolean);
const subdirs = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && !SKIP.test(e.name)).map((e) => path.join(d, e.name)); } catch { return []; } };
function mediaPlaces() {
  const home = os.homedir(), own = ['Videos', 'Movies', 'Pictures', 'Music', 'Documents', 'Downloads', 'Desktop'].map((n) => path.join(home, n));
  if (process.platform !== 'win32') return own;
  return [...own, ...'CDEFGHIJKLMNOPQRSTUVWXYZAB'.split('').map((c) => `${c}:\\`).filter((d) => fs.existsSync(d)).flatMap(subdirs).filter((d) => !/^[a-z]:\\users$/i.test(d))];
}
async function findByName(wanted, places, signal) {
  const found = new Map(), queue = places.map((d) => [d, 0]);
  const walk = async () => {
    for (let q; !signal?.aborted && (q = queue.pop());) {
      let list = [];
      try { list = await fs.promises.readdir(q[0], { withFileTypes: true }); } catch { /* not ours to read */ }
      for (const e of list) {
        const n = e.name.toLowerCase(), f = path.join(q[0], e.name);
        if (e.isDirectory()) { if (q[1] < 14 && !SKIP.test(e.name)) queue.push([f, q[1] + 1]); } else if (wanted.has(n)) found.set(n, [...(found.get(n) || []), f]);
      }
    }
  };
  for (; queue.length && !signal?.aborted;) await Promise.all(Array.from({ length: 16 }, walk));
  return found;
}
/** The moved copy of `file` among files of the same name, or null when that is a guess. `check(f)` says if f is as long as the clip the draft used. */
async function bestMatch(file, list, check) {
  const want = names(file), folder = want[want.length - 2], dirs = new Set(want.slice(0, -1).filter((n) => !/^[a-z]:$/.test(n)));
  const scored = [...new Set(list)].map((f) => { const n = names(f); return { f, same: n[n.length - 2] === folder, score: new Set(n.slice(0, -1).filter((x) => dirs.has(x))).size }; }).filter((x) => x.same).sort((a, b) => b.score - a.score);
  const good = [];
  for (const [i, x] of scored.entries()) {
    if (good.length && x.score < scored[i - 1].score) break;
    if (await check(x.f)) good.push(x.f);
  }
  if (good.length < 2) return good[0] || null;
  // several copies of one file are as good as each other; different files are not
  return new Set(good.map((f) => fs.statSync(f).size)).size === 1 ? good[0] : null;
}

const mtime = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
function timelinesOf(dir) {
  const main = path.join(dir, 'draft_content.json');
  if (!fs.existsSync(main)) return [];
  let info = null;
  try { info = readJson(path.join(dir, 'Timelines', 'project.json')); } catch { /* a draft with one timeline */ }
  const list = (info?.timelines || []).filter((t) => !t.is_marked_delete).map((t) => {
    const own = path.join(dir, 'Timelines', t.id, 'draft_content.json');
    // CapCut keeps the timeline that is open in the draft's own file as well
    return { id: t.id, name: t.name, file: t.id === info.main_timeline_id && mtime(main) >= mtime(own) ? main : own };
  }).filter((t) => fs.existsSync(t.file));
  if (!list.length) return [{ id: 'main', name: null, file: main, modified: mtime(main) }];
  return list.map((t) => ({ ...t, modified: mtime(t.file) }));
}

// CapCut's chroma key as a Green screen effect. CapCut clears a coloured screen fully even at a low strength (compared with
// finished CapCut exports), so a colour starts where Cutline does too. Black, white and grey go by brightness and keep their strength.
function keyParams(chroma) {
  const color = chroma.color.slice(0, 7), n = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) || 0), hue = Math.max(...n) - Math.min(...n) > 40;
  return { color, amount: r4(Math.max(hue ? 0.7 : 0, chroma.intensity_value ?? 0.2)), smooth: r4(Math.max(hue ? 0.2 : 0, chroma.edge_smooth_value || 0)), spill: r4(chroma.spill_value || 0) };
}

const manifestFile = (out) => path.join(out, 'capcut-import.json');
const readManifest = (out) => { try { return readJson(manifestFile(out)); } catch { return {}; } };
// opening a project saves it too (previews, zoom), so what counts as the person's own work is a change to its timeline
const editMark = (j) => crypto.createHash('sha1').update(JSON.stringify([j.tracks, j.clips])).digest('hex');
function editedSince(e) {
  if (mtime(e.file) <= e.at + 2000) return false;
  try { return !e.mark || editMark(readJson(e.file)) !== e.mark; } catch { return true; }
}

/** The drafts on this computer and how each stands against what was imported before. */
function listDrafts({ root = defaultRoot(), out }) {
  if (!fs.existsSync(root)) return [];
  const man = readManifest(out);
  return fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => {
    const dir = path.join(root, d.name), timelines = timelinesOf(dir).map((t) => {
      const e = man[`${d.name}|${t.id}`], there = e && fs.existsSync(e.file);
      return { id: t.id, name: t.name || d.name, modified: t.modified, file: there ? e.file : null, notes: there ? e.notes : [], missing: there ? e.missing : 0, state: e?.empty && t.modified <= e.source ? 'empty' : !there ? 'new' : t.modified > e.source ? 'changed' : outdated(e) ? 'better' : 'done' };
    });
    const cover = path.join(dir, 'draft_cover.jpg');
    return { name: d.name, dir, cover: fs.existsSync(cover) ? cover : null, modified: Math.max(0, ...timelines.map((t) => t.modified)), timelines };
  }).filter((d) => d.timelines.length).sort((a, b) => b.modified - a.modified);
}

// Imported before green screen came across, or with a weaker one: such a project is made again, unless it was edited here.
// REV goes up when the import of something changes for projects that are already here.
const REV = 2;
const hasKey = (file) => { try { return readJson(file).clips.some((c) => c.effects?.some((x) => x.type === 'key')); } catch { return false; } };
const outdated = (e) => Boolean(e?.file) && e.rev !== REV && ((e.notes || []).some((n) => n.startsWith('chroma key left out')) || hasKey(e.file)) && !editedSince(e);

/** Imports drafts (all of them without `names`). Unchanged ones are skipped, ones edited here since are left alone. */
async function importDrafts({ root = defaultRoot(), out, names: only, places, onProgress, signal }) {
  const man = readManifest(out), want = only && new Set(only);
  const drafts = listDrafts({ root, out }).filter((d) => !want || want.has(d.name));
  const result = { imported: 0, updated: 0, unchanged: 0, kept: [], empty: 0, failed: [], files: [], relinked: 0 };
  const find = fileFinder(root);
  fs.mkdirSync(out, { recursive: true });
  let done = 0;
  for (const d of drafts) {
    if (signal?.aborted) break;
    onProgress?.({ done: done++, total: drafts.length, name: d.name });
    await new Promise((r) => setImmediate(r));
    for (const t of timelinesOf(d.dir)) {
      const key = `${d.name}|${t.id}`, old = man[key], there = old?.file && fs.existsSync(old.file);
      const name = t.name && t.name !== d.name ? `${d.name} - ${t.name}` : d.name;
      if (old && t.modified <= old.source && (there || old.empty) && !(there && outdated(old))) { if (old.empty) result.empty++; else { old.rev = REV; if (!old.mark && !editedSince(old)) old.mark = editMark(readJson(old.file)); result.unchanged++; result.files.push(old.file); } continue; }
      if (there && editedSince(old)) { result.kept.push(name); result.files.push(old.file); continue; }
      try {
        const { project, notes } = convertDraft(readJson(t.file), { name, resolve: (p) => find(p, d.dir) });
        if (!project.clips.length) { man[key] = { empty: true, source: t.modified }; result.empty++; continue; }
        // footage found last time stays found (the same draft gives its files in the same order)
        if (there) { const was = readJson(old.file).media || []; project.media.forEach((m, i) => { const w = was[i]; if (w && !fs.existsSync(m.path) && names(w.path).pop() === names(m.path).pop() && fs.existsSync(w.path)) m.path = w.path; }); }
        const missing = project.media.filter((m) => !fs.existsSync(m.path)).length;
        project.importedFrom = { app: 'capcut', draft: d.dir, timeline: t.id, notes };
        const dir = path.join(out, safeName(d.name));
        fs.mkdirSync(dir, { recursive: true });
        let file = there ? old.file : path.join(dir, `${safeName(name).slice(0, 110)}.cutline`);
        for (let i = 2; !there && fs.existsSync(file); i++) file = path.join(dir, `${safeName(name).slice(0, 110)} (${i}).cutline`);
        fs.writeFileSync(file + '.tmp', JSON.stringify(project));
        fs.renameSync(file + '.tmp', file);
        man[key] = { file, rev: REV, source: t.modified, at: Date.now(), mark: editMark(project), notes, missing, media: project.media.length };
        result[there ? 'updated' : 'imported']++;
        result.files.push(file);
      } catch (e) { result.failed.push({ name, error: String(e.message || e) }); }
    }
    fs.writeFileSync(manifestFile(out), JSON.stringify(man, null, 1));
  }
  if (!signal?.aborted) result.relinked = await relink();
  onProgress?.({ done, total: drafts.length, finished: true });
  return { ...result, cancelled: Boolean(signal?.aborted) };

  // projects with missing files, imported now or earlier, get another look for them
  async function relink() {
    const todo = [], wanted = new Set();
    for (const d of drafts) for (const t of d.timelines) {
      const e = man[`${d.name}|${t.id}`];
      if (!e?.missing || !fs.existsSync(e.file) || editedSince(e)) continue;
      const project = readJson(e.file), lost = project.media.filter((m) => !fs.existsSync(m.path));
      todo.push({ e, project, lost });
      for (const m of lost) wanted.add(names(m.path).pop());
    }
    if (!wanted.size) return 0;
    onProgress?.({ done, total: drafts.length, name: `Looking for ${wanted.size} missing files` });
    const found = await findByName(wanted, places || mediaPlaces(), signal), known = new Map(), length = new Map();
    const lengthOf = async (f) => { if (!length.has(f)) length.set(f, await probeAsync(f).then((x) => x.duration, () => null)); return length.get(f); };
    for (const { e, project, lost } of todo) {
      if (signal?.aborted) break;
      let hits = 0;
      for (const m of lost) {
        if (!known.has(m.path)) known.set(m.path, await bestMatch(m.path, found.get(names(m.path).pop()) || [], async (f) => {
          if (m.kind === 'image') { // a photo has no length: its shape has to be the same, upright or on its side
            const p = await probeAsync(f).catch(() => null), shape = (x) => Math.max(x.width, x.height) / Math.min(x.width, x.height);
            return Boolean(p) && (!m.width || !m.height || Math.abs(shape(p) - shape(m)) < 0.02);
          }
          const n = await lengthOf(f);
          return n !== null && Math.abs(n - m.duration) < 0.25;
        }));
        const f = known.get(m.path);
        if (f) { m.path = f; delete m.relPath; m.proxy = null; m.unprobed = true; hits++; }
      }
      if (!hits) continue;
      fs.writeFileSync(e.file + '.tmp', JSON.stringify(project));
      fs.renameSync(e.file + '.tmp', e.file);
      Object.assign(e, { at: Date.now(), mark: editMark(project), missing: lost.length - hits });

    }
    fs.writeFileSync(manifestFile(out), JSON.stringify(man, null, 1));
    return new Set([...known].filter(([, f]) => f).map(([p]) => p)).size;
  }
}

module.exports = { bestMatch, convertDraft, listDrafts, importDrafts, timelinesOf, fileFinder, defaultRoot };
