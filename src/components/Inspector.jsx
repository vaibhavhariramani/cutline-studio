// Properties of the selected clip. Each animatable property has a diamond: outlined = no keyframe
// at the playhead (click to add one with the current value), filled = there is one (click to
// remove it). Changing a value on a property that has keyframes sets a keyframe at the playhead.
import { useState } from 'react';
import { editor, clock, commit, toast } from '../store.js';
import * as TL from '@cutline/engine';
import { seek } from '../playback.js';
import { flipSelection, canFlip, findBeats, clearMarkers } from '../actions.js';
import { round, errText } from '../lib/format.js';
import { EffectStack, TransitionBox, Slide } from './EffectsEditor.jsx';
import CaptionInspector from './CaptionInspector.jsx';
import { MotionFields } from './MotionPanel.jsx';
import Icon, { IconButton } from './Icon.jsx';
import { pointAt, refTo } from '../live.js';

// tabs, as in CapCut: only the ones that apply to the selected clip are shown
const TAB_LABEL = { motion: 'Graphic', text: 'Text', video: 'Picture', audio: 'Audio', speed: 'Speed', effects: 'Effects' };

const PROP_LABEL = { x: 'Position X', y: 'Position Y', scale: 'Scale', rotation: 'Rotation', opacity: 'Opacity' };
const STEP = { x: 1, y: 1, scale: 0.01, rotation: 1, opacity: 0.01 };

function Num({ value, onChange, step = 0.01, min, max, suffix }) {
  const [draft, setDraft] = useState(null);
  return (
    <span className="num">
      <input type="number" step={step} min={min} max={max} value={draft ?? round(value, 3)} onChange={(e) => setDraft(e.target.value)}
        onBlur={() => { if (draft !== null && draft !== '' && Number.isFinite(Number(draft))) onChange(Number(draft)); setDraft(null); }}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setDraft(null); e.currentTarget.blur(); } e.stopPropagation(); }} />
      {suffix && <i>{suffix}</i>}
    </span>
  );
}

export default function Inspector() {
  const project = editor.use((s) => s.project);
  const [tabPick, setTabPick] = useState(null);
  const [listening, setListening] = useState(false);
  const id = editor.use((s) => s.selection);
  const t = clock.use((s) => s.t);
  const c = project.clips.find((x) => x.id === id);
  if (!c) return <div className="inspector empty empty-pane"><Icon name="pointer" size={26} /><b>Nothing selected</b><p>Click a clip on the timeline, or anything in the picture, to change it here.</p></div>;

  if (c.kind === 'caption') return <CaptionInspector clip={c} />;
  const fps = project.settings.fps;
  const m = c.mediaId ? TL.mediaOf(project, c.mediaId) : null;
  const tl = TL.snap(t - c.start, fps);
  const inside = tl >= 0 && tl <= TL.clipDuration(c);
  const upd = (patch) => commit(TL.updateClip(project, c.id, patch));
  const setVal = (prop, v) => {
    if (c.keyframes?.[prop]?.length && inside) commit(TL.updateClip(project, c.id, TL.setKeyframe(c, prop, tl, v)));
    else if (prop === 'opacity') upd({ opacity: v });
    else upd({ transform: { [prop]: v } });
  };
  const kfAt = (prop) => (c.keyframes?.[prop] || []).find((k) => Math.abs(k.t - tl) < 0.5 / fps);
  const toggleKf = (prop) => {
    if (!inside) return;
    const k = kfAt(prop);
    commit(TL.updateClip(project, c.id, k ? TL.removeKeyframe(c, prop, k.t) : TL.setKeyframe(c, prop, tl, TL.valueAt(c, prop, tl))));
  };
  const allKf = [...new Set(Object.values(c.keyframes || {}).flat().map((k) => k.t))].sort((a, b) => a - b);
  const jump = (dir) => { const k = dir > 0 ? allKf.find((x) => x > tl + 1e-3) : [...allKf].reverse().find((x) => x < tl - 1e-3); if (k != null) seek(c.start + k); };
  const setEase = (ease) => {
    let next = c;
    for (const prop of Object.keys(c.keyframes || {})) { const k = kfAt(prop); if (k) next = TL.setKeyframe(next, prop, k.t, k.v, ease); }
    commit(TL.updateClip(project, c.id, next));
  };
  const easeHere = Object.keys(c.keyframes || {}).map(kfAt).find(Boolean)?.ease || 'linear';
  const txt = c.text;
  const setText = (patch) => upd({ text: { ...txt, ...patch }, ...(patch.content !== undefined ? { label: patch.content.replace(/\*/g, '').replace(/\s+/g, ' ').slice(0, 40) } : {}) });
  const dur = TL.clipDuration(c);
  // no longer than what is left of the file
  const setDuration = (v) => {
    const out = Math.min(c.in + v * (c.speed || 1), m && m.kind !== 'image' && m.duration ? m.duration : Infinity);
    if (out > c.in && !TL.overlaps(project, c.trackId, c.start, c.start + (out - c.in) / (c.speed || 1), c.id)) upd({ out });
  };
  const setSpeed = (v) => commit(TL.setSpeed(project, c.id, v));
  const beats = (project.markers || []).filter((k) => k.clipId === c.id).length;
  async function listen() {
    setListening(true);
    try { const r = await findBeats(c.id); toast(`${r.times.length} beats marked, about ${Math.round(r.bpm)} bpm`); } catch (e) { toast(errText(e), 'error'); }
    setListening(false);
  }
  const visual = c.kind !== 'audio' && c.kind !== 'effect';
  const tabs = [m?.motion && 'motion', txt && 'text', c.kind !== 'audio' && 'video', (c.kind === 'audio' || m?.hasAudio) && 'audio', m && m.kind !== 'image' && 'speed', c.kind !== 'audio' && 'effects'].filter(Boolean);
  const tab = tabs.includes(tabPick) ? tabPick : tabs[0];

  return (
    <div className="inspector">
      <div className="insp-head">
        <span className={`badge b-${c.kind}`}>{m?.motion ? 'motion' : c.kind}</span>
        <input className="name" value={c.label || ''} placeholder={m?.name || 'Clip'} onChange={(e) => upd({ label: e.target.value })} onKeyDown={(e) => e.stopPropagation()} />
        <IconButton icon="sparkle" title="Ask the assistant about this clip (Ctrl+K)" onClick={() => pointAt(refTo.clip(project, c))} />
      </div>
      {m && <div className="dim small path" title={m.path}>{m.name}{m.missing ? ' · file missing' : ''}{m.proxy ? '' : m.kind === 'video' ? ' · preview copy pending' : ''}</div>}
      {tabs.length > 1 && (
        <div className="insp-tabs" role="tablist">
          {tabs.map((k) => <button key={k} role="tab" className={k === tab ? 'on' : ''} onClick={() => setTabPick(k)}>{TAB_LABEL[k]}</button>)}
        </div>
      )}

      {tab === 'motion' && <MotionFields key={c.id} clip={c} media={m} />}

      {(tab === 'video' || tab === 'audio' || c.kind === 'effect') && (
        <section>
          <h4>Clip</h4>
          <label>Start <Num value={c.start} step={1 / fps} onChange={(v) => !TL.overlaps(project, c.trackId, v, v + dur, c.id) && upd({ start: Math.max(0, TL.snap(v, fps)) })} suffix="s" /></label>
          <label>Duration <Num value={dur} step={1 / fps} onChange={setDuration} suffix="s" /></label>
          {m && m.kind !== 'image' && <label>Source in <Num value={c.in} step={1 / fps} onChange={(v) => upd({ in: Math.max(0, Math.min(v, c.out - 0.05)) })} suffix="s" /></label>}
          <label>Fade in <Num value={c.fadeIn || 0} step={0.05} onChange={(v) => upd({ fadeIn: Math.max(0, v) })} suffix="s" /></label>
          <label>Fade out <Num value={c.fadeOut || 0} step={0.05} onChange={(v) => upd({ fadeOut: Math.max(0, v) })} suffix="s" /></label>
        </section>
      )}

      {tab === 'audio' && (
        <section>
          <h4>Sound</h4>
          <label>Volume <input type="range" min="0" max="2" step="0.01" value={c.volume ?? 1} onChange={(e) => upd({ volume: Number(e.target.value) })} /> <span className="small">{Math.round((c.volume ?? 1) * 100)}%</span></label>
          <div className="row-btns"><button onClick={() => upd({ volume: 0 })}>Mute clip</button><button onClick={() => upd({ volume: 1 })}>100%</button></div>
          <h4>Beats</h4>
          <div className="row-btns"><button onClick={listen} disabled={listening}>{listening ? 'Listening…' : beats ? 'Find beats again' : 'Find beats'}</button>{beats > 0 && <button onClick={() => clearMarkers(c.id)}>Clear {beats} beat markers</button>}</div>
          <p className="dim small">Marks the beats of a song on the ruler. Clips snap to them when you move or trim.</p>
        </section>
      )}

      {tab === 'speed' && (
        <section>
          <h4>Speed</h4>
          <label>Speed <Num value={c.speed || 1} step={0.05} min={0.25} max={4} onChange={setSpeed} suffix="×" /></label>
          <div className="row-btns speed-presets">{[0.5, 0.75, 1, 1.25, 1.5, 2].map((v) => <button key={v} className={(c.speed || 1) === v ? 'on' : ''} onClick={() => setSpeed(v)}>{v}×</button>)}</div>
          <p className="dim small">Duration on the timeline follows the speed: {TL.r3(dur)} s now. When it gets longer, later clips on this track move right.</p>
        </section>
      )}

      {c.kind === 'effect' && (
        <section>
          <h4>Mix</h4>
          <label>Amount <Slide value={c.opacity ?? 1} min={0} max={1} step={0.01} fmt={(v) => `${Math.round(v * 100)}%`} apply={(p, v) => TL.updateClip(p, c.id, { opacity: v ?? 1 })} /></label>
          <p className="dim small">How much of the effected picture shows. Fade in and out ramp it.</p>
        </section>
      )}

      {visual && tab === 'video' && (
        <section>
          <h4>Transform <span className="grow" />
            <button className="tiny" title="Previous keyframe" onClick={() => jump(-1)}><Icon name="left" size={14} /></button>
            <button className="tiny" title="Next keyframe" onClick={() => jump(1)}><Icon name="right" size={14} /></button>
          </h4>
          {!inside && <div className="dim small">Move the playhead over this clip to set keyframes.</div>}
          {TL.PROPS.map((prop) => {
            const animated = Boolean(c.keyframes?.[prop]?.length);
            return (
              <label key={prop} className={animated ? 'animated' : ''}>
                {PROP_LABEL[prop]}
                <Num value={TL.valueAt(c, prop, Math.max(0, Math.min(dur, tl)))} step={STEP[prop]} onChange={(v) => setVal(prop, v)} suffix={prop === 'rotation' ? '°' : prop === 'scale' ? '×' : prop === 'opacity' ? '' : 'px'} />
                <button className={`kfbtn${kfAt(prop) ? ' on' : ''}`} disabled={!inside} title={kfAt(prop) ? 'Remove keyframe here' : 'Add keyframe here'} onClick={() => toggleKf(prop)}><Icon name="key" size={13} fill={kfAt(prop) ? 'currentColor' : 'none'} /></button>
              </label>
            );
          })}
          {allKf.length > 0 && (
            <label>Easing at playhead
              <select value={easeHere} onChange={(e) => setEase(e.target.value)} disabled={!Object.keys(c.keyframes || {}).some((p) => kfAt(p))}>
                <option value="linear">Linear</option><option value="ease">Smooth</option><option value="hold">Hold (jump)</option>
              </select>
            </label>
          )}
          {canFlip(project, c) && <div className="row-btns"><button className={c.flip?.h ? 'on' : ''} aria-pressed={Boolean(c.flip?.h)} onClick={() => flipSelection('h')}><Icon name="mirror" size={14} /> Mirror</button><button className={c.flip?.v ? 'on' : ''} aria-pressed={Boolean(c.flip?.v)} onClick={() => flipSelection('v')}><Icon name="flipv" size={14} /> Upside down</button></div>}
          <div className="row-btns">
            <button onClick={() => upd({ transform: { x: 0, y: 0, scale: 1, rotation: 0 }, opacity: 1, keyframes: {} })}>Reset transform</button>
            {allKf.length > 0 && <span className="dim small">{allKf.length} keyframe time(s)</span>}
          </div>
        </section>
      )}

      {visual && tab === 'effects' && <TransitionBox clip={c} />}
      {c.kind !== 'audio' && (tab === 'effects' || c.kind === 'effect') && <EffectStack clip={c} />}

      {txt && tab === 'text' && (
        <section>
          <h4>Text</h4>
          <textarea rows={3} value={txt.content} onChange={(e) => setText({ content: e.target.value })} onKeyDown={(e) => e.stopPropagation()} />
          <div className="dim small">Wrap a word in *asterisks* to highlight it.</div>
          <label>Style <select value={txt.preset || 'plain'} onChange={(e) => { const d = TL.textDefaults(e.target.value); setText({ ...d, content: txt.content }); }}>
            <option value="title">Title</option><option value="caption">Caption</option><option value="lower">Lower third</option><option value="plain">Plain</option></select></label>
          <label>Size <Num value={txt.size} step={1} onChange={(v) => setText({ size: Math.max(6, v) })} /></label>
          <label>Weight <select value={txt.weight} onChange={(e) => setText({ weight: Number(e.target.value) })}>{[400, 600, 700, 800, 900].map((w) => <option key={w} value={w}>{w}</option>)}</select></label>
          <label>Font <input value={txt.font} onChange={(e) => setText({ font: e.target.value })} onKeyDown={(e) => e.stopPropagation()} /></label>
          <label>Colour <input type="color" value={txt.color} onChange={(e) => setText({ color: e.target.value })} /> Accent <input type="color" value={txt.accent || '#FCA311'} onChange={(e) => setText({ accent: e.target.value })} /></label>
          <label>Outline <input type="checkbox" checked={Boolean(txt.stroke)} onChange={(e) => setText({ stroke: e.target.checked ? '#000000' : null, strokeWidth: e.target.checked ? 6 : 0 })} />
            {txt.stroke && <><input type="color" value={txt.stroke} onChange={(e) => setText({ stroke: e.target.value })} /><Num value={txt.strokeWidth} step={1} onChange={(v) => setText({ strokeWidth: Math.max(0, v) })} /></>}</label>
          <label>Box <input type="checkbox" checked={Boolean(txt.bg)} onChange={(e) => setText({ bg: e.target.checked ? '#14213D' : null })} />{txt.bg && <input type="color" value={txt.bg} onChange={(e) => setText({ bg: e.target.value })} />}</label>
          <label>Shadow <input type="checkbox" checked={Boolean(txt.shadow)} onChange={(e) => setText({ shadow: e.target.checked })} /></label>
          <label>Align <select value={txt.align || 'center'} onChange={(e) => setText({ align: e.target.value })}><option value="left">Left</option><option value="center">Centre</option><option value="right">Right</option></select></label>
          <label>Max width <Num value={txt.maxWidth || 0.85} step={0.05} onChange={(v) => setText({ maxWidth: Math.max(0.1, Math.min(1, v)) })} suffix="of width" /></label>
        </section>
      )}
    </div>
  );
}
