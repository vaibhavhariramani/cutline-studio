export const tc = (t, fps = 30) => {
  if (!Number.isFinite(t)) return '--:--';
  const s = Math.max(0, t);
  const m = Math.floor(s / 60), sec = Math.floor(s % 60), f = Math.floor((s % 1) * fps + 1e-6);
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}:${String(f).padStart(2, '0')}`;
};
export const short = (t) => (t >= 60 ? `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}` : `${t.toFixed(t < 10 ? 1 : 0)}s`);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const round = (v, n = 3) => Math.round(v * 10 ** n) / 10 ** n;
// an error from the main process without Electron's own prefix
export const errText = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
