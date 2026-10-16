// The master clock. Video and audio elements in the preview follow it, not the other way round.
import { clock, editor } from './store.js';
import { projectDuration, snap } from './shared/timeline.js';

let raf = 0, t0 = 0, wall0 = 0;
function tick() {
  const p = editor.get().project;
  const end = p ? projectDuration(p) : 0;
  const t = t0 + (performance.now() - wall0) / 1000;
  if (t >= end) { clock.set({ t: end, playing: false }); raf = 0; return; }
  clock.set({ t });
  raf = requestAnimationFrame(tick);
}
export function play() {
  const p = editor.get().project;
  if (!p) return;
  let t = clock.get().t;
  if (t >= projectDuration(p) - 0.05) t = 0;
  t0 = t; wall0 = performance.now();
  clock.set({ t, playing: true });
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(tick);
}
export function pause() {
  cancelAnimationFrame(raf); raf = 0;
  const p = editor.get().project;
  clock.set({ playing: false, t: p ? snap(clock.get().t, p.settings.fps) : clock.get().t });
}
export const toggle = () => (clock.get().playing ? pause() : play());
export function seek(t) {
  const p = editor.get().project;
  const end = p ? projectDuration(p) : 0;
  const v = Math.max(0, Math.min(end, t));
  if (clock.get().playing) { t0 = v; wall0 = performance.now(); clock.set({ t: v }); } else clock.set({ t: p ? snap(v, p.settings.fps) : v });
}
export const step = (frames) => { const p = editor.get().project; if (p) { pause(); seek(clock.get().t + frames / p.settings.fps); } };
