// Listening to a file with ffmpeg: where it is silent, and where the beats of a song fall.
// Everything runs on this computer; results are in the file's own seconds.
const { spawn } = require('node:child_process');
const path = require('node:path');
const { ffmpeg } = require('./tools.cjs');
const { findBeats, RATE } = require('./beats.cjs');

// runs ffmpeg and hands over its output; stderr is returned (silencedetect reports there)
function listen(args, { onData, signal } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpeg, ['-hide_banner', '-nostdin', '-nostats', ...args], { windowsHide: true });
    let err = '';
    if (onData) p.stdout.on('data', onData); else p.stdout.resume();
    p.stderr.on('data', (d) => { err += d; });
    const stop = () => p.kill();
    signal?.addEventListener('abort', stop, { once: true });
    p.on('error', reject);
    p.on('close', (code) => {
      signal?.removeEventListener('abort', stop);
      if (signal?.aborted) reject(new Error('cancelled'));
      else if (code) reject(new Error(`The sound could not be read: ${err.trim().split('\n').pop()}`));
      else resolve(err);
    });
  });
}

/** The silent stretches of [from, to) in a file: quieter than `threshold` dB for at least `min` seconds. */
async function silences(file, { from = 0, to, threshold = -35, min = 0.4, signal } = {}) {
  const span = to != null ? ['-t', String(Math.max(0.01, to - from))] : [];
  const log = await listen(['-ss', String(from), ...span, '-i', file, '-vn', '-af', `aformat=channel_layouts=mono,silencedetect=noise=${Number(threshold)}dB:d=${Number(min)}`, '-f', 'null', '-'], { signal });
  const out = [];
  let open = null;
  for (const m of log.matchAll(/silence_(start|end): (-?[\d.]+)/g)) {
    if (m[1] === 'start') open = Math.max(0, Number(m[2]));
    else if (open !== null) { out.push({ start: from + open, end: from + Number(m[2]) }); open = null; }
  }
  if (open !== null) out.push({ start: from + open, end: to ?? Infinity }); // quiet to the end
  return out;
}

/** Decode a file to mono samples for beat finding (the first 15 minutes at most). */
async function samples(file, { signal } = {}) {
  const chunks = [];
  await listen(['-t', '900', '-i', file, '-vn', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-'], { onData: (d) => chunks.push(d), signal });
  const b = Buffer.concat(chunks);
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length - (b.length % 4))));
}

const beats = async (file, opts) => findBeats(await samples(file, opts));

/** Save the frame of a video shown at `t` seconds as a PNG at full size. */
async function still(file, t, out) {
  // near the very end there may be no frame left at t: step back a little
  for (const at of [t, t - 0.05, t - 0.2]) {
    await listen(['-y', '-ss', String(Math.max(0, at)), '-i', file, '-frames:v', '1', out]);
    if (require('node:fs').existsSync(out)) return path.resolve(out);
  }
  throw new Error('That frame could not be read from the video.');
}

module.exports = { silences, beats, findBeats, still };
