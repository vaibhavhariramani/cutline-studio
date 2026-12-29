// Effects, filters, LUTs and transitions, shared by the preview (WebGL) and the exporter (ffmpeg).
//
//   clip.effects = [{ id, type, on, strength (0..1), params }]
//   clip.transition = { type, duration }  (into this clip, from the clip that ends where it starts)
//
// Colour effects (Adjust, Filter, LUT, Colour wash) are folded, in order, into one 3D LUT per clip;
// the preview samples it on the GPU and the exporter hands the same table to ffmpeg's lut3d, so
// both show the same colours. Strength mixes each colour effect with the picture it was given.
// Picture effects (blur, RGB split, vignette, …) run after the colour, in list order; their
// strength scales the effect's amount. Sizes are in project pixels.
// Green screen (the 'key' group) makes one colour see-through. It looks at the colours as they were filmed, so it
// always runs first. preview: lib/gl.js; export: keyFilter in electron/export.cjs; both follow keyOf and keyAlpha here.
// Effect clips (on an effect track) apply their effects to everything on the tracks below.

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const lerp = (a, b, s) => a + (b - a) * s;
const sstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const hexToRgb = (h) => { const n = parseInt(String(h || '#ffffff').replace('#', '').padEnd(6, '0').slice(0, 6), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };

// ── colour building blocks (values 0..1, as stored in the file) ──
const map = (c, f) => [f(c[0], 0), f(c[1], 1), f(c[2], 2)];
const sat = (c, s) => { const l = luma(c); return map(c, (x) => l + (x - l) * s); };
const contrast = (c, k) => map(c, (x) => (x - 0.5) * (1 + k) + 0.5);
const sCurve = (c, k) => map(c, (x) => { const y = clamp01(x); return y + k * (y * y * (3 - 2 * y) - y); });
const temp = (c, t) => [c[0] * (1 + 0.16 * t), c[1] * (1 + 0.02 * t), c[2] * (1 - 0.16 * t)];
const tint = (c, t) => [c[0] * (1 + 0.05 * t), c[1] * (1 - 0.1 * t), c[2] * (1 + 0.05 * t)];
const lift = (c, a) => map(c, (x) => x * (1 - a) + a);
const gain = (c, g) => map(c, (x) => x * g);
const gamma = (c, g) => map(c, (x) => Math.pow(clamp01(x), g));
const exposure = (c, e) => map(c, (x) => Math.pow(Math.pow(clamp01(x), 2.2) * Math.pow(2, e), 1 / 2.2));
const bw = (c, k = [0.2126, 0.7152, 0.0722]) => { const l = c[0] * k[0] + c[1] * k[1] + c[2] * k[2]; return [l, l, l]; };
// push shadows toward one colour and highlights toward another (colours 0..1, 0.5 = neutral)
const split = (c, sh, hi, amt) => { const l = clamp01(luma(c)), ws = (1 - l) * (1 - l), wh = l * l; return map(c, (x, i) => x + amt * (ws * (sh[i] - 0.5) + wh * (hi[i] - 0.5))); };
const mixc = (a, b, s) => map(a, (x, i) => lerp(x, b[i], s));
const sepia = (c) => [0.393 * c[0] + 0.769 * c[1] + 0.189 * c[2], 0.349 * c[0] + 0.686 * c[1] + 0.168 * c[2], 0.272 * c[0] + 0.534 * c[1] + 0.131 * c[2]];
const pipe = (...fs) => (c) => fs.reduce((x, f) => f(x), c);

// the Adjust effect
export function adjust(c, p) {
  let x = c;
  if (p.exposure) x = exposure(x, p.exposure);
  if (p.contrast) x = contrast(x, p.contrast * 0.6);
  if (p.highlights || p.shadows) {
    const l = clamp01(luma(x)), wh = sstep(0.35, 1, l), ws = 1 - sstep(0, 0.65, l);
    x = map(x, (v) => v + 0.3 * ((p.highlights || 0) * wh + (p.shadows || 0) * ws));
  }
  if (p.saturation) x = sat(x, 1 + p.saturation);
  if (p.vibrance) { const s = Math.max(...x) - Math.min(...x); x = sat(x, 1 + p.vibrance * (1 - clamp01(s))); }
  if (p.temperature) x = temp(x, p.temperature);
  if (p.tint) x = tint(x, p.tint);
  if (p.fade) x = gain(lift(x, p.fade * 0.14), 1 - p.fade * 0.06);
  return x;
}

// ── the filter library ──
const TEAL = [0.3, 0.52, 0.6], ORANGE = [0.68, 0.53, 0.36];
export const FILTERS = [
  { id: 'vivid', name: 'Vivid', f: pipe((c) => sCurve(c, 0.25), (c) => sat(c, 1.35)) },
  { id: 'teal-orange', name: 'Teal & orange', f: pipe((c) => sCurve(c, 0.3), (c) => split(c, TEAL, ORANGE, 0.55), (c) => sat(c, 1.08)) },
  { id: 'cinematic', name: 'Cinematic', f: pipe((c) => sCurve(c, 0.4), (c) => sat(c, 0.88), (c) => split(c, [0.38, 0.5, 0.58], [0.6, 0.53, 0.44], 0.45), (c) => lift(c, 0.02)) },
  { id: 'golden', name: 'Golden hour', f: pipe((c) => temp(c, 0.55), (c) => split(c, [0.52, 0.47, 0.42], [0.66, 0.56, 0.38], 0.4), (c) => sat(c, 1.12)) },
  { id: 'cool', name: 'Cool', f: pipe((c) => temp(c, -0.5), (c) => tint(c, -0.1), (c) => sCurve(c, 0.12)) },
  { id: 'film', name: 'Film fade', f: pipe((c) => sCurve(c, 0.2), (c) => lift(c, 0.07), (c) => gain(c, 0.96), (c) => sat(c, 0.82), (c) => split(c, [0.46, 0.52, 0.5], [0.58, 0.53, 0.45], 0.3)) },
  { id: 'vintage', name: 'Vintage', f: pipe((c) => mixc(c, sepia(c), 0.35), (c) => lift(c, 0.08), (c) => gain(c, 0.94), (c) => sat(c, 0.8), (c) => temp(c, 0.2)) },
  { id: 'mono', name: 'Black & white', f: (c) => bw(c) },
  { id: 'noir', name: 'Noir', f: pipe((c) => bw(c, [0.35, 0.55, 0.1]), (c) => sCurve(c, 0.8), (c) => contrast(c, 0.15)) },
  { id: 'moody', name: 'Moody', f: pipe((c) => sat(c, 0.7), (c) => sCurve(c, 0.3), (c) => gain(c, 0.92), (c) => split(c, [0.4, 0.55, 0.52], [0.54, 0.52, 0.48], 0.4)) },
  { id: 'bleach', name: 'Bleach bypass', f: pipe((c) => mixc(c, bw(c), 0.55), (c) => sCurve(c, 0.6), (c) => contrast(c, 0.1)) },
  { id: 'sunset', name: 'Sunset', f: pipe((c) => temp(c, 0.45), (c) => tint(c, 0.3), (c) => split(c, [0.5, 0.42, 0.56], [0.7, 0.52, 0.38], 0.45), (c) => sat(c, 1.1)) },
  { id: 'neon', name: 'Neon night', f: pipe((c) => split(c, [0.5, 0.3, 0.75], [0.35, 0.68, 0.72], 0.6), (c) => sat(c, 1.3), (c) => sCurve(c, 0.3)) },
  { id: 'forest', name: 'Forest', f: pipe((c) => [c[0] * 0.96, c[1] * 1.04, c[2] * 0.97], (c) => split(c, [0.42, 0.55, 0.46], [0.6, 0.56, 0.44], 0.35), (c) => sat(c, 1.05)) },
  { id: 'kodak', name: 'Warm film', f: pipe((c) => [c[0] * 1.06, c[1], c[2] * 0.9], (c) => sCurve(c, 0.35), (c) => sat(c, 1.12), (c) => lift(c, 0.02)) },
  { id: 'night', name: 'Blue night', f: pipe((c) => exposure(c, -0.5), (c) => temp(c, -0.7), (c) => sat(c, 0.75)) },
  { id: 'faded', name: 'Pastel', f: pipe((c) => lift(c, 0.12), (c) => sat(c, 0.75), (c) => gamma(c, 0.92)) },
  { id: 'punch', name: 'Punchy', f: pipe((c) => sCurve(c, 0.55), (c) => sat(c, 1.25)) },
];
export const filterById = (id) => FILTERS.find((f) => f.id === id) || FILTERS[0];

// ── effect types ──
export const EFFECTS = {
  filter: { name: 'Filter', group: 'colour', icon: '◑', params: [{ k: 'preset', type: 'filter', def: 'teal-orange' }] },
  adjust: {
    name: 'Adjust', group: 'colour', icon: '◐', params: [
      { k: 'exposure', label: 'Exposure', min: -2, max: 2, step: 0.05, def: 0 },
      { k: 'contrast', label: 'Contrast', min: -1, max: 1, step: 0.01, def: 0 },
      { k: 'highlights', label: 'Highlights', min: -1, max: 1, step: 0.01, def: 0 },
      { k: 'shadows', label: 'Shadows', min: -1, max: 1, step: 0.01, def: 0 },
      { k: 'saturation', label: 'Saturation', min: -1, max: 1, step: 0.01, def: 0 },
      { k: 'vibrance', label: 'Vibrance', min: -1, max: 1, step: 0.01, def: 0 },
      { k: 'temperature', label: 'Temperature', min: -1, max: 1, step: 0.01, def: 0 },
      { k: 'tint', label: 'Tint', min: -1, max: 1, step: 0.01, def: 0 },
      { k: 'fade', label: 'Fade', min: 0, max: 1, step: 0.01, def: 0 },
    ],
  },
  lut: { name: 'LUT', group: 'colour', icon: '▦', params: [{ k: 'lut', type: 'lut', def: null }] },
  wash: { name: 'Colour wash', group: 'colour', icon: '■', strength: 0.5, params: [{ k: 'color', type: 'color', def: '#ffffff' }] },
  blur: { name: 'Blur', group: 'picture', icon: '◌', params: [{ k: 'amount', label: 'Radius', min: 0, max: 100, step: 0.5, def: 12, unit: 'px' }] },
  motionblur: { name: 'Motion blur', group: 'picture', icon: '≋', params: [{ k: 'amount', label: 'Length', min: 0, max: 150, step: 0.5, def: 30, unit: 'px' }, { k: 'dir', label: 'Direction', type: 'select', options: [['h', 'Horizontal'], ['v', 'Vertical']], def: 'h' }] },
  rgbsplit: { name: 'RGB split', group: 'picture', icon: '▤', params: [{ k: 'amount', label: 'Offset', min: 0, max: 60, step: 1, def: 10, unit: 'px' }] },
  vignette: { name: 'Vignette', group: 'picture', icon: '◎', params: [{ k: 'amount', label: 'Amount', min: 0, max: 1, step: 0.01, def: 0.5 }] },
  grain: { name: 'Film grain', group: 'picture', icon: '░', params: [{ k: 'amount', label: 'Amount', min: 0, max: 50, step: 0.5, def: 8 }] },
  sharpen: { name: 'Sharpen', group: 'picture', icon: '◆', params: [{ k: 'amount', label: 'Amount', min: 0, max: 3, step: 0.05, def: 0.6 }] },
  glow: { name: 'Glow', group: 'picture', icon: '✺', strength: 0.5, params: [{ k: 'radius', label: 'Radius', min: 2, max: 80, step: 1, def: 24, unit: 'px' }] },
};
EFFECTS.key = {
  name: 'Green screen', group: 'key', icon: '▣', params: [
    { k: 'color', label: 'Colour to remove', type: 'color', def: '#00ff00' },
    { k: 'amount', label: 'Amount', min: 0, max: 1, step: 0.01, def: 0.4 },
    { k: 'smooth', label: 'Soft edge', min: 0, max: 1, step: 0.01, def: 0.2 },
    { k: 'spill', label: 'Remove colour cast', min: 0, max: 1, step: 0.01, def: 0.5 },
  ],
};
export const EFFECT_TYPES = Object.keys(EFFECTS);

let n = 0;
const fid = () => `fx_${Date.now().toString(36)}${(n++).toString(36)}`;
export function newEffect(type, { strength, params = {}, on = true } = {}) {
  const def = EFFECTS[type];
  if (!def) throw new Error(`unknown effect type "${type}" (one of ${EFFECT_TYPES.join(', ')})`);
  const p = {};
  for (const q of def.params) p[q.k] = q.def;
  return { id: fid(), type, on, strength: strength ?? def.strength ?? 1, params: { ...p, ...params } };
}
export function effectLabel(e, project) {
  const def = EFFECTS[e.type];
  if (!def) return e.type;
  if (e.type === 'filter') return filterById(e.params?.preset).name;
  if (e.type === 'lut') return project?.luts?.find((l) => l.id === e.params?.lut)?.name || 'LUT';
  return def.name;
}
const isOn = (e) => e && e.on !== false && EFFECTS[e.type] && (e.strength ?? 1) > 0;

// ── LUTs ──
export function parseCube(text) {
  let size = 0; const vals = [];
  let dmin = [0, 0, 0], dmax = [1, 1, 1];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line[0] === '#') continue;
    const parts = line.split(/\s+/);
    const k = parts[0].toUpperCase();
    if (k === 'LUT_3D_SIZE') size = Number(parts[1]);
    else if (k === 'DOMAIN_MIN') dmin = parts.slice(1, 4).map(Number);
    else if (k === 'DOMAIN_MAX') dmax = parts.slice(1, 4).map(Number);
    else if (k === 'LUT_1D_SIZE') throw new Error('1D LUTs are not supported; use a 3D .cube LUT.');
    else if (/^[-+.\d]/.test(parts[0]) && parts.length >= 3) vals.push(Number(parts[0]), Number(parts[1]), Number(parts[2]));
  }
  if (!size || vals.length < size * size * size * 3) throw new Error('Not a 3D .cube LUT (LUT_3D_SIZE and its table were not found).');
  const data = new Float32Array(vals.slice(0, size * size * size * 3));
  if (dmin.some((v) => v !== 0) || dmax.some((v) => v !== 1)) for (let i = 0; i < data.length; i++) data[i] = (data[i] - dmin[i % 3]) / (dmax[i % 3] - dmin[i % 3]);
  return { size, data };
}
export function toCube({ size, data }, title = 'Cutline Studio') {
  const out = [`TITLE "${title}"`, `LUT_3D_SIZE ${size}`, 'DOMAIN_MIN 0 0 0', 'DOMAIN_MAX 1 1 1'];
  for (let i = 0; i < data.length; i += 3) out.push(`${data[i].toFixed(6)} ${data[i + 1].toFixed(6)} ${data[i + 2].toFixed(6)}`);
  return out.join('\n') + '\n';
}
// trilinear sample of a LUT (red changes fastest in the table, as in .cube files)
export function sampleLut({ size: N, data }, c) {
  const f = c.map((v) => clamp01(v) * (N - 1));
  const i0 = f.map((v) => Math.min(N - 2, Math.floor(v))), t = f.map((v, k) => v - i0[k]);
  const at = (r, g, b, ch) => data[((b * N + g) * N + r) * 3 + ch];
  const out = [0, 0, 0];
  for (let ch = 0; ch < 3; ch++) {
    let v = 0;
    for (let dz = 0; dz < 2; dz++) for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const w = (dx ? t[0] : 1 - t[0]) * (dy ? t[1] : 1 - t[1]) * (dz ? t[2] : 1 - t[2]);
      v += w * at(i0[0] + dx, i0[1] + dy, i0[2] + dz, ch);
    }
    out[ch] = v;
  }
  return out;
}

// the colour part of an effect list as one function, or null when there is none
export function colourFn(effects, lutData = {}) {
  const ops = [];
  for (const e of effects || []) {
    if (!isOn(e) || EFFECTS[e.type].group !== 'colour') continue;
    const s = Math.min(1, e.strength ?? 1), p = e.params || {};
    let f = null;
    if (e.type === 'adjust') f = (c) => adjust(c, p);
    else if (e.type === 'filter') f = filterById(p.preset).f;
    else if (e.type === 'lut') { const L = lutData[p.lut]; if (L) f = (c) => sampleLut(L, c); }
    else if (e.type === 'wash') { const w = hexToRgb(p.color); f = () => w; }
    if (f) ops.push([f, s]);
  }
  if (!ops.length) return null;
  return (c0) => { let c = c0; for (const [f, s] of ops) { const o = f(c); c = map(c, (x, i) => clamp01(lerp(x, o[i], s))); } return c; };
}
export const colourKey = (effects) => JSON.stringify((effects || []).filter((e) => isOn(e) && EFFECTS[e.type].group === 'colour').map((e) => [e.type, e.strength, e.params]));
export function buildLut(effects, lutData, N = 33) {
  const f = colourFn(effects, lutData);
  if (!f) return null;
  const data = new Float32Array(N * N * N * 3);
  let i = 0;
  for (let b = 0; b < N; b++) for (let g = 0; g < N; g++) for (let r = 0; r < N; r++) {
    const o = f([r / (N - 1), g / (N - 1), b / (N - 1)]);
    data[i++] = o[0]; data[i++] = o[1]; data[i++] = o[2];
  }
  return { size: N, data };
}
// which user LUTs an effect list needs
export const lutIdsOf = (effects) => (effects || []).filter((e) => isOn(e) && e.type === 'lut' && e.params?.lut).map((e) => e.params.lut);

// the picture part, with strength applied: [{ type, amount, dir?, radius?, mix? }]
export function pictureFx(effects) {
  const out = [];
  for (const e of effects || []) {
    if (!isOn(e) || EFFECTS[e.type].group !== 'picture') continue;
    const s = e.strength ?? 1, p = e.params || {};
    if (e.type === 'glow') { if (p.radius > 0) out.push({ type: 'glow', radius: p.radius, mix: Math.min(1, s) }); continue; }
    const amount = (p.amount ?? EFFECTS[e.type].params[0].def) * s;
    if (amount <= 0) continue;
    out.push({ type: e.type, amount, dir: p.dir || 'h' });
  }
  return out;
}
// the clip's green screen as numbers, or null. A strong colour is told apart by its hue and saturation only (distance in
// the UV plane, so shadows on the screen go too); black, white and grey have none, so those go by plain RGB distance.
const uvOf = (c) => [-0.168736 * c[0] - 0.331264 * c[1] + 0.5 * c[2], 0.5 * c[0] - 0.418688 * c[1] - 0.081312 * c[2]];
export function keyOf(effects) {
  const e = (effects || []).find((x) => isOn(x) && x.type === 'key');
  if (!e) return null;
  const p = e.params || {}, q = (k) => clamp01(p[k] ?? EFFECTS.key.params.find((x) => x.k === k).def);
  const rgb = hexToRgb(p.color || '#00ff00'), uv = uvOf(rgb), far = Math.hypot(...uv) / Math.SQRT2, hue = far > 0.09;
  // for a hue the reach stops short of grey, so neutral colours and skin always stay
  const sim = hue ? far * (0.16 + 0.68 * q('amount')) : 0.03 + 0.4 * q('amount');
  return { mode: hue ? 'hue' : 'rgb', rgb, uv, sim, blend: (hue ? far : 0.4) * (0.02 + 0.3 * q('smooth')), spill: hue && rgb[0] < Math.max(rgb[1], rgb[2]) ? q('spill') : 0, spillOf: rgb[1] >= rgb[2] ? 'green' : 'blue' };
}
// how much of a colour stays, 0 to 1
export function keyAlpha(k, c) {
  const d = k.mode === 'hue' ? Math.hypot(...uvOf(c).map((x, i) => x - k.uv[i])) / Math.SQRT2 : Math.hypot(...c.map((x, i) => x - k.rgb[i])) / Math.sqrt(3);
  return clamp01((d - k.sim) / k.blend);
}
export const hasFx = (effects) => (effects || []).some(isOn);

// ── transitions (the same set and maths as ffmpeg's xfade, so preview and export agree) ──
export const TRANSITIONS = [
  { id: 'fade', name: 'Cross dissolve', def: 0.5 },
  { id: 'fadeblack', name: 'Dip to black', def: 0.6 },
  { id: 'fadewhite', name: 'Flash', def: 0.4 },
  { id: 'whipleft', name: 'Whip left', xf: 'slideleft', whip: true, def: 0.3 },
  { id: 'whipright', name: 'Whip right', xf: 'slideright', whip: true, def: 0.3 },
  { id: 'slideleft', name: 'Push left', def: 0.4 },
  { id: 'slideright', name: 'Push right', def: 0.4 },
  { id: 'slideup', name: 'Push up', def: 0.4 },
  { id: 'slidedown', name: 'Push down', def: 0.4 },
  { id: 'zoomin', name: 'Zoom in', def: 0.5 },
  { id: 'wipeleft', name: 'Wipe left', def: 0.4 },
  { id: 'wiperight', name: 'Wipe right', def: 0.4 },
  { id: 'wipeup', name: 'Wipe up', def: 0.4 },
  { id: 'wipedown', name: 'Wipe down', def: 0.4 },
  { id: 'smoothleft', name: 'Soft wipe left', def: 0.5 },
  { id: 'smoothright', name: 'Soft wipe right', def: 0.5 },
  { id: 'circleopen', name: 'Circle open', def: 0.6 },
  { id: 'circleclose', name: 'Circle close', def: 0.6 },
  { id: 'radial', name: 'Clock wipe', def: 0.6 },
  { id: 'horzopen', name: 'Open horizontally', def: 0.5 },
  { id: 'vertopen', name: 'Open vertically', def: 0.5 },
  { id: 'diagtl', name: 'Diagonal', def: 0.5 },
  { id: 'dissolve', name: 'Pixel dissolve', def: 0.5 },
  { id: 'pixelize', name: 'Pixelate', def: 0.6 },
];
TRANSITIONS.forEach((t, i) => { t.code = i; t.xf = t.xf || t.id; });
export const transitionById = (id) => TRANSITIONS.find((t) => t.id === id);
// whip: a horizontal smear across the middle of the move; the same steps in preview and export
export function whipSigma(f) { return f >= 0.25 && f < 0.75 ? 1 : f >= 0.1 && f < 0.9 ? 0.4 : 0; }
export const WHIP_SIGMA = 40; // project pixels on a 1080-pixel short side
