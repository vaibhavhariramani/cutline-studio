// The Inspector's effect stack and transition settings for one clip.
// Sliders show the change live while dragged and make one undo step when let go.
import { useRef } from 'react';
import { editor, commit, preview, commitFrom, toast } from '../store.js';
import * as TL from '@cutline/engine';
import { EFFECTS, FILTERS, TRANSITIONS, transitionById, effectLabel, newEffect } from '@cutline/engine';
import { patchEffect, removeEffect, moveEffect, setTransition, importLuts } from '../actions.js';

const P = () => editor.get().project;

// a slider bound to the project: apply(project, value) -> project
export function Slide({ value, min, max, step, apply, fmt }) {
  const before = useRef(null);
  const set = (v) => { if (before.current) preview(apply(before.current, v)); else commit(apply(P(), v)); };
  const end = () => { if (before.current) { commitFrom(before.current); before.current = null; } };
  return (
    <span className="slide">
      <input type="range" min={min} max={max} step={step} value={value} onPointerDown={() => { before.current = P(); }} onPointerUp={end} onLostPointerCapture={end}
        onChange={(e) => set(Number(e.target.value))} onDoubleClick={() => commit(apply(P(), null))} />
      <span className="sv">{fmt ? fmt(value) : value}</span>
    </span>
  );
}
const pct = (v) => `${Math.round(v * 100)}%`;
const num = (v, d = 2) => (Math.abs(v) < 1e-9 ? '0' : `${v > 0 ? '+' : ''}${Number(v.toFixed(d))}`);

export function EffectStack({ clip }) {
  const project = editor.use((s) => s.project);
  const list = clip.effects || [];
  const add = (type) => {
    if (!type) return;
    if (type === 'key' && list.some((e) => e.type === 'key')) { toast('This clip already has a green screen.'); return; }
    const e = newEffect(type, type === 'lut' ? { params: { lut: project.luts?.[0]?.id ?? null } } : {});
    commit(TL.updateClip(P(), clip.id, { effects: [...list, e] }));
  };
  return (
    <section>
      <h4>Effects {list.length > 0 && <span className="count-pill">{list.length}</span>}<span className="grow" />
        <select className="add-fx" value="" onChange={(e) => add(e.target.value)} title="Add an effect">
          <option value="">+ Add…</option>
          {Object.entries(EFFECTS).filter(([k]) => k !== 'key' || clip.mediaId).map(([k, d]) => <option key={k} value={k}>{d.name}</option>)}
        </select>
      </h4>
      {clip.kind === 'effect' && <p className="dim small">These effects change everything on the tracks below this one, for as long as the clip lasts.</p>}
      {!list.length && <p className="dim small">No effects. Add one here, or click a filter or effect in the library on the left.</p>}
      {list.map((e, i) => <EffectRow key={e.id} clip={clip} e={e} first={i === 0} last={i === list.length - 1} />)}
      {list.length > 1 && <p className="dim small">Green screen applies first, then colour effects from the top, then the picture effects, from the top.</p>}
    </section>
  );
}

function EffectRow({ clip, e, first, last }) {
  const project = editor.use((s) => s.project);
  const def = EFFECTS[e.type];
  if (!def) return null;
  const up = (patch) => (p) => patchEffect(p, clip.id, e.id, patch);
  const on = e.on !== false;
  // the screen's own colour, picked from the picture: the effect is off meanwhile, so the colour is there to pick
  const pick = async (k) => {
    const before = P();
    preview(patchEffect(before, clip.id, e.id, { on: false }));
    let color = null;
    try { color = (await new window.EyeDropper().open()).sRGBHex; } catch { /* cancelled */ }
    preview(before);
    if (color) commit(patchEffect(before, clip.id, e.id, { on: true, params: { [k]: color } }));
  };
  return (
    <div className={`fx-row${on ? '' : ' off'}`}>
      <div className="fx-head">
        <input type="checkbox" checked={on} title={on ? 'Turn off' : 'Turn on'} onChange={() => commit(up({ on: !on })(P()))} />
        <span className="fx-ico">{def.icon}</span>
        {e.type === 'filter'
          ? <select value={e.params?.preset} onChange={(ev) => commit(up({ params: { preset: ev.target.value } })(P()))}>{FILTERS.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
          : e.type === 'lut'
            ? <select value={e.params?.lut || ''} onChange={async (ev) => {
              if (ev.target.value === '__import') { const added = await importLuts(); if (added[0]) commit(patchEffect(P(), clip.id, e.id, { params: { lut: added[0].id } })); return; }
              commit(up({ params: { lut: ev.target.value } })(P()));
            }}>
              {!e.params?.lut && <option value="">Choose a LUT…</option>}
              {(project.luts || []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              <option value="__import">Import .cube…</option>
            </select>
            : <b className="fx-name">{effectLabel(e, project)}</b>}
        <span className="grow" />
        <button className="tiny" disabled={first} title="Move up" onClick={() => commit(moveEffect(P(), clip.id, e.id, -1))}>▲</button>
        <button className="tiny" disabled={last} title="Move down" onClick={() => commit(moveEffect(P(), clip.id, e.id, 1))}>▼</button>
        <button className="tiny" title="Remove" onClick={() => commit(removeEffect(P(), clip.id, e.id))}>✕</button>
      </div>
      {def.group !== 'key' && <label>Strength <Slide value={e.strength ?? 1} min={0} max={def.group === 'colour' ? 1 : 2} step={0.01} fmt={pct} apply={(p, v) => up({ strength: v ?? def.strength ?? 1 })(p)} /></label>}
      {def.params.map((q) => {
        if (q.type === 'filter' || q.type === 'lut') return null;
        const v = e.params?.[q.k] ?? q.def;
        if (q.type === 'color') return <label key={q.k}>{q.label || 'Colour'} <span className="row-btns"><input type="color" value={v} onChange={(ev) => commit(up({ params: { [q.k]: ev.target.value } })(P()))} />{e.type === 'key' && window.EyeDropper && <button className="tiny" onClick={() => pick(q.k)}>Pick from picture</button>}</span></label>;
        if (q.type === 'select') return <label key={q.k}>{q.label} <select value={v} onChange={(ev) => commit(up({ params: { [q.k]: ev.target.value } })(P()))}>{q.options.map(([o, n]) => <option key={o} value={o}>{n}</option>)}</select></label>;
        return <label key={q.k}>{q.label} <Slide value={v} min={q.min} max={q.max} step={q.step} fmt={(x) => (q.min < 0 ? num(x) : `${Number(x.toFixed(2))}${q.unit ? ` ${q.unit}` : ''}`)} apply={(p, x) => up({ params: { [q.k]: x ?? q.def } })(p)} /></label>;
      })}
    </div>
  );
}

export function TransitionBox({ clip }) {
  const project = editor.use((s) => s.project);
  const w = TL.transitionWindow(project, clip);
  const prev = project.clips.find((x) => x.trackId === clip.trackId && x.id !== clip.id && x.kind !== 'effect' && Math.abs(TL.clipEnd(x) - clip.start) < 0.02);
  const tr = clip.transition;
  const set = (type, duration) => { try { setTransition(clip.id, type, duration); } catch (e) { toast(e.message, 'error'); } };
  return (
    <section>
      <h4>Transition in</h4>
      <label>Type <select value={tr?.type || ''} onChange={(e) => set(e.target.value || null)}>
        <option value="">None (cut)</option>
        {TRANSITIONS.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select></label>
      {tr && <label>Duration <Slide value={tr.duration} min={0.1} max={2} step={0.05} fmt={(v) => `${v.toFixed(2)} s`} apply={(p, v) => TL.updateClip(p, clip.id, { transition: { ...tr, duration: v ?? transitionById(tr.type)?.def ?? 0.5 } })} /></label>}
      <p className="dim small">{tr
        ? w?.a ? `From "${prev?.label || 'the clip before'}" into this clip, centred on the cut (${(w.t1 - w.t0).toFixed(2)} s; each clip plays on, or holds its last frame, past the cut).`
          : 'No clip ends where this one starts on its track, so it comes in from nothing over the tracks below.'
        : prev ? 'Cuts straight from the clip before. Pick a transition, or drag one from the library onto the cut.' : 'Pick a transition to bring this clip in.'}</p>
    </section>
  );
}
