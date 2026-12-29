// Locates the bundled ffmpeg / ffprobe. In a packaged app they are unpacked from the asar archive.
const path = require('node:path');
const fs = require('node:fs');
const { spawn, spawnSync, execFile } = require('node:child_process');

const unpacked = (p) => p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
const ffmpeg = unpacked(require('ffmpeg-static'));
const ffprobe = unpacked(require('ffprobe-static').path);

const PROBE = ['-v', 'error', '-show_entries', 'stream=index,codec_type,codec_name,width,height,r_frame_rate,pix_fmt:stream_tags=alpha_mode,rotate:format=duration', '-of', 'json'];
function probe(file) {
  const r = spawnSync(ffprobe, [...PROBE, file], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`Cannot read ${path.basename(file)}: ${(r.stderr || '').trim().split('\n').pop()}`);
  return facts(file, JSON.parse(r.stdout));
}
const probeAsync = (file) => new Promise((resolve, reject) => execFile(ffprobe, [...PROBE, file], { encoding: 'utf8', windowsHide: true, timeout: 60000 }, (e, out) => { try { if (e) throw e; resolve(facts(file, JSON.parse(out))); } catch (x) { reject(x); } }));
function facts(file, j) {
  const v = j.streams.find((s) => s.codec_type === 'video'), a = j.streams.find((s) => s.codec_type === 'audio');
  const ext = path.extname(file).toLowerCase();
  const image = ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif'].includes(ext);
  const fpsOf = (s) => { const [n, d] = String(s || '0/1').split('/').map(Number); return d ? n / d : 0; };
  // phones and drones store an upright clip lying down, with a note to turn it; ffmpeg and the preview turn it, so its size is the turned one
  const side = Math.abs(Math.round(Number(v?.tags?.rotate || 0) / 90)) % 2 === 1;
  return {
    kind: image ? 'image' : v ? 'video' : 'audio',
    duration: image ? 5 : Number(j.format?.duration || 0),
    width: (side ? v?.height : v?.width) || 0, height: (side ? v?.width : v?.height) || 0, fps: v ? fpsOf(v.r_frame_rate) : 0,
    hasAudio: Boolean(a), codec: v?.codec_name || a?.codec_name,
    alpha: Boolean(v && (/(yuva|rgba|argb|bgra|ya8|gbrap)/.test(v.pix_fmt || '') || v.tags?.alpha_mode === '1' || (v.codec_name === 'prores' && /4444/.test(v.pix_fmt || '')) || v.codec_name === 'png' && ext !== '.jpg')),
    pixFmt: v?.pix_fmt,
  };
}

// runs ffmpeg, reporting progress (seconds of output done) from -progress
function run(args, { onProgress, signal } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpeg, ['-hide_banner', '-nostdin', '-y', '-progress', 'pipe:1', '-nostats', ...args], { windowsHide: true });
    let err = '';
    p.stdout.on('data', (d) => {
      const m = /out_time_us=(\d+)/.exec(String(d));
      if (m && onProgress) onProgress(Number(m[1]) / 1e6);
    });
    p.stderr.on('data', (d) => { err = (err + d).slice(-6000); });
    if (signal) signal.addEventListener('abort', () => p.kill());
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(signal?.aborted ? 'cancelled' : `ffmpeg failed (${code}): ${err.trim().split('\n').slice(-6).join(' | ')}`))));
  });
}

module.exports = { ffmpeg, ffprobe, probe, probeAsync, run, exists: (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } } };
