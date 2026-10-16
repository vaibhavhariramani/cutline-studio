// The preview: composes the frame under the playhead from the clips on the timeline.
// Videos play from their preview copies; the clock in playback.js leads and the elements follow.
// Drag the selected clip to move it, drag its corner to scale it, scroll over it to scale it.
// With keyframes on a property, these gestures set a keyframe at the playhead.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { editor, clock, preview, commitFrom } from '../store.js';
import * as TL from '../shared/timeline.js';
import { baseSize } from '../actions.js';
import { toggle, step, seek } from '../playback.js';
import { tc } from '../lib/format.js';

const api = window.cutline;
const srcOf = (m) => api.media.url(m.proxy || m.path);

// what is visible at time t, bottom first, with each clip's box in project pixels
export function layers(p, t) {
  const out = [];
  p.tracks.forEach((tr, ti) => {
    if (tr.kind === 'audio' || tr.hidden) return;
    for (const c of p.clips) {
      if (c.trackId !== tr.id || !(c.start <= t + 1e-6 && TL.clipEnd(c) > t + 1e-6)) continue;
      const m = c.mediaId ? TL.mediaOf(p, c.mediaId) : null;
      if (c.kind !== 'text' && (!m || m.kind === 'audio')) continue;
      const tl = t - c.start, tf = TL.transformAt(c, tl), b = baseSize(p, c);
      out.push({ c, m, ti, tf, w: b.w * tf.scale, h: b.h * tf.scale, bw: b.w, bh: b.h, bitmap: b.bitmap, cx: p.settings.width / 2 + tf.x, cy: p.settings.height / 2 + tf.y });
    }
  });
  return out;
}

function setProp(p, clip, prop, v, tl) {
  if (clip.keyframes?.[prop]?.length) return TL.updateClip(p, clip.id, TL.setKeyframe(clip, prop, tl, v));
  if (prop === 'opacity') return TL.updateClip(p, clip.id, { opacity: v });
  return TL.updateClip(p, clip.id, { transform: { [prop]: v } });
}

let snapshotImpl = null;
export const snapshot = (t) => (snapshotImpl ? snapshotImpl(t) : Promise.reject(new Error('preview not ready')));

export default function Preview() {
  const project = editor.use((s) => s.project);
  const selection = editor.use((s) => s.selection);
  const { t, playing } = clock.use();
  const box = useRef(null), els = useRef(new Map());
  const [size, setSize] = useState({ w: 640, h: 360 });
  const W = project.settings.width, H = project.settings.height, fps = project.settings.fps;

  useLayoutEffect(() => {
    const ro = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect;
      const w = Math.min(width, (height * W) / H);
      setSize({ w: Math.max(80, Math.floor(w)), h: Math.max(45, Math.floor((w * H) / W)) });
    });
    ro.observe(box.current);
    return () => ro.disconnect();
  }, [W, H]);
  const sk = size.w / W;

  const vis = layers(project, t);
  // audio clips that are on, or about to be (mounted early so they start on time)
  const audible = project.clips.filter((c) => {
    const tr = TL.trackOf(project, c.trackId);
    return tr?.kind === 'audio' && !tr.muted && c.start <= t + 1.5 && TL.clipEnd(c) > t;
  });

  // keep every media element on the clock
  useEffect(() => {
    for (const [, el] of els.current) {
      if (!el || !el.dataset.clip) continue;
      const c = project.clips.find((x) => x.id === el.dataset.clip);
      if (!c) continue;
      const active = c.start <= t + 1e-6 && TL.clipEnd(c) > t;
      const want = TL.sourceTimeAt(c, Math.max(c.start, t));
      const tr = TL.trackOf(project, c.trackId);
      const m = TL.mediaOf(project, c.mediaId);
      el.muted = !active || tr?.muted || !(c.volume > 0) || m?.hasAudio === false;
      el.volume = Math.max(0, Math.min(1, c.volume ?? 1));
      if (el.readyState < 1) continue;
      if (playing && active) {
        el.playbackRate = c.speed || 1;
        if (el.paused) { el.currentTime = want; el.play().catch(() => {}); } else if (Math.abs(el.currentTime - want) > 0.25) el.currentTime = want;
      } else {
        if (!el.paused) el.pause();
        if (Math.abs(el.currentTime - want) > 0.5 / fps) el.currentTime = want;
      }
    }
  });

  // ── composing a still for the assistant ──
  snapshotImpl = async (time) => {
    clock.set({ t: time, playing: false });
    await new Promise((r) => setTimeout(r, 120));
    const waits = [...els.current.values()].filter((el) => el && el.tagName === 'VIDEO' && el.seeking).map((el) => new Promise((r) => { el.addEventListener('seeked', r, { once: true }); setTimeout(r, 1500); }));
    await Promise.all(waits);
    const cw = 768, ch = Math.round((cw * H) / W), k = cw / W;
    const cv = document.createElement('canvas');
    cv.width = cw; cv.height = ch;
    const g = cv.getContext('2d');
    g.fillStyle = project.settings.background || '#000';
    g.fillRect(0, 0, cw, ch);
    for (const L of layers(editor.get().project, time)) {
      const el = L.c.kind === 'text' ? null : els.current.get(keyOf(L.c));
      const img = L.c.kind === 'text' ? await loadImg(L.bitmap.url) : el;
      if (!img) continue;
      g.save();
      g.globalAlpha = Math.max(0, Math.min(1, L.tf.opacity));
      g.translate(L.cx * k, L.cy * k);
      g.rotate((L.tf.rotation * Math.PI) / 180);
      try { g.drawImage(img, (-L.w / 2) * k, (-L.h / 2) * k, L.w * k, L.h * k); } catch { /* not decodable yet */ }
      g.restore();
    }
    return cv.toDataURL('image/jpeg', 0.82).split(',')[1];
  };

  // ── gestures on the selected clip ──
  const drag = useRef(null);
  const sel = vis.find((L) => L.c.id === selection);
  const toProject = (e) => { const r = box.current.querySelector('.stage').getBoundingClientRect(); return { x: (e.clientX - r.left) / sk, y: (e.clientY - r.top) / sk }; };
  function onDown(e) {
    if (e.button !== 0) return;
    const pt = toProject(e);
    const hit = (e.target.dataset.handle && sel) || [...vis].reverse().find((L) => Math.abs(pt.x - L.cx) <= L.w / 2 && Math.abs(pt.y - L.cy) <= L.h / 2);
    if (!hit) { editor.set({ selection: null }); return; }
    if (hit.c.id !== selection) editor.set({ selection: hit.c.id });
    const tl = t - hit.c.start;
    drag.current = { before: project, id: hit.c.id, pt, tl, x: hit.tf.x, y: hit.tf.y, scale: hit.tf.scale, mode: e.target.dataset.handle ? 'scale' : 'move', cx: hit.cx, cy: hit.cy, d0: Math.hypot(pt.x - hit.cx, pt.y - hit.cy) };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function onMove(e) {
    const d = drag.current;
    if (!d) return;
    const pt = toProject(e);
    const p0 = d.before, clip = p0.clips.find((c) => c.id === d.id);
    let p = p0;
    if (d.mode === 'move') {
      let nx = d.x + pt.x - d.pt.x, ny = d.y + pt.y - d.pt.y;
      if (Math.abs(nx) < 8 / sk) nx = 0; // snap to centre
      if (Math.abs(ny) < 8 / sk) ny = 0;
      p = setProp(p, clip, 'x', Math.round(nx), d.tl);
      p = setProp(p, p.clips.find((c) => c.id === d.id), 'y', Math.round(ny), d.tl);
    } else {
      const s = Math.max(0.05, (d.scale * Math.hypot(pt.x - d.cx, pt.y - d.cy)) / Math.max(1, d.d0));
      p = setProp(p, clip, 'scale', Math.round(s * 1000) / 1000, d.tl);
    }
    preview(p);
  }
  function onUp() { if (drag.current) { commitFrom(drag.current.before); drag.current = null; } }
  const wheelBefore = useRef(null), wheelTimer = useRef(0);
  function onWheel(e) {
    if (!sel) return;
    const p = editor.get().project, clip = p.clips.find((c) => c.id === sel.c.id);
    wheelBefore.current ??= p;
    const s = Math.max(0.05, TL.valueAt(clip, 'scale', t - clip.start) * Math.pow(1.0015, -e.deltaY));
    preview(setProp(p, clip, 'scale', Math.round(s * 1000) / 1000, t - clip.start));
    clearTimeout(wheelTimer.current);
    wheelTimer.current = setTimeout(() => { commitFrom(wheelBefore.current); wheelBefore.current = null; }, 400);
  }

  return (
    <div className="preview">
      <div className="preview-box" ref={box}>
        <div className="stage" style={{ width: size.w, height: size.h, background: project.settings.background }} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onWheel={onWheel}>
          {vis.map((L) => {
            const style = { left: (L.cx - L.bw / 2) * sk, top: (L.cy - L.bh / 2) * sk, width: L.bw * sk, height: L.bh * sk, opacity: L.tf.opacity, transform: `scale(${L.tf.scale}) rotate(${L.tf.rotation}deg)`, zIndex: L.ti };
            if (L.c.kind === 'text') return <img key={L.c.id} className="layer" src={L.bitmap.url} style={style} draggable={false} alt="" />;
            if (L.m.kind === 'image') return <img key={L.c.id} className="layer" src={srcOf(L.m)} style={style} draggable={false} alt="" />;
            const key = keyOf(L.c);
            return <video key={key} ref={(el) => (el ? els.current.set(key, el) : els.current.delete(key))} data-clip={L.c.id} className="layer" src={srcOf(L.m)} style={style} preload="auto" crossOrigin="anonymous" playsInline />;
          })}
          {audible.map((c) => {
            const m = TL.mediaOf(project, c.mediaId);
            if (!m) return null;
            const key = `a:${c.id}`;
            return <audio key={key} ref={(el) => (el ? els.current.set(key, el) : els.current.delete(key))} data-clip={c.id} src={srcOf(m)} preload="auto" />;
          })}
          {sel && (
            <div className="sel-box" style={{ left: (sel.cx - sel.w / 2) * sk, top: (sel.cy - sel.h / 2) * sk, width: sel.w * sk, height: sel.h * sk, transform: `rotate(${sel.tf.rotation}deg)` }}>
              <div className="handle" data-handle="1" />
            </div>
          )}
        </div>
      </div>
      <div className="transport">
        <button className="ghost" title="Back one frame (←)" onClick={() => step(-1)}>⏮</button>
        <button className="play" title="Play / pause (Space)" onClick={toggle}>{playing ? '❚❚' : '▶'}</button>
        <button className="ghost" title="Forward one frame (→)" onClick={() => step(1)}>⏭</button>
        <span className="time">{tc(t, fps)} <span className="dim">/ {tc(TL.projectDuration(project), fps)}</span></span>
        <span className="dim small">{W}×{H} · {fps} fps</span>
        <button className="ghost small" onClick={() => seek(0)}>Start</button>
      </div>
    </div>
  );
}

const keyOf = (c) => (c.kind === 'video' ? `v:${c.trackId}:${c.mediaId}` : c.id);
const imgCache = new Map();
function loadImg(url) {
  if (imgCache.has(url)) return Promise.resolve(imgCache.get(url));
  return new Promise((res) => { const i = new Image(); i.onload = () => { imgCache.set(url, i); res(i); }; i.onerror = () => res(null); i.src = url; });
}
