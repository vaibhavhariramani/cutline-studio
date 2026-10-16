// The timeline: tracks as rows, clips as blocks. Drag a clip to move it (also to another track
// of the same kind), drag its edges to trim, click the ruler or an empty spot to move the
// playhead. Ctrl + wheel zooms. Edges snap to the playhead and to other clips.
import { useEffect, useRef, useState } from 'react';
import { editor, clock, preview, commitFrom, commit, quiet, toast } from '../store.js';
import * as TL from '../shared/timeline.js';
import { seek, pause } from '../playback.js';
import { addMediaClip, splitAtPlayhead, deleteSelection } from '../actions.js';
import { short, clamp } from '../lib/format.js';

const HEAD = 168;
const ROW_H = { video: 46, text: 34, audio: 34 };

function Playhead({ pps }) {
  const t = clock.use((s) => s.t);
  return <div className="playhead" style={{ left: HEAD + t * pps }} />;
}

function Ruler({ pps, width, onScrub }) {
  const step = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find((s) => s * pps >= 70) || 600;
  const ticks = [];
  for (let s = 0; s * pps < width; s += step) ticks.push(s);
  return (
    <div className="ruler" onPointerDown={onScrub}>
      <div className="ruler-head" />
      {ticks.map((s) => <div key={s} className="tick" style={{ left: HEAD + s * pps }}><span>{short(s)}</span></div>)}
    </div>
  );
}

export default function Timeline() {
  const project = editor.use((s) => s.project);
  const selection = editor.use((s) => s.selection);
  const [pps, setPps] = useState(project.view?.pxPerSec || 60);
  const scroller = useRef(null), drag = useRef(null);
  const [ghost, setGhost] = useState(null);
  const dur = TL.projectDuration(project);
  const width = Math.max(dur + 30, 60) * pps + HEAD;
  const fps = project.settings.fps;

  useEffect(() => { const id = setTimeout(() => quiet({ ...editor.get().project, view: { ...editor.get().project.view, pxPerSec: pps } }), 600); return () => clearTimeout(id); }, [pps]);
  // keep the playhead in view while playing
  useEffect(() => clock.subscribe(({ t, playing }) => {
    const el = scroller.current;
    if (!el || !playing) return;
    const x = HEAD + t * pps;
    if (x > el.scrollLeft + el.clientWidth - 60 || x < el.scrollLeft + HEAD) el.scrollLeft = x - HEAD - 40;
  }), [pps]);

  const rows = [...project.tracks.filter((t) => t.kind !== 'audio').reverse(), ...project.tracks.filter((t) => t.kind === 'audio')];
  const timeAt = (clientX) => { const r = scroller.current.getBoundingClientRect(); return Math.max(0, (clientX - r.left + scroller.current.scrollLeft - HEAD) / pps); };
  const edges = (skipId) => {
    const e = [0, clock.get().t];
    for (const c of project.clips) if (c.id !== skipId) e.push(c.start, TL.clipEnd(c));
    return e;
  };
  const snapT = (t, skipId) => {
    let best = TL.snap(t, fps), bd = 8 / pps;
    for (const e of edges(skipId)) if (Math.abs(e - t) < bd) { bd = Math.abs(e - t); best = e; }
    return best;
  };

  function onScrub(e) {
    pause();
    seek(timeAt(e.clientX));
    const move = (ev) => seek(timeAt(ev.clientX));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  }

  function onClipDown(e, c) {
    if (e.button !== 0) return;
    e.stopPropagation();
    editor.set({ selection: c.id });
    const tr = TL.trackOf(project, c.trackId);
    if (tr?.locked) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    const mode = x < 7 ? 'l' : x > r.width - 7 ? 'r' : 'move';
    drag.current = { mode, c, before: project, x0: e.clientX, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function onClipMove(e) {
    const d = drag.current;
    if (!d) return;
    const dt = (e.clientX - d.x0) / pps;
    if (!d.moved && Math.abs(e.clientX - d.x0) < 3) return;
    d.moved = true;
    const c = d.c, p0 = d.before, sp = c.speed || 1, dur0 = TL.clipDuration(c);
    const m = c.mediaId ? TL.mediaOf(p0, c.mediaId) : null;
    const limited = m && m.kind !== 'image'; // video and audio cannot run past their source
    let patch = null, trackId = c.trackId;
    if (d.mode === 'move') {
      let s = snapT(c.start + dt, c.id);
      const sEnd = snapT(c.start + dt + dur0, c.id);
      if (Math.abs(sEnd - (c.start + dt + dur0)) < Math.abs(s - (c.start + dt))) s = sEnd - dur0;
      s = Math.max(0, s);
      const row = document.elementsFromPoint(e.clientX, e.clientY).find((el) => el.dataset?.track);
      const target = row && TL.trackOf(p0, row.dataset.track);
      if (target && target.kind === TL.trackOf(p0, c.trackId).kind) trackId = target.id;
      if (TL.overlaps(p0, trackId, s, s + dur0, c.id)) return;
      patch = { start: s, trackId };
    } else if (d.mode === 'l') {
      const end = TL.clipEnd(c);
      let s = clamp(snapT(c.start + dt, c.id), 0, end - 1 / fps);
      if (limited) s = Math.max(s, c.start - c.in / sp);
      if (TL.overlaps(p0, c.trackId, s, end, c.id)) return;
      patch = limited ? { start: s, in: c.in + (s - c.start) * sp } : { start: s, in: 0, out: end - s };
    } else {
      let e2 = Math.max(c.start + 1 / fps, snapT(TL.clipEnd(c) + dt, c.id));
      if (limited) e2 = Math.min(e2, c.start + (m.duration - c.in) / sp);
      if (TL.overlaps(p0, c.trackId, c.start, e2, c.id)) return;
      patch = { out: c.in + (e2 - c.start) * sp };
    }
    preview(TL.updateClip(p0, c.id, patch));
  }
  function onClipUp() {
    const d = drag.current;
    drag.current = null;
    if (d?.moved) commitFrom(d.before);
  }

  function onRowDown(e) {
    if (e.target.classList.contains('row-lane')) { editor.set({ selection: null }); onScrub(e); }
  }
  function onDrop(e, tr) {
    e.preventDefault();
    setGhost(null);
    const id = e.dataTransfer.getData('application/x-cutline-media');
    if (!id) return;
    const m = TL.mediaOf(project, id);
    if (!m) return;
    const want = m.kind === 'audio' ? 'audio' : 'video';
    try { addMediaClip(id, snapT(timeAt(e.clientX)), tr.kind === want ? tr.id : undefined); } catch (err) { toast(err.message, 'error'); }
  }
  function onWheel(e) {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const el = scroller.current, t = timeAt(e.clientX);
    const next = clamp(pps * Math.pow(1.0018, -e.deltaY), 2, 600);
    setPps(next);
    requestAnimationFrame(() => { el.scrollLeft = HEAD + t * next - (e.clientX - el.getBoundingClientRect().left); });
  }
  useEffect(() => {
    const el = scroller.current;
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });

  const setTrack = (id, patch) => commit({ ...project, tracks: project.tracks.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
  const removeTrack = (tr) => {
    if (project.clips.some((c) => c.trackId === tr.id)) { toast('Empty the track before removing it.', 'error'); return; }
    commit({ ...project, tracks: project.tracks.filter((t) => t.id !== tr.id) });
  };
  const addTrack = (kind) => {
    const n = project.tracks.filter((t) => t.kind === kind).length + 1;
    commit({ ...project, tracks: TL.insertTrack(project.tracks, { id: TL.uid(kind[0]), kind, name: `${kind === 'video' ? 'Video' : kind === 'text' ? 'Text' : 'Audio'} ${n}` }) });
  };

  const selClip = project.clips.find((c) => c.id === selection);
  return (
    <div className="timeline">
      <div className="tl-toolbar">
        <button onClick={splitAtPlayhead} title="Split at playhead (S)">✂ Split</button>
        <button onClick={deleteSelection} disabled={!selection} title="Delete (Del)">🗑 Delete</button>
        <span className="sep" />
        <button onClick={() => addTrack('video')}>+ Video track</button>
        <button onClick={() => addTrack('text')}>+ Text track</button>
        <button onClick={() => addTrack('audio')}>+ Audio track</button>
        <span className="grow" />
        <span className="dim small">{project.clips.length} clips · {short(dur)}</span>
        <button onClick={() => setPps(clamp((scroller.current.clientWidth - HEAD - 40) / Math.max(1, dur), 2, 600))}>Fit</button>
        <input type="range" min="0" max="1" step="0.001" value={Math.log(pps / 2) / Math.log(300)} onChange={(e) => setPps(2 * Math.pow(300, Number(e.target.value)))} title="Zoom (Ctrl + wheel)" />
      </div>
      <div className="tl-scroll" ref={scroller}>
        <div className="tl-inner" style={{ width }}>
          <Ruler pps={pps} width={width} onScrub={onScrub} />
          {rows.map((tr) => (
            <div key={tr.id} className={`row k-${tr.kind}${ghost === tr.id ? ' drop' : ''}`} style={{ height: ROW_H[tr.kind] }} data-track={tr.id}
              onPointerDown={onRowDown} onDragOver={(e) => { e.preventDefault(); setGhost(tr.id); }} onDragLeave={() => setGhost(null)} onDrop={(e) => onDrop(e, tr)}>
              <div className="row-head">
                <span className="tname" title={tr.name}>{tr.kind === 'video' ? '🎞' : tr.kind === 'text' ? 'T' : '♪'} {tr.name}</span>
                {tr.kind === 'audio'
                  ? <button className={`tiny${tr.muted ? ' on' : ''}`} title="Mute" onClick={() => setTrack(tr.id, { muted: !tr.muted })}>{tr.muted ? '🔇' : '🔈'}</button>
                  : <button className={`tiny${tr.hidden ? ' on' : ''}`} title="Hide" onClick={() => setTrack(tr.id, { hidden: !tr.hidden })}>{tr.hidden ? '🚫' : '👁'}</button>}
                <button className={`tiny${tr.locked ? ' on' : ''}`} title="Lock" onClick={() => setTrack(tr.id, { locked: !tr.locked })}>{tr.locked ? '🔒' : '🔓'}</button>
                <button className="tiny" title="Remove empty track" onClick={() => removeTrack(tr)}>✕</button>
              </div>
              <div className="row-lane" data-track={tr.id}>
                {project.clips.filter((c) => c.trackId === tr.id).map((c) => {
                  const w = Math.max(3, TL.clipDuration(c) * pps);
                  const m = c.mediaId ? TL.mediaOf(project, c.mediaId) : null;
                  const kfs = c.id === selection ? [...new Set(Object.values(c.keyframes || {}).flat().map((k) => k.t))] : [];
                  return (
                    <div key={c.id} className={`clip c-${c.kind}${c.id === selection ? ' sel' : ''}${m?.missing ? ' missing' : ''}`} style={{ left: c.start * pps, width: w }}
                      onPointerDown={(e) => onClipDown(e, c)} onPointerMove={onClipMove} onPointerUp={onClipUp} title={`${c.label || m?.name || ''}\n${short(c.start)} → ${short(TL.clipEnd(c))}`}>
                      {w > 24 && <span className="clabel">{c.kind === 'text' ? c.text?.content?.replace(/\*/g, '') : c.label || m?.name}</span>}
                      {kfs.map((t) => <i key={t} className="kf" style={{ left: t * pps - 4 }} />)}
                      {Object.keys(c.keyframes || {}).length > 0 && c.id !== selection && w > 30 && <i className="kf-dot" />}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
          <Playhead pps={pps} />
          {selClip && <div className="sel-range" style={{ left: HEAD + selClip.start * pps, width: TL.clipDuration(selClip) * pps }} />}
        </div>
      </div>
    </div>
  );
}
