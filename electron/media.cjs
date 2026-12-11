// Media in the project: reading file facts, and making small preview copies ("proxies") so the
// editor plays smoothly. Exports always read the original files, never the proxies.
//   - 4K or non-browser codecs (ProRes, HEVC, .mov)  -> 960 px H.264 + AAC, a keyframe every 10 frames for fast scrubbing
//   - video with transparency (ProRes 4444, PNG mov)  -> 960 px VP9 WebM with alpha (Chromium plays it)
//   - everything a browser plays already              -> used as it is
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { probe, run, ffmpeg } = require('./tools.cjs');

const PLAYABLE = new Set(['h264', 'vp8', 'vp9', 'av1']);
const AUDIO_EXT = new Set(['.wav', '.mp3', '.m4a', '.aac', '.ogg', '.opus', '.flac']);

function mediaEntry(file, id) {
  const info = probe(file);
  return { id, path: file, name: path.basename(file), ...info, proxy: null };
}

function needsProxy(m) {
  if (m.kind === 'image') return null;
  if (m.kind === 'audio') return AUDIO_EXT.has(path.extname(m.path).toLowerCase()) ? null : 'audio';
  if (m.alpha) return 'alpha';
  if (!PLAYABLE.has(m.codec) || m.width > 1280 || !['.mp4', '.webm', '.m4v'].includes(path.extname(m.path).toLowerCase())) return 'video';
  return null;
}

// One proxy at a time; the queue survives while the app runs. Each finished proxy is reported
// so the editor can switch to it.
class ProxyQueue {
  constructor(send) { this.send = send; this.jobs = []; this.busy = false; this.done = 0; this.total = 0; }
  add(entries, cacheDir) {
    fs.mkdirSync(cacheDir, { recursive: true });
    for (const m of entries) {
      const kind = needsProxy(m);
      if (!kind) continue;
      const st = fs.statSync(m.path);
      const key = crypto.createHash('sha1').update(`${m.path}|${st.size}|${st.mtimeMs}|${kind}|2`).digest('hex').slice(0, 16);
      const out = path.join(cacheDir, `${key}.${kind === 'alpha' ? 'webm' : kind === 'audio' ? 'm4a' : 'mp4'}`);
      if (fs.existsSync(out) && fs.statSync(out).size > 1000) { this.send('media:proxy', { id: m.id, proxy: out }); continue; }
      if (this.jobs.some((j) => j.out === out)) continue;
      this.jobs.push({ m, kind, out });
      this.total++;
    }
    this.next();
  }
  async next() {
    if (this.busy) return;
    const job = this.jobs.shift();
    if (!job) { this.send('media:queue', { done: this.done, total: this.total, busy: false }); this.done = this.total = 0; return; }
    this.busy = true;
    const { m, kind, out } = job;
    const tmp = out + '.part' + path.extname(out);
    this.send('media:queue', { done: this.done, total: this.total, busy: true, name: m.name });
    const scale = 'scale=960:-2:flags=bicubic';
    const args = kind === 'alpha'
      ? ['-i', m.path, '-vf', `${scale},format=yuva420p`, '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '1200k', '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1', '-auto-alt-ref', '0', '-an', tmp]
      : kind === 'audio'
        ? ['-i', m.path, '-vn', '-c:a', 'aac', '-b:a', '160k', tmp]
        : ['-i', m.path, '-vf', scale, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-g', '10', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', tmp];
    try {
      await run(args, { onProgress: (s) => this.send('media:queue', { done: this.done, total: this.total, busy: true, name: m.name, fraction: m.duration ? Math.min(1, s / m.duration) : 0 }) });
      fs.renameSync(tmp, out);
      this.send('media:proxy', { id: m.id, proxy: out });
    } catch (e) {
      this.send('media:proxy-error', { id: m.id, error: e.message });
      try { fs.unlinkSync(tmp); } catch { /* nothing to remove */ }
    }
    this.done++;
    this.busy = false;
    this.next();
  }
}

// Small pictures for the media panel: a frame of a video or image, the waveform of a sound.
// Made a few at a time, kept in the project's cache folder, reported one by one as they finish.
class ThumbQueue {
  constructor(send) { this.send = send; this.jobs = []; this.running = 0; this.seen = new Set(); }
  add(entries, cacheDir) {
    const dir = path.join(cacheDir, 'thumbs');
    fs.mkdirSync(dir, { recursive: true });
    for (const m of entries) {
      let st;
      try { st = fs.statSync(m.path); } catch { continue; }
      const key = crypto.createHash('sha1').update(`${m.path}|${st.size}|${st.mtimeMs}|thumb1`).digest('hex').slice(0, 16);
      const out = path.join(dir, `${key}.${m.kind === 'audio' ? 'png' : 'jpg'}`);
      if (fs.existsSync(out)) { this.send('media:thumb', { id: m.id, file: out }); continue; }
      if (this.seen.has(out)) continue;
      this.seen.add(out);
      this.jobs.push({ m, out });
    }
    // the timeline's pictures: a filmstrip of a video (keyframes only, so long 4K files stay quick) and the
    // waveform of anything with sound, both covering the whole file
    for (const m of entries) {
      let st;
      try { st = fs.statSync(m.path); } catch { continue; }
      const key = crypto.createHash('sha1').update(`${m.path}|${st.size}|${st.mtimeMs}|strip2`).digest('hex').slice(0, 16);
      const D = Math.max(0.1, m.duration || 0);
      if (m.kind === 'video' && m.width && m.height) {
        const tiles = Math.max(4, Math.min(60, Math.ceil(D / 3)));
        const th = 60, tw = Math.max(20, Math.round((th * m.width) / m.height / 2) * 2);
        const out = path.join(dir, `${key}-film.jpg`);
        const info = { id: m.id, kind: 'film', file: out, tiles, tileW: tw, tileH: th, duration: D };
        if (fs.existsSync(out)) this.send('media:strip', info);
        else if (!this.seen.has(out)) { this.seen.add(out); this.jobs.push({ m, out, strip: info, args: [...(D > 180 ? ['-skip_frame', 'nokey'] : []), '-i', m.path, '-vf', `fps=${tiles}/${D.toFixed(3)},scale=${tw}:${th},tile=${tiles}x1`, '-frames:v', '1', '-q:v', '5', out] }); }
      }
      if (m.kind === 'audio' || (m.kind === 'video' && m.hasAudio)) {
        const out = path.join(dir, `${key}-wave.png`);
        const w = Math.max(400, Math.min(8000, Math.round(D * 40)));
        const info = { id: m.id, kind: 'wave', file: out, duration: D };
        if (fs.existsSync(out)) this.send('media:strip', info);
        else if (!this.seen.has(out)) { this.seen.add(out); this.jobs.push({ m, out, strip: info, args: ['-i', m.path, '-filter_complex', `aformat=channel_layouts=mono,showwavespic=s=${w}x64:colors=0xd6dbe4:scale=sqrt`, '-frames:v', '1', out] }); }
      }
    }
    for (let i = 0; i < 3; i++) this.next();
  }
  next() {
    if (this.running >= 3) return;
    const job = this.jobs.shift();
    if (!job) return;
    this.running++;
    if (job.strip) {
      execFile(ffmpeg, ['-hide_banner', '-v', 'error', '-y', ...job.args], { windowsHide: true, timeout: 600000 }, (err) => {
        this.running--;
        this.seen.delete(job.out);
        if (!err && fs.existsSync(job.out)) this.send('media:strip', job.strip);
        this.next();
      });
      return;
    }
    const { m, out } = job;
    const at = m.kind === 'video' && m.duration > 2 ? Math.min(3, m.duration * 0.1) : 0;
    const args = m.kind === 'audio'
      ? ['-i', m.path, '-filter_complex', 'aformat=channel_layouts=mono,showwavespic=s=480x120:colors=0x5fd39a', '-frames:v', '1', out]
      : ['-ss', String(at), '-i', m.path, '-frames:v', '1', '-vf', "scale='min(320,iw)':-2", '-q:v', '4', out];
    execFile(ffmpeg, ['-hide_banner', '-v', 'error', '-y', ...args], { windowsHide: true, timeout: 60000 }, (err) => {
      this.running--;
      this.seen.delete(out);
      if (!err && fs.existsSync(out)) this.send('media:thumb', { id: m.id, file: out });
      this.next();
    });
  }
}

module.exports = { mediaEntry, needsProxy, ProxyQueue, ThumbQueue };
