// Exports the timeline with ffmpeg, from the original media (never the preview proxies).
// The picture is made in chunks of about ten seconds, each a fresh ffmpeg run, so only the clips
// visible in that chunk are open at once; the chunks are joined without re-encoding. Every clip
// that overlaps a chunk is read from the right point of its source, so a chunk can start anywhere.
// Keyframes become per-frame ffmpeg expressions (scale, position, rotation; opacity by fades or a
// constant). The sound is mixed in one pass over the whole timeline.
const path = require('node:path');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const { ffmpeg, run } = require('./tools.cjs');

const n4 = (x) => (Math.round(x * 1e4) / 1e4).toFixed(4);
const even = (x) => Math.max(2, Math.round(x / 2) * 2);
const clipDur = (c) => Math.max(0, (c.out - c.in) / (c.speed || 1));

// a keyframe track as an ffmpeg expression of t (seconds of the chunk); off = clip start - chunk start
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
const escPath = (p) => `'${p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "'\\\\''")}'`;

function encoderArgs(quality) {
  const crf = { high: 17, standard: 20, small: 26 }[quality] ?? 20;
  const nv = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=s=256x256:d=0.1', '-c:v', 'h264_nvenc', '-f', 'null', '-'], { windowsHide: true }).status === 0;
  return nv ? ['-c:v', 'h264_nvenc', '-preset', 'p6', '-rc', 'vbr', '-cq', String(crf + 1), '-b:v', '0', '-profile:v', 'high']
    : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf)];
}

async function exportProject({ project, textImages, out, opts = {}, onProgress, signal }) {
  warned.clear();
  const S = project.settings;
  const W = even(opts.width || S.width), H = even(opts.height || S.height), fps = opts.fps || S.fps;
  const k = W / S.width;
  const media = new Map(project.media.map((m) => [m.id, m]));
  const trackIdx = new Map(project.tracks.map((t, i) => [t.id, i]));
  const tracks = new Map(project.tracks.map((t) => [t.id, t]));
  const total = project.clips.reduce((d, c) => Math.max(d, c.start + clipDur(c)), 0);
  const [A0, B0] = opts.range ? [Math.max(0, opts.range[0]), Math.min(total, opts.range[1])] : [0, total];
  if (!(B0 > A0)) throw new Error('Nothing to export: the timeline is empty.');
  const work = fs.mkdtempSync(path.join(opts.tempDir || path.dirname(out), '.cutline-export-'));
  const totalFrames = Math.round((B0 - A0) * fps);
  const report = (stage, f) => onProgress?.({ stage, fraction: Math.max(0, Math.min(1, f)) });
  const enc = encoderArgs(opts.quality);

  // which clips draw pictures, bottom track first
  const visual = project.clips
    .filter((c) => { const t = tracks.get(c.trackId); return t && t.kind !== 'audio' && !t.hidden && (c.kind === 'text' ? textImages[c.id] : media.get(c.mediaId)?.kind !== 'audio'); })
    .sort((a, b) => trackIdx.get(a.trackId) - trackIdx.get(b.trackId) || a.start - b.start);

  try {
    // ── sound: one pass, every clip that makes sound, from its own file ──
    report('Mixing sound', 0);
    const audioClips = project.clips.filter((c) => {
      const t = tracks.get(c.trackId), m = media.get(c.mediaId);
      return t && !t.muted && m && m.hasAudio !== false && (m.kind === 'audio' || m.hasAudio) && (c.volume ?? 1) > 0 && c.start < B0 && c.start + clipDur(c) > A0;
    });
    const audio = path.join(work, 'audio.m4a');
    const parts = [];
    audioClips.forEach((c, i) => {
      const m = media.get(c.mediaId), sp = c.speed || 1;
      const s = Math.max(A0, c.start), e = Math.min(B0, c.start + clipDur(c));
      const inn = c.in + (s - c.start) * sp, outt = c.in + (e - c.start) * sp;
      const tempo = [];
      for (let r = sp; r > 0 && Math.abs(r - 1) > 1e-3;) { const step = Math.max(0.5, Math.min(2, r)); tempo.push(`atempo=${n4(step)}`); r /= step; }
      const fades = [c.fadeIn > 0 && s === c.start ? `afade=t=in:d=${n4(c.fadeIn)}` : '', c.fadeOut > 0 && e === c.start + clipDur(c) ? `afade=t=out:st=${n4(Math.max(0, e - s - c.fadeOut))}:d=${n4(c.fadeOut)}` : ''].filter(Boolean);
      const delay = Math.round((s - A0) * 1000);
      parts.push(`amovie=${escPath(m.path)}:seek_point=${n4(Math.max(0, inn - 2))},atrim=start=${n4(inn)}:end=${n4(outt)},asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo${tempo.length ? ',' + tempo.join(',') : ''},volume=${n4(c.volume ?? 1)}${fades.length ? ',' + fades.join(',') : ''},adelay=${delay}|${delay}[a${i}]`);
    });
    const dur = B0 - A0;
    let graph;
    if (parts.length) graph = parts.join(';\n') + `;\n${audioClips.map((_, i) => `[a${i}]`).join('')}amix=inputs=${parts.length}:normalize=0:duration=longest,apad=whole_dur=${n4(dur)},atrim=0:${n4(dur)}[aout]`;
    else graph = `anullsrc=r=48000:cl=stereo,atrim=0:${n4(dur)}[aout]`;
    fs.writeFileSync(path.join(work, 'audio.graph'), graph);
    // mix once to a lossless file, then (optionally) two-pass loudness normalisation, then AAC
    const mixWav = path.join(work, 'mix.wav');
    await run(['-filter_complex_script', path.join(work, 'audio.graph'), '-map', '[aout]', '-c:a', 'pcm_s24le', '-ar', '48000', mixWav], { signal, onProgress: (sec) => report('Mixing sound', sec / dur) });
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

    // ── picture, chunk by chunk ──
    const CHUNK = Math.max(30, Math.round(fps * 10));
    const chunks = [];
    for (let f = 0; f < totalFrames; f += CHUNK) chunks.push([f, Math.min(totalFrames, f + CHUNK)]);
    const list = [];
    for (let ci = 0; ci < chunks.length; ci++) {
      if (signal?.aborted) throw new Error('cancelled');
      const [fa, fb] = chunks[ci];
      const A = A0 + fa / fps, B = A0 + fb / fps, n = fb - fa;
      const here = visual.filter((c) => c.start < B - 1e-6 && c.start + clipDur(c) > A + 1e-6);
      const args = ['-f', 'lavfi', '-i', `color=c=${(S.background || '#000000').replace('#', '0x')}:s=${W}x${H}:r=${fps}:d=${n4((n + 2) / fps)}`];
      let g = '', last = '0:v', inputs = 1;
      here.forEach((c, j) => {
        const m = media.get(c.mediaId), sp = c.speed || 1;
        const s = Math.max(A, c.start), e = Math.min(B, c.start + clipDur(c));
        const off = c.start - A; // clip start on the chunk clock (may be negative)
        let fw, fh, file;
        if (c.kind === 'text') {
          const img = textImages[c.id];
          file = img.path; fw = img.width * k; fh = img.height * k;
          args.push('-i', file);
        } else {
          const ar = (m.width || 16) / (m.height || 9);
          if (W / H > ar) { fh = H; fw = H * ar; } else { fw = W; fh = W / ar; }
          if (m.kind === 'image') args.push('-i', m.path);
          else args.push('-ss', n4(Math.max(0, c.in + (s - c.start) * sp)), '-t', n4((e - s) * sp + 0.2), '-i', m.path);
        }
        const idx = inputs++;
        const sc = expr(c, 'scale', c.transform?.scale ?? 1, off);
        const X = expr(c, 'x', c.transform?.x ?? 0, off, k), Y = expr(c, 'y', c.transform?.y ?? 0, off, k);
        const R = expr(c, 'rotation', c.transform?.rotation ?? 0, off);
        const op = c.opacity ?? 1;
        // scale down first: converting a 4K frame to RGBA before shrinking it costs more than everything else
        // a still (text or image) is decoded and scaled once, then repeated; looping the file instead re-decodes it every frame
        const still = c.kind === 'text' || m?.kind === 'image';
        let f = still
          ? `[${idx}:v]scale=${even(fw)}:${even(fh)}:flags=bicubic,format=rgba,loop=loop=${Math.ceil((e - s) * fps) + 2}:size=1:start=0,setpts=N/${fps}/TB`
          : `[${idx}:v]setpts=(PTS-STARTPTS)/${n4(sp)},fps=${fps},scale=${even(fw)}:${even(fh)}:flags=bicubic,format=rgba`;
        if (R.animated || Math.abs(c.transform?.rotation ?? 0) > 1e-3) f += `,rotate=a='(${R.e})*PI/180':ow='hypot(iw,ih)':oh=ow:c=none`;
        f += `,setpts=PTS+${n4(s - A)}/TB`;
        if (sc.animated) f += `,scale=w='max(2,trunc(iw*(${sc.e})/2)*2)':h='max(2,trunc(ih*(${sc.e})/2)*2)':eval=frame`;
        else if (Math.abs(sc.e - 1) > 1e-4) f += `,scale=${even(fw * sc.e)}:-2`;
        if (op < 0.999) f += `,colorchannelmixer=aa=${n4(op)}`;
        if (c.fadeIn > 0 && s <= c.start + c.fadeIn) f += `,fade=t=in:st=${n4(Math.max(0, off))}:d=${n4(c.fadeIn)}:alpha=1`;
        if (c.fadeOut > 0 && e >= c.start + clipDur(c) - c.fadeOut) f += `,fade=t=out:st=${n4(off + clipDur(c) - c.fadeOut)}:d=${n4(c.fadeOut)}:alpha=1`;
        if (c.keyframes?.opacity?.length) warnOnce('Opacity keyframes are not exported yet; each clip uses its base opacity and fades.');
        g += `${f}[s${j}];\n[${last}][s${j}]overlay=x='(W-w)/2+(${X.e})':y='(H-h)/2+(${Y.e})':eval=frame:eof_action=pass:enable='between(t,${n4(s - A)},${n4(e - A - 0.5 / fps)})'[o${j}];\n`;
        last = `o${j}`;
      });
      g += `[${last}]format=yuv420p[vout]`;
      const gf = path.join(work, `c${ci}.graph`), cf = path.join(work, `c${ci}.mp4`);
      fs.writeFileSync(gf, g);
      if (opts.keepTemp) fs.writeFileSync(gf + '.args.json', JSON.stringify([...args, '-filter_complex_script', gf, '-map', '[vout]', '-an', '-frames:v', String(n), ...enc, '-pix_fmt', 'yuv420p', cf]));
      await run([...args, '-filter_complex_script', gf, '-map', '[vout]', '-an', '-frames:v', String(n), ...enc, '-pix_fmt', 'yuv420p', '-r', String(fps), '-video_track_timescale', String(Math.round(fps * 1000)), cf], {
        signal, onProgress: (sec) => report(`Rendering ${ci + 1}/${chunks.length}`, (fa + sec * fps) / totalFrames),
      });
      list.push(cf);
    }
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

module.exports = { exportProject, expr };
