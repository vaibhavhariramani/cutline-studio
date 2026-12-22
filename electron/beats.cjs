// Finding the beats of a song in its samples. Pure maths, shared by the app and the browser demo.
const RATE = 11025, HOP = 128; // about 86 steps a second

/**
 * Beat times (seconds) and tempo of a piece of music. Onsets are jumps in loudness in three bands; the tempo is
 * the spacing at which onsets repeat best (preferring around 120 bpm); the beats are the evenly spaced path
 * that collects the most onset strength (Ellis, "Beat Tracking by Dynamic Programming", 2007).
 */
function findBeats(x, rate = RATE) {
  const n = Math.floor(x.length / HOP), step = HOP / rate;
  if (n * step < 3) return { bpm: 0, beats: [] };
  const onset = new Float64Array(n);
  const kLow = 1 - Math.exp((-2 * Math.PI * 150) / rate), kMid = 1 - Math.exp((-2 * Math.PI * 2000) / rate);
  let low = 0, mid = 0, prev = null, peak = 0;
  for (let i = 0; i < n; i++) {
    const e = [0, 0, 0];
    for (let j = i * HOP; j < (i + 1) * HOP; j++) {
      low += kLow * (x[j] - low); mid += kMid * (x[j] - mid);
      const m = mid - low, h = x[j] - mid;
      e[0] += low * low; e[1] += m * m; e[2] += h * h;
    }
    const L = e.map((v) => Math.log10(1e-6 + v / HOP));
    if (prev) for (let b = 0; b < 3; b++) onset[i] += Math.max(0, L[b] - prev[b]);
    prev = L;
    peak = Math.max(peak, e[0] + e[1] + e[2]);
  }
  if (peak / HOP < 1e-7) return { bpm: 0, beats: [] }; // silence
  // remove the slow average, so only sudden changes count, and even out the scale
  const w = Math.round(0.5 / step), o = new Float64Array(n);
  let sum = 0;
  for (let i = 0; i < Math.min(n, w); i++) sum += onset[i];
  for (let i = 0; i < n; i++) {
    if (i + w < n) sum += onset[i + w];
    if (i - w - 1 >= 0) sum -= onset[i - w - 1];
    o[i] = Math.max(0, onset[i] - sum / (Math.min(n - 1, i + w) - Math.max(0, i - w) + 1));
  }
  const sd = Math.sqrt(o.reduce((a, v) => a + v * v, 0) / n) || 1;
  for (let i = 0; i < n; i++) o[i] /= sd;
  // tempo
  const score = (lag) => { let s = 0; for (let i = lag; i < n; i++) s += o[i] * o[i - lag]; return (s / (n - lag)) * Math.exp(-0.5 * (Math.log2((lag * step) / 0.5) / 0.9) ** 2); };
  let best = 0, period = 0;
  const lo = Math.round(60 / 200 / step), hi = Math.min(Math.round(60 / 55 / step), n - 1);
  const s = new Map();
  for (let lag = lo - 1; lag <= hi + 1; lag++) s.set(lag, score(lag));
  for (let lag = lo; lag <= hi; lag++) if (s.get(lag) > best) { best = s.get(lag); period = lag; }
  if (!period || best < 0.02) return { bpm: 0, beats: [] };
  const [a, b, c] = [s.get(period - 1), s.get(period), s.get(period + 1)];
  const exact = period + (a - 2 * b + c ? (0.5 * (a - c)) / (a - 2 * b + c) : 0);
  // the best path of beats about one period apart
  const total = new Float64Array(n), from = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    let top = 0;
    for (let j = Math.max(0, i - Math.round(period * 2)); j <= i - Math.round(period / 2); j++) {
      const v = total[j] - 100 * Math.log((i - j) / exact) ** 2;
      if (v > top) { top = v; from[i] = j; }
    }
    total[i] = o[i] + top;
  }
  let end = n - 1;
  for (let i = Math.max(0, n - Math.round(period * 1.5)); i < n; i++) if (total[i] > total[end]) end = i;
  const beats = [];
  for (let i = end; i >= 0; i = from[i]) beats.push(Math.round(i * step * 1000) / 1000);
  beats.reverse();
  return { bpm: Math.round((60 / (exact * step)) * 10) / 10, beats };
}

module.exports = { findBeats, RATE };
