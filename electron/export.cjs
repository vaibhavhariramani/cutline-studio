// Exports the timeline with ffmpeg, from the original media (never the preview proxies).
// The picture is made in chunks of about ten seconds, each a fresh ffmpeg run, so only the clips
// visible in that chunk are open at once; the chunks are joined without re-encoding. Every clip
// that overlaps a chunk is read from the right point of its source, so a chunk can start anywhere
// (but never inside a transition). Keyframes become per-frame ffmpeg expressions (scale, position,
// rotation) or, for opacity, a list of per-frame commands. The sound is mixed in one pass over the whole timeline.
//
// Effects: the editor sends each clip's colour effects as one .cube LUT (lutFiles) and its picture
// effects with their strength applied (plan.fx); effect clips filter everything below them;
// transitions (plan.windows) are ffmpeg's xfade between the two clips drawn on transparent
// frames, the same formulas the preview uses.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { ffmpeg, run } = require('./tools.cjs');

const n4 = (x) => (Math.round(x * 1e4) / 1e4).toFixed(4);
const even = (x) => Math.max(2, Math.round(x / 2) * 2);
const clipDur = (c) => Math.max(0, (c.out - c.in) / (c.speed || 1));

// a keyframe track as an ffmpeg expression of t (seconds of the stream); off = clip start on that clock
function expr(clip, prop, base, off, scale = 1) {
  const ks = clip.keyframes?.[prop];
  if (!ks || !ks.length) return { e: n4(base * scale), animated: false };
  const v = (x) => n4(x * scale);
  const T = (x) => n4(x + off);
  let e = v(ks[ks.length - 1].v);
  for (let i = ks.length - 2; i >= 0; i--) {
    const a = ks[i], b = ks[i + 1];
    const u = `((t-${T(a.t)})/${n4(Math.max(1e-4, b.t - a.t))})`;
    const curve = a.ease === 'hold' ? '0' : a.ease === 'ease' ? `(${u}*${u}*(3-2*${u}))` : u;
    e = `if(lt(t,${T(b.t)}),${v(a.v)}+(${v(b.v - a.v)})*${curve},${e})`;
  }
  return { e: `if(lt(t,${T(ks[0].t)}),${v(ks[0].v)},${e})`, animated: true };
}
// a keyframe track's value at local time tl (the same curves as the preview's valueAt)
function keyValue(ks, tl) {
  if (tl <= ks[0].t) return ks[0].v;
  for (let i = 0; i < ks.length - 1; i++) {
    const a = ks[i], b = ks[i + 1];
    if (tl >= a.t && tl < b.t) {
      const u = (tl - a.t) / (b.t - a.t);
      return a.v + (b.v - a.v) * (a.ease === 'hold' ? 0 : a.ease === 'ease' ? u * u * (3 - 2 * u) : u);
    }
  }
  return ks[ks.length - 1].v;
}
// how opaque a clip is at local time tl: its opacity (or keyframes) times its fades, as in the preview
function opacityAt(c, tl) {
  const d = clipDur(c), t = Math.max(0, Math.min(d, tl)), ks = c.keyframes?.opacity;
  let v = ks?.length ? keyValue(ks, t) : c.opacity ?? 1;
  if (c.fadeIn > 0 && t < c.fadeIn) v *= t / c.fadeIn;
  if (c.fadeOut > 0 && t > d - c.fadeOut) v *= (d - t) / c.fadeOut;
  return Math.max(0, Math.min(1, v));
}
// The same as a filter on the clip's alpha, '' when it is simply opaque. ffmpeg has no per-frame expression
// for this, so a changing value becomes a command for every frame where it changes. (ffmpeg's own fade filter
// cannot start before the picture does, which happens when a chunk begins in the middle of a fade.)
// off = clip start on the stream's clock; [t0, t1) = the part of that clock being drawn.
let ops = 0;
function opacityFilter(c, off, t0, t1, fps) {
  const first = n4(opacityAt(c, t0 - off)), cmds = [];
  let last = first;
  // ffmpeg 6.0 (the macOS build) knows a filter written as filter@id by its id alone, other versions by the
  // whole name. A command for a name that isn't there is ignored, so each one is sent to both.
  const id = `op${ops++}`, name = `colorchannelmixer@${id}`;
  for (let f = 1; f <= Math.ceil((t1 - t0) * fps); f++) {
    const t = t0 + f / fps, v = n4(opacityAt(c, t - off));
    if (v !== last) { cmds.push(`${n4(t - 0.5 / fps)} ${name} aa ${v},${id} aa ${v}`); last = v; }
  }
  if (!cmds.length) return Number(first) > 0.999 ? '' : `colorchannelmixer=aa=${first}`;
  return `sendcmd=c='${cmds.join(';')}',${name}=aa=${first}`;
}
// a file path as a filter option inside a filtergraph: escaped once for the option parser
// (\ ' :) and again for the graph parser (\ ' [ ] , ;), so names like "It's" work
const escPath = (p) => p.replace(/\\/g, '/').replace(/[\\':]/g, (c) => `\\${c}`).replace(/[\\'[\],;]/g, (c) => `\\${c}`);

function encoderArgs(quality) {
  const crf = { high: 17, standard: 20, small: 26 }[quality] ?? 20;
  const nv = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=s=256x256:d=0.1', '-c:v', 'h264_nvenc', '-f', 'null', '-'], { windowsHide: true }).status === 0;
  return nv ? ['-c:v', 'h264_nvenc', '-preset', 'p6', '-rc', 'vbr', '-cq', String(crf + 1), '-b:v', '0', '-profile:v', 'high']
    : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf)];
}

// picture effects as ffmpeg filters; k = output pixels per project pixel. alpha: the stream has
// transparency to keep (vignette would drop it, so the alpha goes round it).
let lbl = 0;
function fxChain(fx, k, { enable, alpha } = {}) {
  const en = enable ? `:enable='${enable}'` : '';
  const out = [];
  for (const e of fx || []) {
    const a = e.amount * k;
    if (e.type === 'blur') out.push(`gblur=sigma=${n4(a)}${en}`);
    else if (e.type === 'motionblur') out.push(e.dir === 'v' ? `gblur=sigma=0:sigmaV=${n4(a)}${en}` : `gblur=sigma=${n4(a)}:sigmaV=0${en}`);
    else if (e.type === 'rgbsplit') { const px = Math.round(a); if (px) out.push(`rgbashift=rh=${-px}:bh=${px}:edge=smear${en}`); }
    else if (e.type === 'vignette') {
      const v = `vignette=angle=${n4((e.amount * Math.PI) / 2)}${en}`;
      if (alpha) { const i = lbl++; out.push(`split[vg${i}a][vg${i}b];[vg${i}b]alphaextract[vg${i}c];[vg${i}a]${v}[vg${i}d];[vg${i}d][vg${i}c]alphamerge`); } else out.push(v);
    } else if (e.type === 'grain') out.push(`noise=alls=${Math.max(1, Math.round(e.amount))}:allf=t${en}`);
    else if (e.type === 'sharpen') out.push(`unsharp=5:5:${n4(Math.min(5, e.amount))}:5:5:0${en}`);
    else if (e.type === 'glow') { const i = lbl++; out.push(`split[gl${i}a][gl${i}b];[gl${i}b]gblur=sigma=${n4(e.radius * k)}[gl${i}c];[gl${i}a][gl${i}c]blend=all_mode=screen:all_opacity=${n4(e.mix)}:c3_mode=normal:c3_opacity=1${en}`); }
  }
  return out;
}

// green screen (keyOf in effects.js) as ffmpeg filters, the same sums as the preview. The key colour is compared in
// full-range BT.601 numbers whatever the file uses. keep: the picture has see-through parts of its own to keep.
function keyFilter(key, { keep } = {}) {
  if (!key) return '';
  const byte = (x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0'), num = (x) => Math.max(0.00001, Math.min(1, x)).toFixed(5);
  let f = key.mode === 'hue'
    ? `scale=out_color_matrix=bt601:out_range=full,format=yuva444p,chromakey=color=0x80${byte(key.uv[0] * 255 + 128)}${byte(key.uv[1] * 255 + 128)}:similarity=${num(key.sim)}:blend=${num(key.blend)}:yuv=1,scale=in_color_matrix=bt601:in_range=full,format=rgba`
    : `colorkey=color=0x${key.rgb.map((x) => byte(x * 255)).join('')}:similarity=${num(key.sim)}:blend=${num(key.blend)},format=rgba`;
  if (key.spill > 0) f += `,despill=type=${key.spillOf}:mix=0.5:expand=0:${key.spillOf}=${n4(-key.spill)}`;
  if (!keep) return `format=rgba,${f}`;
  const i = lbl++;
  return `format=rgba,split[ky${i}a][ky${i}b];[ky${i}a]alphaextract[ky${i}c];[ky${i}b]${f},split[ky${i}d][ky${i}e];[ky${i}d]alphaextract[ky${i}f];[ky${i}c][ky${i}f]blend=all_mode=multiply[ky${i}g];[ky${i}e][ky${i}g]alphamerge`;
}

async function exportProject({ project, textImages, lutFiles = {}, plan = {}, captions = null, out, opts = {}, onProgress, signal }) {
  warned.clear();
  lbl = 0; ops = 0;
  const S = project.settings;
  const W = even(opts.width || S.width), H = even(opts.height || S.height), fps = opts.fps || S.fps;
  const k = W / S.width;
  const media = new Map(project.media.map((m) => [m.id, m]));
  const clips = new Map(project.clips.map((c) => [c.id, c]));
  const tracks = new Map(project.tracks.map((t) => [t.id, t]));
  const total = project.clips.reduce((d, c) => Math.max(d, c.start + clipDur(c)), 0);
  const [A0, B0] = opts.range ? [Math.max(0, opts.range[0]), Math.min(total, opts.range[1])] : [0, total];
  if (!(B0 > A0)) throw new Error('Nothing to export: the timeline is empty.');
  const work = fs.mkdtempSync(path.join(opts.tempDir || path.dirname(out), '.cutline-export-'));
  const totalFrames = Math.round((B0 - A0) * fps);
  const report = (stage, f) => onProgress?.({ stage, fraction: Math.max(0, Math.min(1, f)) });
  const enc = encoderArgs(opts.quality);
  const fxOf = plan.fx || {}, keyOf = plan.key || {};
  const pictureOf = (m) => opts.source?.(m) || m.path; // a quick preview reads the small copies
  const windows = (plan.windows || []).map((w) => ({ ...w, a: w.aId ? clips.get(w.aId) : null, b: clips.get(w.bId) })).filter((w) => w.b && tracks.get(w.trackId) && !tracks.get(w.trackId).hidden);

  const drawable = (c) => {
    const t = tracks.get(c.trackId);
    if (!t || t.kind === 'audio' || t.kind === 'effect' || t.kind === 'caption' || t.hidden || c.kind === 'effect' || c.kind === 'caption') return false;
    return c.kind === 'text' ? Boolean(textImages[c.id]) : Boolean(media.get(c.mediaId)) && media.get(c.mediaId).kind !== 'audio';
  };
  // a clip's own stretch of the timeline, less the transitions it is part of
  const ownRange = (c) => {
    let s = c.start, e = c.start + clipDur(c);
    for (const w of windows) { if (w.b === c) s = Math.max(s, w.t1); if (w.a === c) e = Math.min(e, w.t0); }
    return [s, e];
  };

  try {
    // ── sound: one pass, every clip that makes sound, from its own file ──
    report('Mixing sound', 0);
    const audioClips = project.clips.filter((c) => {
      const t = tracks.get(c.trackId), m = media.get(c.mediaId);
      return t && !t.muted && t.kind !== 'effect' && m && m.hasAudio !== false && (m.kind === 'audio' || m.hasAudio) && (c.volume ?? 1) > 0 && c.start < B0 && c.start + clipDur(c) > A0;
    });
    const audio = path.join(work, 'audio.m4a');
    const parts = [];
    const partFor = (c, i, src, from) => { // src holds the file's sound from `from` seconds on
      const sp = c.speed || 1;
      const s = Math.max(A0, c.start), e = Math.min(B0, c.start + clipDur(c));
      const inn = c.in + (s - c.start) * sp - from, outt = c.in + (e - c.start) * sp - from;
      const tempo = [];
      for (let r = sp; r > 0 && Math.abs(r - 1) > 1e-3;) { const step = Math.max(0.5, Math.min(2, r)); tempo.push(`atempo=${n4(step)}`); r /= step; }
      const fades = [c.fadeIn > 0 && s === c.start ? `afade=t=in:d=${n4(c.fadeIn)}` : '', c.fadeOut > 0 && e === c.start + clipDur(c) ? `afade=t=out:st=${n4(Math.max(0, e - s - c.fadeOut))}:d=${n4(c.fadeOut)}` : ''].filter(Boolean);
      const delay = Math.round((s - A0) * 1000);
      return (`amovie=${escPath(src)}:seek_point=${n4(Math.max(0, inn - 2))},atrim=start=${n4(inn)}:end=${n4(outt)},asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo${tempo.length ? ',' + tempo.join(',') : ''},volume=${n4(c.volume ?? 1)}${fades.length ? ',' + fades.join(',') : ''},adelay=${delay}|${delay}[a${i}]`);
    };
    audioClips.forEach((c, i) => parts.push(partFor(c, i, media.get(c.mediaId).path, 0)));
    const dur = B0 - A0;
    const mixWav = path.join(work, 'mix.wav'), graphFile = path.join(work, 'audio.graph');
    // mix once to a lossless file, then (optionally) two-pass loudness normalisation, then AAC
    const mix = () => {
      const on = parts.flatMap((p, i) => (p ? [i] : []));
      fs.writeFileSync(graphFile, on.length ? on.map((i) => parts[i]).join(';\n') + `;\n${on.map((i) => `[a${i}]`).join('')}amix=inputs=${on.length}:normalize=0:duration=longest,apad=whole_dur=${n4(dur)},atrim=0:${n4(dur)}[aout]` : `anullsrc=r=48000:cl=stereo,atrim=0:${n4(dur)}[aout]`);
      return run(['-filter_complex_script', graphFile, '-map', '[aout]', '-c:a', 'pcm_s24le', '-ar', '48000', mixWav], { signal, onProgress: (sec) => report('Mixing sound', sec / dur) });
    };
    try { await mix(); } catch (err) {
      if (signal?.aborted) throw err;
      // One damaged sound file stops the whole mix. ffmpeg's ordinary reader steps over the damaged parts, so each
      // clip that cannot be read is copied to a clean file first, or left out when nothing in it can be read.
      let mended = 0;
      for (const [i, c] of audioClips.entries()) {
        const one = path.join(work, 'one.graph'), m = media.get(c.mediaId);
        fs.writeFileSync(one, parts[i]);
        try { await run(['-filter_complex_script', one, '-map', `[a${i}]`, '-f', 'null', '-'], { signal }); continue; } catch (e) { if (signal?.aborted) throw e; }
        const wav = path.join(work, `sound${i}.wav`), from = Math.max(0, c.in - 1);
        mended++;
        try {
          await run(['-ss', n4(from), '-t', n4(c.out - from + 1), '-i', m.path, '-vn', '-ac', '2', '-ar', '48000', wav], { signal });
          if (!(fs.statSync(wav).size > 1000)) throw new Error('no sound in it');
          parts[i] = partFor(c, i, wav, from);
        } catch (e) { if (signal?.aborted) throw e; parts[i] = null; warnOnce(`The sound of "${path.basename(m.path)}" could not be read and was left out.`); }
      }
      if (!mended) throw err;
      await mix();
    }
    let af = 'alimiter=limit=0.95:level=disabled';
    if (opts.normalize) {
      const r = spawnSync(ffmpeg, ['-hide_banner', '-nostats', '-i', mixWav, '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json', '-f', 'null', '-'], { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26 });
      const txt = r.stderr || '';
      try {
        const m = JSON.parse(txt.slice(txt.lastIndexOf('{'), txt.lastIndexOf('}') + 1));
        if (Number.isFinite(Number(m.input_i)) && Number(m.input_i) > -70) af = `loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true,${af}`;
      } catch { warnOnce('Loudness could not be measured; the sound was left at its own level.'); }
    }
    await run(['-i', mixWav, '-af', af, '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', audio], { signal });

    // ── captions: the editor drew each distinct caption picture once (same renderer as the preview);
    // here they become one transparent video per caption track, laid over the picture in track order ──
    const captionFile = new Map();
    if (captions?.layers?.length) {
      const blank = path.join(work, 'cap-blank.png');
      fs.writeFileSync(blank, Buffer.from(captions.blank));
      for (const [li, layer] of captions.layers.entries()) {
        report('Preparing captions', li / captions.layers.length);
        const dir = path.join(work, `cap${li}`);
        fs.mkdirSync(dir, { recursive: true });
        const lines = [];
        let frames = 0;
        layer.segments.forEach((sg, i) => {
          let f = blank;
          if (sg.png) { f = path.join(dir, `${i}.png`); fs.writeFileSync(f, Buffer.from(sg.png)); }
          lines.push(`file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`, `duration ${n4(sg.frames / fps)}`);
          frames += sg.frames;
        });
        // the concat demuxer needs the last picture listed again to hold it for its duration
        lines.push(lines[lines.length - 2]);
        const list = path.join(dir, 'list.txt'), mov = path.join(work, `cap${li}.mov`);
        fs.writeFileSync(list, lines.join('\n'));
        await run(['-f', 'concat', '-safe', '0', '-i', list, '-vf', `fps=${fps},scale=${W}:${H},format=rgba`, '-frames:v', String(frames), '-c:v', 'png', mov], { signal });
        captionFile.set(layer.trackId, mov);
      }
    }

    // ── picture, chunk by chunk; a chunk never ends inside a transition ──
    const CHUNK = Math.max(30, Math.round(fps * (opts.draft ? 4 : 10)));
    const chunks = [];
    for (let f = 0; f < totalFrames;) {
      let g = Math.min(totalFrames, f + CHUNK);
      for (const w of windows) { const a = Math.round((w.t0 - A0) * fps), b = Math.round((w.t1 - A0) * fps); if (g > a && g < b) g = Math.min(totalFrames, b); }
      chunks.push([f, g]);
      f = g;
    }
    const list = [], doneIn = new Array(chunks.length).fill(0);
    // a quick small video is made in several pieces at once; a full export one after the other, to keep memory in bounds
    const stop = new AbortController(), halt = () => stop.abort();
    if (signal?.aborted) halt(); else signal?.addEventListener('abort', halt, { once: true });
    const renderChunk = async (ci) => {
      const [fa, fb] = chunks[ci];
      const A = A0 + fa / fps, B = A0 + fb / fps, n = fb - fa;
      const args = ['-f', 'lavfi', '-i', `color=c=${(S.background || '#000000').replace('#', '0x')}:s=${W}x${H}:r=${fps}:d=${n4((n + 2) / fps)}`];
      let g = '', last = '0:v', inputs = 1, j = 0;

      // one clip as a stream drawn over [s, e) of the timeline, on a clock whose zero is timeline T0.
      // Before its start or after its end (inside a transition) it holds its first or last frame.
      const clipStream = (c, s, e, T0, label) => {
        const m = media.get(c.mediaId), sp = c.speed || 1;
        const off = c.start - T0;
        let fw, fh;
        if (c.kind === 'text') {
          const img = textImages[c.id];
          fw = img.width * k; fh = img.height * k;
          args.push('-i', img.path);
        } else {
          const ar = (m.width || 16) / (m.height || 9);
          if (S.width / S.height > ar) { fh = H; fw = H * ar; } else { fw = W; fh = W / ar; }
          if (m.kind === 'image') args.push('-i', m.path);
        }
        const still = c.kind === 'text' || m?.kind === 'image';
        const mirror = (c.flip?.h ? ',hflip' : '') + (c.flip?.v ? ',vflip' : '');
        let pre = 0, post = 0, sparse = false;
        if (!still) {
          const maxT = Math.max(0.05, (m.duration || 0) - 0.05);
          const srcS = c.in + (s - c.start) * sp, srcE = c.in + (e - c.start) * sp;
          pre = Math.max(0, -srcS) / sp;
          post = Math.max(0, srcE - maxT) / sp;
          const ss = Math.min(Math.max(0, srcS), Math.max(0, maxT - 0.2));
          // for a quick small video: a much sped up clip shows a frame every second or more of its file, so its key frames are enough
          sparse = Boolean(opts.draft) && sp / fps >= 0.9;
          args.push(...(opts.draft ? ['-skip_loop_filter', 'all'] : []), ...(sparse ? ['-skip_frame', 'nokey'] : []), '-ss', n4(ss), '-t', n4(Math.max(0.25, Math.min(srcE, maxT) - ss + 0.2)), '-i', pictureOf(m));
        }
        const idx = inputs++;
        const fx = fxOf[c.id] || [];
        const lut = lutFiles[c.id] ? `lut3d=file=${escPath(lutFiles[c.id])}:interp=trilinear` : '', key = keyFilter(keyOf[c.id], { keep: still || m?.alpha });
        let f;
        // scale down first: converting a 4K frame to RGBA before shrinking it costs more than everything else.
        // a still (text or image) is decoded and scaled once, then repeated; looping the file instead re-decodes it every frame
        if (still) {
          f = `[${idx}:v]scale=${even(fw)}:${even(fh)}:flags=bicubic,format=rgba${mirror}${key ? ',' + key : ''}${lut ? ',' + lut : ''},loop=loop=${Math.ceil((e - s) * fps) + 2}:size=1:start=0,setpts=N/${fps}/TB`;
          const fc = fxChain(fx, k, { alpha: true });
          if (fc.length) f += ',' + fc.join(',') + ',format=rgba';
        } else {
          f = `[${idx}:v]setpts=(PTS-STARTPTS)/${n4(sp)},fps=${fps}`;
          if (sparse) post += 1; // its last key frame can be well before its end
          if (pre > 0 || post > 0) f += `,tpad=start_mode=clone:start_duration=${n4(pre)}:stop_mode=clone:stop_duration=${n4(post + 0.2)}`;
          f += `,scale=${even(fw)}:${even(fh)}:flags=${opts.draft ? 'fast_bilinear' : 'bicubic'}${mirror}`;
          if (key) f += ',' + key;
          if (lut) f += ',' + lut;
          const fc = fxChain(fx, k, { alpha: m.alpha || Boolean(key) });
          if (fc.length) f += ',' + fc.join(',');
          f += ',format=rgba';
        }
        f += `,setpts=PTS+${n4(s - T0)}/TB`;
        const sc = expr(c, 'scale', c.transform?.scale ?? 1, off);
        const R = expr(c, 'rotation', c.transform?.rotation ?? 0, off);
        if (R.animated || Math.abs(c.transform?.rotation ?? 0) > 1e-3) f += `,rotate=a='(${R.e})*PI/180':ow='hypot(iw,ih)':oh=ow:c=none`;
        if (sc.animated) f += `,scale=w='max(2,trunc(iw*(${sc.e})/2)*2)':h='max(2,trunc(ih*(${sc.e})/2)*2)':eval=frame`;
        else if (Math.abs(sc.e - 1) > 1e-4) f += `,scale=w='max(2,trunc(iw*${sc.e}/2)*2)':h=-2`;
        const op = opacityFilter(c, off, s - T0, e - T0, fps);
        if (op) f += `,${op}`;
        g += `${f}[${label}];\n`;
        const X = expr(c, 'x', c.transform?.x ?? 0, off, k), Y = expr(c, 'y', c.transform?.y ?? 0, off, k);
        return { x: `(W-w)/2+(${X.e})`, y: `(H-h)/2+(${Y.e})` };
      };

      for (const tr of project.tracks) {
        if (tr.kind === 'audio' || tr.hidden) continue;
        if (tr.kind === 'caption') {
          const mov = captionFile.get(tr.id);
          if (!mov) continue;
          args.push('-ss', n4(A - A0), '-t', n4((n + 2) / fps), '-i', mov);
          const idx = inputs++, i = j++;
          g += `[${idx}:v]setpts=PTS-STARTPTS,format=rgba[cap${i}];
[${last}][cap${i}]overlay=0:0:format=auto:eof_action=pass[o${i}];
`;
          last = `o${i}`;
          continue;
        }
        const on = project.clips.filter((c) => c.trackId === tr.id).sort((a, b) => a.start - b.start);
        if (tr.kind === 'effect') {
          // an effect clip filters everything drawn so far, switched on for its stretch of time.
          // With a mix below 100% or fades, a filtered copy is laid over the unfiltered picture.
          for (const c of on) {
            const s = Math.max(A, c.start), e = Math.min(B, c.start + clipDur(c));
            if (!(e > s + 1e-6)) continue;
            const on2 = `between(t,${n4(s - A)},${n4(e - A - 0.5 / fps)})`;
            const fc = fxChain(fxOf[c.id], k, { enable: on2 });
            const lut = lutFiles[c.id] ? `lut3d=file=${escPath(lutFiles[c.id])}:interp=trilinear:enable='${on2}'` : '';
            if (!lut && !fc.length) continue;
            const chain = [lut, ...fc].filter(Boolean).join(',');
            const i = j++, cs = c.start - A, op = opacityFilter(c, cs, s - A, e - A, fps);
            if (!op) {
              g += `[${last}]${chain},format=yuv420p[o${i}];\n`;
            } else {
              let f = `[${last}]split[e${i}a][e${i}b];\n[e${i}b]${chain},format=rgba`;
              f += `,${op}`;
              g += `${f}[e${i}c];\n[e${i}a][e${i}c]overlay=enable='${on2}'[o${i}];\n`;
            }
            last = `o${i}`;
          }
          continue;
        }
        for (const c of on) {
          if (!drawable(c)) continue;
          const [vs, ve] = ownRange(c);
          const s = Math.max(A, vs), e = Math.min(B, ve);
          if (!(e > s + 1e-6)) continue;
          const i = j++;
          const pos = clipStream(c, s, e, A, `s${i}`);
          g += `[${last}][s${i}]overlay=x='${pos.x}':y='${pos.y}':eval=frame:eof_action=pass:enable='between(t,${n4(s - A)},${n4(e - A - 0.5 / fps)})'[o${i}];\n`;
          last = `o${i}`;
        }
        // transitions on this track: both clips drawn on transparent frames, mixed by xfade
        for (const w of windows) {
          if (w.trackId !== tr.id || !(w.t1 > A + 1e-6 && w.t0 < B - 1e-6)) continue;
          const d = w.t1 - w.t0, i = j++;
          const canvas = (l) => { g += `color=c=black@0:s=${W}x${H}:r=${fps}:d=${n4(d + 2 / fps)},format=rgba[${l}];\n`; };
          const layer = (c, l) => {
            canvas(`${l}0`);
            if (!c || !drawable(c)) return `${l}0`;
            const pos = clipStream(c, w.t0, w.t1, w.t0, `${l}1`);
            g += `[${l}0][${l}1]overlay=x='${pos.x}':y='${pos.y}':eval=frame:format=auto:eof_action=pass[${l}];\n`;
            return l;
          };
          const la = layer(w.a, `ta${i}`), lb = layer(w.b, `tb${i}`);
          let f = `[${la}][${lb}]xfade=transition=${w.xf}:duration=${n4(d)}:offset=0`;
          if (w.whip > 0) {
            const S1 = n4(w.whip * k), S2 = n4(w.whip * 0.4 * k);
            f += `,gblur=sigma=${S1}:sigmaV=0:enable='between(t,${n4(0.25 * d)},${n4(0.75 * d)})',gblur=sigma=${S2}:sigmaV=0:enable='between(t,${n4(0.1 * d)},${n4(0.25 * d)})+between(t,${n4(0.75 * d)},${n4(0.9 * d)})'`;
          }
          const cut0 = Math.max(0, A - w.t0), cut1 = Math.min(d, B - w.t0);
          f += `,trim=start=${n4(cut0)}:end=${n4(cut1)},setpts=PTS-STARTPTS+${n4(Math.max(0, w.t0 - A))}/TB[tx${i}]`;
          g += `${f};\n[${last}][tx${i}]overlay=eof_action=pass:enable='between(t,${n4(Math.max(0, w.t0 - A))},${n4(Math.min(B, w.t1) - A - 0.5 / fps)})'[o${i}];\n`;
          last = `o${i}`;
        }
      }
      g += `[${last}]format=yuv420p[vout]`;
      const gf = path.join(work, `c${ci}.graph`), cf = path.join(work, `c${ci}.mp4`);
      fs.writeFileSync(gf, g);
      if (opts.keepTemp) fs.writeFileSync(gf + '.args.json', JSON.stringify([...args, '-filter_complex_script', gf, '-map', '[vout]', '-an', '-frames:v', String(n), ...enc, '-pix_fmt', 'yuv420p', cf]));
      await run([...args, '-filter_complex_script', gf, '-map', '[vout]', '-an', '-frames:v', String(n), ...enc, '-pix_fmt', 'yuv420p', '-r', String(fps), '-video_track_timescale', String(Math.round(fps * 1000)), cf], {
        signal: stop.signal, onProgress: (sec) => { doneIn[ci] = Math.min(n, sec * fps); report(`Rendering ${ci + 1}/${chunks.length}`, doneIn.reduce((x, y) => x + y, 0) / totalFrames); },
      });
      doneIn[ci] = n;
      list[ci] = cf;
    };
    let nextChunk = 0, failed = null;
    const lane = async () => {
      while (nextChunk < chunks.length && !failed) {
        try { if (stop.signal.aborted) throw new Error('cancelled'); await renderChunk(nextChunk++); } catch (e) { failed ??= e; halt(); }
      }
    };
    await Promise.all(Array.from({ length: opts.draft ? Math.max(1, Math.min(4, Math.floor(os.cpus().length / 4))) : 1 }, lane)).finally(() => signal?.removeEventListener('abort', halt));
    if (failed) throw signal?.aborted ? new Error('cancelled') : failed;
    report('Joining', 1);
    const lf = path.join(work, 'list.txt');
    fs.writeFileSync(lf, list.map((f) => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'));
    await run(['-f', 'concat', '-safe', '0', '-i', lf, '-i', audio, '-map', '0:v', '-map', '1:a', '-c', 'copy', '-movflags', '+faststart', out], { signal });
    return { out, frames: totalFrames, warnings: [...warned] };
  } finally {
    if (!opts.keepTemp) fs.rmSync(work, { recursive: true, force: true });
  }
}
const warned = new Set();
const warnOnce = (w) => warned.add(w);

module.exports = { exportProject, keyFilter, expr, opacityFilter, fxChain, escPath, encoderArgs };
