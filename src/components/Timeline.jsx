// The timeline: tracks as rows, clips as blocks. Drag a clip to move it (also to another track
// of the same kind), drag its edges to trim, click the ruler or an empty spot to move the
// playhead. Ctrl + wheel zooms. Edges snap to the playhead and to other clips.
import { useEffect, useRef, useState } from 'react';
import { editor, clock, preview, commitFrom, commit, quiet, toast } from '../store.js';
import * as TL from '@cutline/engine';
import { seek, pause } from '../playback.js';
import { addMediaClip, splitAtPlayhead, deleteSelection, rippleDeleteSelection, trimAtPlayhead, applyLibraryItem, transitionTarget, duplicateClip, flipSelection, canFlip, freezeFrame, toggleMarker, cutTimes } from '../actions.js';
import { undo, redo } from '../store.js';
import Icon, { IconButton } from './Icon.jsx';
import Menu from './Menu.jsx';
import { pointAt, refTo } from '../live.js';
import { transitionById } from '@cutline/engine';
import { short, clamp, errText } from '../lib/format.js';

const HEAD = 132;
const ROW_H = { video: 68, text: 26, caption: 26, effect: 26, audio: 44 };
const STRIP = 16; // the name above a clip's pictures or sound
const CODE = { video: 'V', text: 'T', caption: 'C', effect: 'E', audio: 'A' };

// what a clip shows inside its block: a filmstrip of its frames and/or the waveform of its sound, for the
// part of the file it plays (CapCut-style). Frames are tiles of one sprite made once per file.
function ClipArt({ c, m, w, h, pps, strip, thumb }) {
  if (m?.kind === 'image' && thumb) return <span className="clip-art" aria-hidden><i className="still" style={{ backgroundImage: `url("${thumb}")` }} /></span>;
  if (!m || !strip) return null;
  const D = m.duration || strip.film?.duration || strip.wave?.duration || 1;
  const sp = c.speed || 1;
  const out = [];
  const film = c.kind === 'video' && m.kind === 'video' ? strip.film : null;
  const wave = strip.wave;
  const waveH = film ? Math.round(h * 0.3) : h;
  if (film) {
    const fh = h - (wave ? waveH : 0);
    let slotW = Math.max(12, (film.tileW * fh) / film.tileH);
    if (w / slotW > 160) slotW = w / 160;
    const n = Math.ceil(w / slotW);
    for (let i = 0; i < n; i++) {
      const src = c.in + ((i + 0.5) * slotW / pps) * sp;
      const idx = Math.max(0, Math.min(film.tiles - 1, Math.floor((src / D) * film.tiles)));
      out.push(<i key={i} className="film-tile" style={{ left: i * slotW, width: slotW + 0.5, height: fh, backgroundImage: `url("${film.url}")`, backgroundSize: `${film.tiles * slotW}px ${fh}px`, backgroundPosition: `${-idx * slotW}px 0` }} />);
    }
  }
  if (wave && (c.kind === 'audio' || m.hasAudio)) {
    const full = ((D / sp) * pps);
    out.push(<i key="wave" className="wave" style={{ height: waveH, backgroundImage: `url("${wave.url}")`, backgroundSize: `${full}px ${waveH}px`, backgroundPosition: `${-(c.in / sp) * pps}px 0` }} />);
  }
  return <span className="clip-art" aria-hidden>{out}</span>;
}

function Playhead({ pps }) {
  const t = clock.use((s) => s.t);
  return <div className="playhead" style={{ left: HEAD + t * pps }}><i /></div>;
}

// markers on the ruler: click one to go to it, right-click to remove it
function Markers({ list, pps }) {
  return list.map((m) => (
    <button key={m.id} className={`marker${m.kind === 'beat' ? ' beat' : ''}`} style={{ left: HEAD + m.t * pps }} title={`${m.label || (m.kind === 'beat' ? 'Beat' : 'Marker')} · ${short(m.t)} (right-click to remove)`}
      onPointerDown={(e) => { e.stopPropagation(); if (e.button === 0) { pause(); seek(m.t); } }}
      onContextMenu={(e) => { e.preventDefault(); const p = editor.get().project; commit({ ...p, markers: p.markers.filter((x) => x.id !== m.id) }); }}>
      {m.label && <span>{m.label}</span>}
    </button>
  ));
}

const clockTime = (s, step) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}${step < 1 ? `.${Math.round((s % 1) * 10)}` : ''}`;
function Ruler({ pps, width, onScrub, markers }) {
  const step = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find((s) => s * pps >= 70) || 600;
  const ticks = [];
  for (let s = 0; s * pps < width; s += step) ticks.push(s);
  return (
    <div className="ruler" onPointerDown={onScrub}>
      <div className="ruler-head" />
      <div className="minor" style={{ left: HEAD, backgroundSize: `${(step * pps) / 5}px 100%` }} />
      {ticks.map((s) => <div key={s} className="tick" style={{ left: HEAD + s * pps }}><span>{clockTime(s, step)}</span></div>)}
      <Markers list={markers} pps={pps} />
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

  useEffect(() => { const id = setTimeout(() => { const p = editor.get().project; if (p && p.view?.pxPerSec !== pps) quiet({ ...p, view: { ...p.view, pxPerSec: pps } }); }, 600); return () => clearTimeout(id); }, [pps]);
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
    for (const m of project.markers || []) e.push(m.t);
    return e;
  };
  const snapT = (t, skipId) => {
    if (!editor.get().snap) return TL.snap(t, fps);
    let best = TL.snap(t, fps), bd = 8 / pps;
    for (const e of edges(skipId)) if (Math.abs(e - t) < bd) { bd = Math.abs(e - t); best = e; }
    return best;
  };

  function onScrub(e) {
    if (e.button !== 0) return;
    pause();
    if (e.shiftKey) { // mark a stretch of time
      const a0 = snapT(timeAt(e.clientX));
      const mark = (ev) => { const b = snapT(timeAt(ev.clientX)); if (Math.abs(b - a0) > 1 / fps) editor.set({ stretch: { a: Math.min(a0, b), b: Math.max(a0, b) } }); };
      const end = () => { window.removeEventListener('pointermove', mark); window.removeEventListener('pointerup', end); };
      window.addEventListener('pointermove', mark); window.addEventListener('pointerup', end);
      return;
    }
    if (editor.get().stretch) editor.set({ stretch: null });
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
      if (c.kind === 'caption') patch = { start: s, ...TL.captionPart(c, s - c.start, dur0) }; // the words stay where they are said
      else patch = limited ? { start: s, in: c.in + (s - c.start) * sp } : { start: s, in: 0, out: end - s };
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
    const fx = e.dataTransfer.getData('application/x-cutline-fx');
    if (fx) { dropFx(e, tr, JSON.parse(fx)); return; }
    const id = e.dataTransfer.getData('application/x-cutline-media');
    if (!id) return;
    const m = TL.mediaOf(project, id);
    if (!m) return;
    const want = m.kind === 'audio' ? 'audio' : 'video';
    try { addMediaClip(id, snapT(timeAt(e.clientX)), tr.kind === want ? tr.id : undefined); } catch (err) { toast(err.message, 'error'); }
  }
  // a filter, LUT, effect or transition from the library: onto the clip under the pointer, or at that time
  function dropFx(e, tr, item) {
    const t = snapT(timeAt(e.clientX));
    const el = document.elementsFromPoint(e.clientX, e.clientY).find((x) => x.dataset?.clip);
    let c = el && project.clips.find((x) => x.id === el.dataset.clip);
    try {
      if (item.kind === 'transition') {
        if (c && c.kind !== 'effect' && c.kind !== 'audio') {
          // the right part of a clip means the cut after it
          const r = el.getBoundingClientRect();
          const next = project.clips.find((x) => x.trackId === c.trackId && x.id !== c.id && Math.abs(x.start - TL.clipEnd(c)) < 0.02);
          if (next && e.clientX > r.left + r.width * 0.6) c = next;
        } else c = tr.kind !== 'audio' && tr.kind !== 'effect' ? transitionTarget(project, tr.id, t) : null;
        if (!c) { toast('Drop a transition on a video, image or text clip, near the cut it should go on.', 'error'); return; }
        applyLibraryItem(item, { clipId: c.id });
        toast(`${transitionById(item.id)?.name} into "${c.label || c.kind}"`);
        return;
      }
      if (c && c.kind !== 'audio') { applyLibraryItem(item, { clipId: c.id }); toast(`Added to "${c.label || c.kind}"`); }
      else { applyLibraryItem(item, { start: t, trackId: tr.kind === 'effect' ? tr.id : undefined }); toast('Added an effect clip: it changes everything on the tracks below it'); }
    } catch (err) { toast(err.message, 'error'); }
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
    commit({ ...project, tracks: TL.insertTrack(project.tracks, { id: TL.uid(kind[0]), kind, name: `${TL.TRACK_NAME[kind]} ${n}` }) });
  };

  const flash = editor.use((s) => s.flash), stretch = editor.use((s) => s.stretch), snapOn = editor.use((s) => s.snap), canUndo = editor.use((s) => s.past.length > 0), canRedo = editor.use((s) => s.future.length > 0);
  const [menu, setMenu] = useState(null);
  // what the agent just changed is brought into view
  useEffect(() => {
    const el = scroller.current, c = flash && project.clips.find((x) => x.id === flash.ids[0]);
    if (!c) return;
    const x = HEAD + c.start * pps;
    if (x < el.scrollLeft + HEAD || x > el.scrollLeft + el.clientWidth - 40) el.scrollTo({ left: Math.max(0, x - HEAD - 80), behavior: 'smooth' });
    el.querySelector(`[data-clip="${c.id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [flash?.at]);
  const freeze = () => freezeFrame().catch((e) => toast(errText(e), 'error'));
  const clipMenu = (e, c) => {
    e.preventDefault(); e.stopPropagation();
    editor.set({ selection: c.id });
    const locked = TL.trackOf(project, c.trackId)?.locked;
    setMenu({ at: { x: e.clientX, y: e.clientY }, items: [
      { icon: 'sparkle', label: 'Ask about this', key: 'Ctrl K', run: () => pointAt(refTo.clip(editor.get().project, c)) }, '-',
      { icon: 'split', label: 'Split at the playhead', key: 'S', disabled: locked, run: splitAtPlayhead }, { icon: 'copy', label: 'Duplicate', key: 'Ctrl D', run: () => duplicateClip(c.id) },
      { icon: 'mirror', label: 'Mirror', disabled: locked || !canFlip(project, c), run: () => flipSelection('h') },
      c.kind === 'caption' && { icon: 'transcript', label: 'Edit by transcript', run: () => editor.set({ libTab: 'transcript', libOpen: true }) },
      '-', { icon: 'trash', label: 'Delete', key: 'Del', disabled: locked, danger: true, run: deleteSelection }, { icon: 'ripple', label: 'Delete and close the gap', key: 'Shift Del', disabled: locked, danger: true, run: rippleDeleteSelection },
    ] });
  };
  const trackMenu = (e, tr) => { e.preventDefault(); setMenu({ at: { x: e.clientX, y: e.clientY }, items: [{ head: tr.name }, { icon: 'sparkle', label: 'Ask about this track', run: () => pointAt(refTo.track(tr)) }, { icon: 'trash', label: 'Remove track', danger: true, run: () => removeTrack(tr) }] }); };
  const cutStretch = () => { try { const r = cutTimes([{ start: stretch.a, end: stretch.b }]); editor.set({ stretch: null }); toast(`${r.seconds.toFixed(1)} s cut. Ctrl+Z brings it back.`); } catch (e) { toast(errText(e), 'error'); } };
  // V1 is the lowest picture track, as on other timelines
  const codes = {}, counts = {};
  for (const t of project.tracks) codes[t.id] = `${CODE[t.kind]}${(counts[t.kind] = (counts[t.kind] || 0) + 1)}`;
  const strips = editor.use((s) => s.strips) || {}, thumbs = editor.use((s) => s.thumbs) || {};
  const selClip = project.clips.find((c) => c.id === selection);
  const wins = TL.transitionWindows(project);
  return (
    <div className="timeline" aria-label="Timeline" role="region">
      <div className="tl-toolbar" role="toolbar" aria-label="Timeline">
        <IconButton icon="plus" title="Add a track" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ at: { x: r.left, y: r.bottom + 4 }, items: [['video', 'Video track'], ['text', 'Text track'], ['caption', 'Caption track'], ['effect', 'Effect track (changes every track below it)'], ['audio', 'Audio track']].map(([k, n]) => ({ icon: { video: 'video', text: 'text', caption: 'captions', effect: 'effects', audio: 'audio' }[k], label: n, run: () => addTrack(k) })) }); }} />
        <span className="sep" />
        <IconButton icon="undo" title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={() => undo()} />
        <IconButton icon="redo" title="Redo (Ctrl+Shift+Z)" disabled={!canRedo} onClick={() => redo()} />
        <span className="sep" />
        <IconButton icon="split" title="Split at the playhead (S)" onClick={splitAtPlayhead} />
        <IconButton icon="trimleft" title="Delete left of the playhead (Q)" onClick={() => trimAtPlayhead('left')} />
        <IconButton icon="trimright" title="Delete right of the playhead (W)" onClick={() => trimAtPlayhead('right')} />
        <IconButton icon="trash" title="Delete (Del)" disabled={!selection} onClick={deleteSelection} />
        <IconButton icon="ripple" title="Delete and close the gap (Shift+Del)" disabled={!selection} onClick={rippleDeleteSelection} />
        <IconButton icon="copy" title="Duplicate (Ctrl+D)" disabled={!selection} onClick={() => duplicateClip()} />
        <IconButton icon="freeze" title="Freeze frame: hold the picture at the playhead for 2 seconds" onClick={freeze} />
        <IconButton icon="flag" title="Add or remove a marker at the playhead (M)" onClick={toggleMarker} />
        <button className="tool" onClick={() => editor.set({ modal: { type: 'silence' } })} title="Find the pauses in the speech and cut them out"><Icon name="cut" size={15} /> Cut pauses</button>
        <span className="grow" />
        {stretch && <span className="stretch-bar"><b>{(stretch.b - stretch.a).toFixed(1)} s</b><button onClick={() => pointAt(refTo.stretch(stretch.a, stretch.b))}><Icon name="sparkle" size={13} /> Ask</button><button onClick={cutStretch}><Icon name="cut" size={13} /> Cut out</button><IconButton icon="close" size={13} title="Clear the marked stretch (Esc)" onClick={() => editor.set({ stretch: null })} /></span>}
        <IconButton icon="magnet" title="Snap to edges, markers and the playhead" on={snapOn} onClick={() => editor.set({ snap: !snapOn })} />
        <span className="sep" />
        <IconButton icon="zoomout" title="Zoom out (Ctrl + wheel)" onClick={() => setPps(clamp(pps / 1.4, 2, 600))} />
        <input type="range" min="0" max="1" step="0.001" aria-label="Zoom" value={Math.log(pps / 2) / Math.log(300)} onChange={(e) => setPps(2 * Math.pow(300, Number(e.target.value)))} />
        <IconButton icon="zoomin" title="Zoom in (Ctrl + wheel)" onClick={() => setPps(clamp(pps * 1.4, 2, 600))} />
        <IconButton icon="fit" title="Fit the whole film" onClick={() => setPps(clamp((scroller.current.clientWidth - HEAD - 40) / Math.max(1, dur), 2, 600))} />
      </div>
      <div className="tl-scroll" ref={scroller}>
        <div className="tl-inner" style={{ width }}>
          <Ruler pps={pps} width={width} onScrub={onScrub} markers={project.markers || []} />
          {rows.map((tr) => (
            <div key={tr.id} className={`row k-${tr.kind}${ghost === tr.id ? ' drop' : ''}`} style={{ height: ROW_H[tr.kind] }} data-track={tr.id}
              onPointerDown={onRowDown} onDragOver={(e) => { e.preventDefault(); setGhost(tr.id); }} onDragLeave={() => setGhost(null)} onDrop={(e) => onDrop(e, tr)}>
              <div className="row-head" onContextMenu={(e) => trackMenu(e, tr)}>
                <span className="tcode" title={tr.name}>{codes[tr.id]}</span>
                <IconButton icon={tr.locked ? 'lock' : 'unlock'} size={14} on={tr.locked} title={`Lock ${tr.name}`} onClick={() => setTrack(tr.id, { locked: !tr.locked })} />
                {tr.kind === 'audio'
                  ? <IconButton icon={tr.muted ? 'mute' : 'sound'} size={14} on={tr.muted} title={`Mute ${tr.name}`} onClick={() => setTrack(tr.id, { muted: !tr.muted })} />
                  : <IconButton icon={tr.hidden ? 'eyeoff' : 'eye'} size={14} on={tr.hidden} title={`Hide ${tr.name}`} onClick={() => setTrack(tr.id, { hidden: !tr.hidden })} />}
                <span className="tname">{tr.name}</span>
              </div>
              <div className="row-lane" data-track={tr.id}>
                {project.clips.filter((c) => c.trackId === tr.id).map((c) => {
                  const w = Math.max(3, TL.clipDuration(c) * pps);
                  const m = c.mediaId ? TL.mediaOf(project, c.mediaId) : null;
                  const kfs = c.id === selection ? [...new Set(Object.values(c.keyframes || {}).flat().map((k) => k.t))] : [];
                  return (
                    <div key={c.id} data-clip={c.id} className={`clip c-${c.kind}${c.id === selection ? ' sel' : ''}${m?.missing ? ' missing' : ''}${m?.motion ? ' c-motion' : m?.kind === 'image' ? ' c-image' : ''}${flash?.ids.includes(c.id) ? ' flash' : ''}`} style={{ left: c.start * pps, width: w }} onContextMenu={(e) => clipMenu(e, c)}
                      onPointerDown={(e) => onClipDown(e, c)} onPointerMove={onClipMove} onPointerUp={onClipUp} title={`${c.label || m?.name || ''}\n${short(c.start)} → ${short(TL.clipEnd(c))}`}>
                      <ClipArt c={c} m={m} w={w} h={ROW_H[tr.kind] - 4 - STRIP} pps={pps} strip={m && strips[m.id]} thumb={m && thumbs[m.id]} />
                      {c.kind !== 'effect' && c.effects?.some((x) => x.on !== false) && w > 18 && <span className="fxb" title={`${c.effects.length} effect(s)`}>fx</span>}
                      {w > 24 && <span className="clabel">{c.kind === 'text' ? c.text?.content?.replace(/\*/g, '') : c.kind === 'caption' ? c.caption?.words?.map((x) => x.text).join(' ') : c.label || m?.name}{m && w > 90 && <em> {TL.clipDuration(c).toFixed(1)}s</em>}</span>}
                      {kfs.map((t) => <i key={t} className="kf" style={{ left: t * pps - 4 }} />)}
                      {Object.keys(c.keyframes || {}).length > 0 && c.id !== selection && w > 30 && <i className="kf-dot" />}
                    </div>
                  );
                })}
                {wins.filter((x) => x.trackId === tr.id).map((x) => (
                  <div key={`tr-${x.b.id}`} className={`trans${x.b.id === selection ? ' sel' : ''}`} style={{ left: x.t0 * pps, width: Math.max(8, (x.t1 - x.t0) * pps) }} title={`${transitionById(x.type)?.name || x.type} · ${(x.t1 - x.t0).toFixed(2)} s (click to edit)`}
                    onPointerDown={(e) => { e.stopPropagation(); editor.set({ selection: x.b.id, inspOpen: true }); }}><Icon name="transitions" size={12} /></div>
                ))}
              </div>
            </div>
          ))}
          <Playhead pps={pps} />
          {stretch && <div className="stretch" style={{ left: HEAD + stretch.a * pps, width: (stretch.b - stretch.a) * pps }} />}
          {selClip && <div className="sel-range" style={{ left: HEAD + selClip.start * pps, width: TL.clipDuration(selClip) * pps }} />}
        </div>
      </div>
      {menu && <Menu {...menu} close={() => setMenu(null)} />}
    </div>
  );
}
