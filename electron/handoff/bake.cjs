// "Bake": renders a clip's colour and picture effects (its own, and those of effect clips above
// it) into a new file, so another editor that cannot do these effects shows the same picture.
// The file covers the clip's source range plus a second of handle on each side (for trims and
// transitions); speed, position, scale and the like stay as editable settings, not baked.
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { run } = require('../tools.cjs');
const { fxChain, escPath, encoderArgs } = require('../export.cjs');

const n4 = (x) => (Math.round(x * 1e4) / 1e4).toFixed(4);
const even = (x) => Math.max(2, Math.round(x / 2) * 2);
const clipDur = (c) => Math.max(0, (c.out - c.in) / (c.speed || 1));
const safe = (s) => String(s || 'clip').replace(/[^\w .()-]+/g, '').trim().slice(0, 40) || 'clip';

// which effect clips change this clip: on effect tracks above its track, overlapping it in time
function effectClipsOver(project, c) {
  const order = new Map(project.tracks.map((t, i) => [t.id, i]));
  const mine = order.get(c.trackId);
  return project.clips.filter((f) => {
    const t = project.tracks.find((x) => x.id === f.trackId);
    return f.kind === 'effect' && t && !t.hidden && order.get(f.trackId) > mine && f.start < c.start + clipDur(c) && f.start + clipDur(f) > c.start;
  });
}

// does this clip need baking (and what goes into it)
function bakePlan(project, c, plan, lutFiles) {
  const own = { lut: lutFiles[c.id], fx: plan.fx?.[c.id] || [] };
  const over = effectClipsOver(project, c).map((f) => ({ f, lut: lutFiles[f.id], fx: plan.fx?.[f.id] || [] })).filter((x) => x.lut || x.fx.length);
  return { own, over, needed: Boolean(own.lut || own.fx.length || over.length) };
}

async function bakeClip({ project, c, m, plan, lutFiles, outDir, handle = 1, signal, onProgress }) {
  const bp = bakePlan(project, c, plan, lutFiles);
  if (!bp.needed) return null;
  fs.mkdirSync(outDir, { recursive: true });
  const S = project.settings, sp = c.speed || 1;
  // project pixels -> source pixels: the clip is fitted into the canvas, then scaled
  const ar = (m.width || 16) / (m.height || 9);
  const fitW = S.width / S.height > ar ? S.height * ar : S.width;
  const kSrc = (m.width || fitW) / fitW;
  const kCanvas = kSrc / Math.max(0.05, c.transform?.scale ?? 1);
  const cap = Math.min(1, 3840 / Math.max(m.width || 1, m.height || 1));
  const W = even((m.width || 1920) * cap), H = even((m.height || 1080) * cap);
  const own = fxChain(bp.own.fx, kSrc * cap, { alpha: m.alpha });
  const lut = (f) => `lut3d=file=${escPath(f)}:interp=trilinear`;

  if (m.kind === 'image') {
    const out = path.join(outDir, `${safe(c.label || m.name)} ${c.id.slice(-6)}.png`);
    const chain = [`scale=${W}:${H}`, 'format=rgba', bp.own.lut && lut(bp.own.lut), ...own, 'format=rgba'].filter(Boolean).join(',');
    await run(['-i', m.path, '-frames:v', '1', '-vf', chain, out], { signal });
    return { path: out, kind: 'image', width: W, height: H, inOffset: 0, duration: m.duration, hasAudio: false };
  }

  const maxT = Math.max(0.05, m.duration || 0);
  const s0 = Math.max(0, c.in - handle * sp), s1 = Math.min(maxT, c.out + handle * sp);
  // a moment on the timeline, on the clock of the baked file
  const u = (t) => c.in - s0 + (t - c.start) * sp;
  const parts = [`[0:v]scale=${W}:${H}:flags=bicubic`];
  if (bp.own.lut) parts.push(lut(bp.own.lut));
  parts.push(...own);
  let g = parts.join(',') + '[b0];\n';
  let last = 'b0', i = 0;
  for (const { f, lut: fl, fx } of bp.over) {
    const a = Math.max(0, u(f.start)), b = Math.min(s1 - s0, u(f.start + clipDur(f)));
    if (!(b > a)) continue;
    const on = `between(t,${n4(a)},${n4(b)})`;
    const chain = [fl && `${lut(fl)}:enable='${on}'`, ...fxChain(fx, kCanvas * cap, { enable: on, alpha: m.alpha })].filter(Boolean).join(',');
    const op = f.opacity ?? 1, fades = f.fadeIn > 0 || f.fadeOut > 0;
    i++;
    if (op >= 0.999 && !fades) g += `[${last}]${chain},format=yuv420p[b${i}];\n`;
    else {
      const fs0 = u(f.start), fe = u(f.start + clipDur(f));
      let x = `[${last}]split[x${i}a][x${i}b];\n[x${i}b]${chain},format=rgba`;
      if (op < 0.999) x += `,colorchannelmixer=aa=${n4(op)}`;
      if (f.fadeIn > 0) x += `,fade=t=in:st=${n4(fs0)}:d=${n4(f.fadeIn * sp)}:alpha=1`;
      if (f.fadeOut > 0) x += `,fade=t=out:st=${n4(fe - f.fadeOut * sp)}:d=${n4(f.fadeOut * sp)}:alpha=1`;
      g += `${x}[x${i}c];\n[x${i}a][x${i}c]overlay=enable='${on}',format=yuv420p[b${i}];\n`;
    }
    last = `b${i}`;
  }
  g += `[${last}]format=yuv420p[vout]`;
  // the same recipe (source, range, filters) gives the same file: reuse it when sending again
  let st = { size: 0, mtimeMs: 0 };
  try { st = fs.statSync(m.path); } catch { /* checked by the caller */ }
  const key = crypto.createHash('sha1').update(`${m.path}|${st.size}|${st.mtimeMs}|${s0}|${s1}|${W}x${H}|${g}|${bp.own.lut ? fs.readFileSync(bp.own.lut, 'utf8').length : 0}`).digest('hex').slice(0, 8);
  const out = path.join(outDir, `${safe(c.label || m.name)} ${key}.mp4`);
  const result = { path: out, kind: 'video', width: W, height: H, inOffset: s0, duration: s1 - s0, hasAudio: m.hasAudio, fps: m.fps };
  if (fs.existsSync(out) && fs.statSync(out).size > 1000) return result;
  const gf = out + '.graph';
  fs.writeFileSync(gf, g);
  const audio = m.hasAudio ? ['-map', '0:a:0?', '-c:a', 'aac', '-b:a', '256k'] : ['-an'];
  try {
    await run(['-ss', n4(s0), '-t', n4(s1 - s0), '-i', m.path, '-filter_complex_script', gf, '-map', '[vout]', ...audio, ...encoderArgs('high'), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out + '.part.mp4'], { signal, onProgress: (sec) => onProgress?.(sec / Math.max(0.1, s1 - s0)) });
    fs.renameSync(out + '.part.mp4', out); // only a finished file counts as baked
  } finally { fs.rmSync(gf, { force: true }); fs.rmSync(out + '.part.mp4', { force: true }); }
  return result;
}

module.exports = { bakeClip, bakePlan, effectClipsOver };
