// The preview: composes the frame under the playhead from the clips on the timeline, with WebGL
// (lib/gl.js), so effects, filters and transitions look as they will in the export.
// Videos play from their preview copies; the clock in playback.js leads and the elements follow.
// Each clip has its own (hidden) video element, mounted a little before it starts.
// Drag the selected clip to move it, drag its corner to scale it, scroll over it to scale it.
// With keyframes on a property, these gestures set a keyframe at the playhead.
// When a file in the media panel is opened, the source viewer takes the preview's place.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { editor, clock, preview, commitFrom, commit, toast } from '../store.js';
import * as TL from '@cutline/engine';
import { pictureFx, keyOf } from '@cutline/engine';
import { baseSize, addMediaClip } from '../actions.js';
import { toggle, step, seek, pause } from '../playback.js';
import { tc } from '../lib/format.js';
import { Compositor } from '../lib/gl.js';
import { lutSpec, onLutLoaded } from '../lib/luts.js';
import { captionCanvas, onCaptionFontsChanged } from '../lib/captions.js';
import Icon, { IconButton } from './Icon.jsx';
import { pointAt, refTo } from '../live.js';

const api = window.cutline;
const srcOf = (m) => api.media.url(m.proxy || m.path);
const PREROLL = 1.5;

// images (stills and text bitmaps) by url
const images = new Map();
let redraw = () => {};
function imageEl(url) {
  let im = images.get(url);
  if (!im) {
    im = new Image();
    if (!url.startsWith('data:')) im.crossOrigin = 'anonymous'; // WebGL needs it for files served by cutline-media://
    im.onload = () => redraw();
    im.src = url;
    images.set(url, im);
    if (images.size > 600) images.delete(images.keys().next().value);
  }
  return im;
}

// when each clip is drawn: its own time, plus the parts of transitions it takes part in
function drawRange(c, wins) {
  let s = c.start, e = TL.clipEnd(c);
  for (const w of wins) { if (w.b === c) s = Math.min(s, w.t0); if (w.a === c) e = Math.max(e, w.t1); }
  return [s, e];
}

// what to draw at time t, bottom first
export function framePlan(p, t, elOf, wins = TL.transitionWindows(p), { bypassFx = false } = {}) {
  const items = [], vis = [];
  const short = Math.min(p.settings.width, p.settings.height);
  const layerOf = (c) => {
    const tl = Math.max(0, Math.min(TL.clipDuration(c), t - c.start));
    const tf = TL.transformAt(c, tl), b = baseSize(p, c), m = c.mediaId ? TL.mediaOf(p, c.mediaId) : null;
    const el = c.kind === 'text' ? imageEl(b.bitmap.url) : m?.kind === 'image' ? imageEl(srcOf(m)) : elOf(c);
    const spec = bypassFx ? null : lutSpec(p, c.effects);
    return { type: 'layer', c, m, el, tf, bw: b.w, bh: b.h, w: b.w * tf.scale, h: b.h * tf.scale, cx: p.settings.width / 2 + tf.x, cy: p.settings.height / 2 + tf.y,
      scale: tf.scale, rotation: tf.rotation, opacity: tf.opacity, mirror: c.flip, lutSpec: spec, key: keyOf(c.effects), fx: bypassFx ? [] : pictureFx(c.effects) };
  };
  for (const tr of p.tracks) {
    if (tr.kind === 'audio' || tr.hidden) continue;
    if (tr.kind === 'caption') {
      // captions cover the frame; they are drawn by the caption engine, not picked by clicking the picture
      const W = p.settings.width, H = p.settings.height;
      for (const c of p.clips) {
        if (c.trackId !== tr.id || c.kind !== 'caption' || !(c.start <= t + 1e-6 && TL.clipEnd(c) > t + 1e-6)) continue;
        const el = captionCanvas(c, t - c.start, W, H);
        if (!el) continue;
        items.push({ type: 'layer', c, m: null, el, tf: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, bw: W, bh: H, w: W, h: H, cx: W / 2, cy: H / 2, scale: 1, rotation: 0, opacity: 1, lutSpec: null, fx: [] });
      }
      continue;
    }
    if (tr.kind === 'effect') {
      if (bypassFx) continue;
      for (const c of p.clips) {
        if (c.trackId !== tr.id || !(c.start <= t + 1e-6 && TL.clipEnd(c) > t + 1e-6)) continue;
        const tf = TL.transformAt(c, t - c.start);
        items.push({ type: 'adjust', c, lutSpec: lutSpec(p, c.effects), fx: pictureFx(c.effects), mix: tf.opacity });
      }
      continue;
    }
    const w = wins.find((x) => x.trackId === tr.id && t >= x.t0 - 1e-6 && t < x.t1 - 1e-6);
    if (w) {
      const a = w.a && layerOf(w.a), b = layerOf(w.b);
      items.push({ type: 'transition', kind: w.type, p: Math.max(0, Math.min(1, 1 - (t - w.t0) / (w.t1 - w.t0))), a, b, shortSide: short });
      if (a) vis.push(a); vis.push(b);
    }
    for (const c of p.clips) {
      if (c.trackId !== tr.id || c.kind === 'effect' || (w && (c === w.a || c === w.b)) || !(c.start <= t + 1e-6 && TL.clipEnd(c) > t + 1e-6)) continue;
      const m = c.mediaId ? TL.mediaOf(p, c.mediaId) : null;
      if (c.kind !== 'text' && (!m || m.kind === 'audio')) continue;
      const L = layerOf(c);
      items.push(L); vis.push(L);
    }
  }
  return { items, vis };
}

function setProp(p, clip, prop, v, tl) {
  if (clip.keyframes?.[prop]?.length) return TL.updateClip(p, clip.id, TL.setKeyframe(clip, prop, tl, v));
  if (prop === 'opacity') return TL.updateClip(p, clip.id, { opacity: v });
  return TL.updateClip(p, clip.id, { transform: { [prop]: v } });
}

// canvas sizes offered by the ratio menu (long side 1920, short side 1080, like CapCut)
const RATIOS = [['9:16', '9:16 · Reels, Shorts, TikTok', 1080, 1920], ['16:9', '16:9 · YouTube', 1920, 1080], ['1:1', '1:1 · Square', 1080, 1080], ['4:5', '4:5 · Feed', 1080, 1350], ['3:4', '3:4', 1080, 1440], ['21:9', '21:9 · Cinema', 2560, 1080]];
const ratioOf = (W, H) => RATIOS.find((r) => r[2] === W && r[3] === H)?.[0] || 'custom';
function setRatio(k) {
  const r = RATIOS.find((x) => x[0] === k);
  const p = editor.get().project;
  if (!r || !p) return;
  commit({ ...p, settings: { ...p.settings, width: r[2], height: r[3] } });
}

let snapshotImpl = null;
export const snapshot = (t) => (snapshotImpl ? snapshotImpl(t) : Promise.reject(new Error('preview not ready')));

export default function Preview() {
  const viewer = editor.use((s) => s.viewer);
  return viewer ? <SourceViewer key={viewer.mediaId} mediaId={viewer.mediaId} /> : <Composition />;
}

function Composition() {
  const project = editor.use((s) => s.project);
  const selection = editor.use((s) => s.selection);
  const { t, playing } = clock.use();
  const box = useRef(null), canvas = useRef(null), comp = useRef(null), els = useRef(new Map());
  const [size, setSize] = useState({ w: 640, h: 360 });
  const [glError, setGlError] = useState(null);
  const [, bump] = useState(0);
  const W = project.settings.width, H = project.settings.height, fps = project.settings.fps;
  const wins = useMemo(() => TL.transitionWindows(project), [project]);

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
  useEffect(() => { redraw = () => bump((n) => n + 1); const a = onLutLoaded(() => bump((n) => n + 1)), b = onCaptionFontsChanged(() => bump((n) => n + 1)); return () => { a(); b(); }; }, []);

  // the video clips to keep loaded: drawn now, or about to be
  const videos = project.clips.filter((c) => {
    if (c.kind !== 'video') return false;
    const m = TL.mediaOf(project, c.mediaId), tr = TL.trackOf(project, c.trackId);
    if (!m || m.kind !== 'video' || tr?.hidden) return false;
    const [s, e] = drawRange(c, wins);
    return s <= t + PREROLL && e > t;
  });
  const audible = project.clips.filter((c) => {
    const tr = TL.trackOf(project, c.trackId);
    return tr?.kind === 'audio' && !tr.muted && c.start <= t + PREROLL && TL.clipEnd(c) > t;
  });
  const elOf = (c) => els.current.get(`v:${c.id}`) || null;
  const compare = editor.use((s) => s.compare);
  const plan = framePlan(project, t, elOf, wins, { bypassFx: compare });
  const vis = plan.vis;

  // keep every media element on the clock
  useEffect(() => {
    for (const [, el] of els.current) {
      if (!el || !el.dataset.clip) continue;
      const c = project.clips.find((x) => x.id === el.dataset.clip);
      if (!c) continue;
      const m = TL.mediaOf(project, c.mediaId), tr = TL.trackOf(project, c.trackId);
      const [s, e] = el.tagName === 'VIDEO' ? drawRange(c, wins) : [c.start, TL.clipEnd(c)];
      const active = s <= t + 1e-6 && e > t;
      const maxT = Math.max(0, (m?.duration || 0) - 0.04);
      const want = Math.max(0, Math.min(maxT, TL.sourceTimeAt(c, Math.max(s, t))));
      const ownTime = c.start <= t + 1e-6 && TL.clipEnd(c) > t; // only its own part makes sound
      el.muted = !ownTime || tr?.muted || !(c.volume > 0) || m?.hasAudio === false;
      el.volume = Math.max(0, Math.min(1, TL.gainAt(c, t - c.start))); // with its fades
      if (el.readyState < 1) continue;
      const frozen = TL.sourceTimeAt(c, t) < 0 || TL.sourceTimeAt(c, t) > maxT; // a transition holds the first or last frame
      if (playing && active && !frozen) {
        el.playbackRate = c.speed || 1;
        if (el.paused) { el.currentTime = want; el.play().catch(() => {}); } else if (Math.abs(el.currentTime - want) > 0.25) el.currentTime = want;
      } else {
        if (!el.paused) el.pause();
        if (Math.abs(el.currentTime - want) > 0.5 / fps) el.currentTime = want;
      }
    }
  });

  // ── draw ──
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cw = Math.max(2, Math.min(W, Math.round(size.w * dpr))), ch = Math.max(2, Math.round((cw * H) / W));
  const bg = useMemo(() => { const n = parseInt((project.settings.background || '#000000').slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; }, [project.settings.background]);
  const draw = (pl) => {
    const cv = canvas.current;
    if (!cv) return;
    try {
      if (!comp.current) comp.current = new Compositor(cv);
      const C = comp.current;
      const resolve = (it) => (it ? { ...it, lut: it.lutSpec ? C.lutFor(it.lutSpec.key, it.lutSpec.build) : null } : it);
      const items = pl.items.map((it) => (it.type === 'transition' ? { ...it, a: resolve(it.a), b: resolve(it.b) } : resolve(it)));
      C.render(items, { projectW: W, bg });
    } catch (e) { setGlError(String(e.message || e)); }
  };
  useEffect(() => { if (canvas.current) { canvas.current.width = cw; canvas.current.height = ch; } }, [cw, ch]);
  useEffect(() => { draw(plan); });
  // a paused video that finished seeking needs a new frame
  const onFrame = () => { if (!clock.get().playing) bump((n) => n + 1); };

  // ── composing a still for the assistant and the home page ──
  snapshotImpl = async (time) => {
    clock.set({ t: time, playing: false });
    // wait until every video drawn at that time shows the right frame (a new one loads, then seeks)
    const p = editor.get().project;
    const ws = TL.transitionWindows(p);
    const settled = () => p.clips.every((c) => {
      const el = els.current.get(`v:${c.id}`);
      if (!el) return true;
      const [s, e] = drawRange(c, ws);
      if (!(s <= time + 1e-6 && e > time)) return true;
      const m = TL.mediaOf(p, c.mediaId);
      const want = Math.max(0, Math.min(Math.max(0, (m?.duration || 0) - 0.04), TL.sourceTimeAt(c, time)));
      return el.readyState >= 2 && !el.seeking && Math.abs(el.currentTime - want) < 1 / fps;
    });
    for (let i = 0, ok = 0; i < 80 && ok < 2; i++) { await new Promise((r) => setTimeout(r, 75)); ok = settled() ? ok + 1 : 0; }
    draw(framePlan(p, time, elOf));
    const out = document.createElement('canvas');
    out.width = 768; out.height = Math.round((768 * H) / W);
    out.getContext('2d').drawImage(canvas.current, 0, 0, out.width, out.height);
    return out.toDataURL('image/jpeg', 0.82).split(',')[1];
  };

  // ── gestures on the selected clip ──
  const drag = useRef(null);
  const sel = vis.find((L) => L.c.id === selection);
  const toProject = (e) => { const r = box.current.querySelector('.stage').getBoundingClientRect(); return { x: (e.clientX - r.left) / sk, y: (e.clientY - r.top) / sk }; };
  const marking = editor.use((s) => s.marking), [area, setArea] = useState(null);
  const inFrame = (pt) => ({ x: Math.max(0, Math.min(1, pt.x / W)), y: Math.max(0, Math.min(1, pt.y / H)) });
  function onDown(e) {
    if (e.button !== 0) return;
    const pt = toProject(e);
    if (marking) { pause(); const f = inFrame(pt); drag.current = { mode: 'area', f }; setArea({ ...f, w: 0, h: 0 }); e.currentTarget.setPointerCapture(e.pointerId); return; }
    const hit = (e.target.dataset.handle && sel) || [...vis].reverse().find((L) => Math.abs(pt.x - L.cx) <= L.w / 2 && Math.abs(pt.y - L.cy) <= L.h / 2);
    if (!hit) { editor.set({ selection: null }); return; }
    if (hit.c.id !== selection) editor.set({ selection: hit.c.id });
    const tl = t - hit.c.start;
    drag.current = { before: project, id: hit.c.id, pt, tl, x: hit.tf.x, y: hit.tf.y, scale: hit.tf.scale, mode: e.target.dataset.handle || 'move', rot: hit.tf.rotation, a0: Math.atan2(pt.y - hit.cy, pt.x - hit.cx), cx: hit.cx, cy: hit.cy, d0: Math.hypot(pt.x - hit.cx, pt.y - hit.cy) };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function onMove(e) {
    const d = drag.current;
    if (!d) return;
    const pt = toProject(e);
    if (d.mode === 'area') { const f = inFrame(pt); setArea({ x: Math.min(f.x, d.f.x), y: Math.min(f.y, d.f.y), w: Math.abs(f.x - d.f.x), h: Math.abs(f.y - d.f.y) }); return; }
    const p0 = d.before, clip = p0.clips.find((c) => c.id === d.id);
    let p = p0;
    if (d.mode === 'move') {
      let nx = d.x + pt.x - d.pt.x, ny = d.y + pt.y - d.pt.y;
      if (Math.abs(nx) < 8 / sk) nx = 0; // snap to centre
      if (Math.abs(ny) < 8 / sk) ny = 0;
      p = setProp(p, clip, 'x', Math.round(nx), d.tl);
      p = setProp(p, p.clips.find((c) => c.id === d.id), 'y', Math.round(ny), d.tl);
    } else if (d.mode === 'rotate') {
      let r = d.rot + ((Math.atan2(pt.y - d.cy, pt.x - d.cx) - d.a0) * 180) / Math.PI;
      r = ((r + 540) % 360) - 180;
      const q = Math.round(r / 45) * 45;
      p = setProp(p, clip, 'rotation', Math.abs(r - q) < 3 ? (q === -180 ? 180 : q) : Math.round(r * 10) / 10, d.tl);
    } else {
      const s = Math.max(0.05, (d.scale * Math.hypot(pt.x - d.cx, pt.y - d.cy)) / Math.max(1, d.d0));
      p = setProp(p, clip, 'scale', Math.round(s * 1000) / 1000, d.tl);
    }
    preview(p);
  }
  function onUp() {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.mode !== 'area') { commitFrom(d.before); return; }
    editor.set({ marking: false });
    // a click marks a small spot around the pointer
    const a = area && area.w > 0.02 && area.h > 0.02 ? area : { x: Math.max(0, d.f.x - 0.06), y: Math.max(0, d.f.y - 0.06), w: 0.12, h: 0.12 };
    const mx = (a.x + a.w / 2) * W, my = (a.y + a.h / 2) * H, on = [...vis].reverse().find((L) => Math.abs(mx - L.cx) <= L.w / 2 && Math.abs(my - L.cy) <= L.h / 2);
    setArea(null);
    pointAt(refTo.area(clock.get().t, a, on?.c.id));
  }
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
          <canvas ref={canvas} className="gl" style={{ width: size.w, height: size.h }} />
          {glError && <div className="gl-error">{glError}</div>}
          <div className="media-pool" aria-hidden>
            {videos.map((c) => {
              const m = TL.mediaOf(project, c.mediaId), key = `v:${c.id}`;
              return <video key={key} ref={(el) => (el ? els.current.set(key, el) : els.current.delete(key))} data-clip={c.id} src={srcOf(m)} preload="auto" crossOrigin="anonymous" playsInline onSeeked={onFrame} onLoadedData={onFrame} onLoadedMetadata={onFrame} />;
            })}
            {audible.map((c) => {
              const m = TL.mediaOf(project, c.mediaId);
              if (!m) return null;
              const key = `a:${c.id}`;
              return <audio key={key} ref={(el) => (el ? els.current.set(key, el) : els.current.delete(key))} data-clip={c.id} src={srcOf(m)} preload="auto" />;
            })}
          </div>
          {sel && !playing && !marking && (
            <div className="sel-box" style={{ left: (sel.cx - sel.w / 2) * sk, top: (sel.cy - sel.h / 2) * sk, width: sel.w * sk, height: sel.h * sk, transform: `rotate(${sel.tf.rotation}deg)` }}>
              {['tl', 'tr', 'bl', 'br'].map((k) => <div key={k} className={`handle ${k}`} data-handle="scale" />)}
              <div className="handle rot" data-handle="rotate" title="Rotate" />
            </div>
          )}
          {marking && <div className="mark-hint">Drag over the part you mean</div>}
          {area && <div className="mark-area" style={{ left: area.x * size.w, top: area.y * size.h, width: area.w * size.w, height: area.h * size.h }} />}
        </div>
        {sel && !playing && !marking && <button className="ask-here" style={{ left: `clamp(8px, calc(50% + ${Math.round((sel.cx - W / 2) * sk)}px), calc(100% - 70px))`, top: `clamp(8px, calc(50% + ${Math.round((sel.cy + sel.h / 2 - H / 2) * sk + 10)}px), calc(100% - 36px))` }} onClick={() => pointAt(refTo.clip(project, sel.c))} title="Ask the assistant about this (Ctrl+K)"><Icon name="sparkle" size={13} /> Ask</button>}
      </div>
      <div className="transport">
        <span className="time">{tc(t, fps)} <span className="dim">/ {tc(TL.projectDuration(project), fps)}</span></span>
        <span className="mid">
          <IconButton icon="back" title="Back one frame (←)" onClick={() => step(-1)} />
          <IconButton icon={playing ? 'pause' : 'play'} className="play" size={18} title={playing ? 'Pause (Space)' : 'Play (Space)'} onClick={toggle} />
          <IconButton icon="forward" title="Forward one frame (→)" onClick={() => step(1)} />
        </span>
        <span className="end">
          <IconButton icon="area" title="Point at a part of the picture" on={marking} onClick={() => editor.set({ marking: !marking })} />
          <IconButton icon="filters" title="Before: hold to see the picture without colour, filters and effects" on={compare}
            onPointerDown={() => editor.set({ compare: true })} onPointerUp={() => editor.set({ compare: false })} onPointerLeave={() => compare && editor.set({ compare: false })} />
          <select className="ratio quiet" value={ratioOf(W, H)} aria-label="Canvas size" title={`${W}×${H} at ${fps} frames a second`} onChange={(e) => setRatio(e.target.value)}>
            {RATIOS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
            {ratioOf(W, H) === 'custom' && <option value="custom">{W}×{H}</option>}
          </select>
          <IconButton icon="full" title="Full screen" onClick={() => box.current?.requestFullscreen?.()} />
        </span>
      </div>
    </div>
  );
}

// ── the source viewer: a file from the media panel, with its own player, in and out points ──
function SourceViewer({ mediaId }) {
  const project = editor.use((s) => s.project);
  const m = TL.mediaOf(project, mediaId);
  const el = useRef(null);
  const [st, setSt] = useState({ t: 0, playing: false });
  const [inOut, setInOut] = useState({ in: null, out: null });
  const thumb = editor.use((s) => s.thumbs?.[mediaId]);
  const close = () => editor.set({ viewer: null });
  const dur = m?.kind === 'image' ? 5 : m?.duration || 0;
  const fps = m?.fps || project.settings.fps;
  useEffect(() => { pause(); }, []);
  useEffect(() => {
    if (!el.current || m?.kind === 'image') return;
    let raf = 0;
    const tick = () => { const v = el.current; if (v) setSt({ t: v.currentTime, playing: !v.paused }); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [m?.kind]);
  const go = (x) => { if (el.current) el.current.currentTime = Math.max(0, Math.min(dur, x)); };
  const play = () => { const v = el.current; if (!v) return; if (v.paused) { if (inOut.out != null && v.currentTime >= inOut.out - 0.02) v.currentTime = inOut.in ?? 0; v.play().catch(() => {}); } else v.pause(); };
  useEffect(() => {
    const v = el.current;
    if (!v || inOut.out == null) return;
    if (st.playing && st.t >= inOut.out) v.pause();
  }, [st, inOut.out]);
  const add = () => {
    const a = inOut.in ?? 0, b = inOut.out ?? dur;
    try { addMediaClip(m.id, clock.get().t, undefined, m.kind === 'image' ? {} : { in: Math.min(a, b), out: Math.max(a, b) }); toast(`Added ${m.name} at the playhead`); close(); } catch (e) { toast(e.message, 'error'); }
  };
  useEffect(() => {
    const onKey = (e) => {
      const tag = e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const k = e.key.toLowerCase();
      let used = true;
      if (k === ' ') play();
      else if (k === 'i') { const now = el.current?.currentTime ?? 0; setInOut((s) => ({ ...s, in: now })); }
      else if (k === 'o') { const now = el.current?.currentTime ?? dur; setInOut((s) => ({ ...s, out: now })); }
      else if (k === 'escape') close();
      else if (k === 'arrowleft') go((el.current?.currentTime || 0) - (e.shiftKey ? 1 : 1 / fps));
      else if (k === 'arrowright') go((el.current?.currentTime || 0) + (e.shiftKey ? 1 : 1 / fps));
      else if (k === 'enter') add();
      else used = false;
      if (used) { e.preventDefault(); e.stopImmediatePropagation(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
  if (!m) return <div className="preview"><div className="preview-box"><p className="dim">That file is no longer in the project.</p><button onClick={close}>Back to the timeline</button></div></div>;
  const a = inOut.in, b = inOut.out;
  return (
    <div className="preview viewer">
      <div className="viewer-head">
        <span className="badge b-video">{m.kind}</span>
        <b className="vname" title={m.path}>{m.name}</b>
        <span className="dim small">{m.width ? `${m.width}×${m.height}` : ''}{m.fps ? ` · ${Math.round(m.fps * 100) / 100} fps` : ''}{m.kind !== 'image' ? ` · ${tc(dur, fps)}` : ''}{m.codec ? ` · ${m.codec}` : ''}</span>
        <span className="grow" />
        <button className="ghost" onClick={close} title="Back to the timeline (Esc)"><Icon name="close" size={14} /> Timeline</button>
      </div>
      <div className="preview-box viewer-box">
        {m.kind === 'video' && <video ref={el} src={srcOf(m)} className="viewer-media" preload="auto" crossOrigin="anonymous" playsInline onClick={play} />}
        {m.kind === 'audio' && <div className="viewer-audio">{thumb ? <img src={thumb} alt="" /> : <Icon name="audio" size={40} />}<audio ref={el} src={srcOf(m)} preload="auto" /></div>}
        {m.kind === 'image' && <img src={srcOf(m)} className="viewer-media" alt="" />}
      </div>
      {m.kind !== 'image' && (
        <div className="viewer-scrub">
          <div className="scrub-track" onPointerDown={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const at = (ev) => go(((ev.clientX - r.left) / r.width) * dur);
            at(e);
            const mv = (ev) => at(ev), up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
            window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
          }}>
            {(a != null || b != null) && <div className="scrub-range" style={{ left: `${((a ?? 0) / dur) * 100}%`, width: `${(((b ?? dur) - (a ?? 0)) / dur) * 100}%` }} />}
            <div className="scrub-head" style={{ left: `${(st.t / Math.max(0.001, dur)) * 100}%` }} />
          </div>
        </div>
      )}
      <div className="transport">
        {m.kind !== 'image' && <>
          <IconButton icon="back" title="Back one frame (←)" onClick={() => go(st.t - 1 / fps)} />
          <IconButton icon={st.playing ? 'pause' : 'play'} className="play" size={18} title="Play or pause (Space)" onClick={play} />
          <IconButton icon="forward" title="Forward one frame (→)" onClick={() => go(st.t + 1 / fps)} />
          <span className="time">{tc(st.t, fps)}</span>
          <button className="ghost small" title="Mark in (I)" onClick={() => setInOut((s) => ({ ...s, in: st.t }))}>[ In{a != null ? ` ${tc(a, fps)}` : ''}</button>
          <button className="ghost small" title="Mark out (O)" onClick={() => setInOut((s) => ({ ...s, out: st.t }))}>Out{b != null ? ` ${tc(b, fps)}` : ''} ]</button>
          {(a != null || b != null) && <button className="ghost small" onClick={() => setInOut({ in: null, out: null })}>Clear</button>}
        </>}
        <span className="grow" />
        <button className="primary" onClick={add} title="Add to the timeline at the playhead (Enter)">+ Add {a != null || b != null ? `${tc(Math.abs((b ?? dur) - (a ?? 0)), fps)} ` : ''}to timeline</button>
      </div>
    </div>
  );
}
