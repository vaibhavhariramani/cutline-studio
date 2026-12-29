// The smaller panels: the library (media, text, filters, effects, transitions), settings, export,
// import report.
import { captionLayers } from '../lib/captions.js';
import CaptionsPanel from './CaptionsPanel.jsx';
import TranscriptPanel from './TranscriptPanel.jsx';
import MotionPanel from './MotionPanel.jsx';
import AgentsSettings from './AgentsSettings.jsx';
import Icon, { IconButton } from './Icon.jsx';
import Menu from './Menu.jsx';
import { pointAt, refTo } from '../live.js';
import { useEffect, useMemo, useState } from 'react';
import { editor, clock, toast } from '../store.js';
import * as TL from '@cutline/engine';
import { addMediaClip, addTextClip, importMedia, textBitmaps, save, exportLuts, exportPlan, applyLibraryItem, importLuts, setTransition } from '../actions.js';
import { FILTERS, EFFECTS, TRANSITIONS, transitionById, sampleLut } from '@cutline/engine';
import { loadLut } from '../lib/luts.js';
import { short, errText } from '../lib/format.js';
import { getTheme, setTheme } from '../lib/theme.js';

const api = window.cutline;
const ICON = { video: 'video', audio: 'audio', image: 'image' };

const FX_MIME = 'application/x-cutline-fx';
export const fxDrag = (item) => (e) => { e.dataTransfer.setData(FX_MIME, JSON.stringify(item)); e.dataTransfer.effectAllowed = 'copy'; };
const TABS = [
  ['media', 'Media', 'media'], ['transcript', 'Transcript', 'transcript'], ['captions', 'Captions', 'captions'], ['text', 'Text', 'text'], ['motion', 'Motion graphics', 'motion'],
  ['effects', 'Effects', 'effects'], ['transitions', 'Transitions', 'transitions'], ['filters', 'Filters', 'filters'],
];

export function MediaBin() {
  const tab = editor.use((s) => s.libTab || 'media');
  const setTab = (k) => editor.set({ libTab: k });
  return (
    <div className="bin">
      <nav className="lib-rail" aria-label="Library">
        {TABS.map(([k, n, ico]) => <IconButton key={k} icon={ico} title={n} on={tab === k} size={17} onClick={() => setTab(k)} />)}
      </nav>
      {tab !== 'media' && <div className="lib-title">{TABS.find((x) => x[0] === tab)?.[1]}</div>}
      {tab === 'media' && <MediaTab />}
      {tab === 'transcript' && <TranscriptPanel />}
      {tab === 'motion' && <MotionPanel />}
      {tab === 'captions' && <CaptionsPanel />}
      {tab === 'text' && (
        <div className="bin-list text-presets">
          {[['title', 'Title', 'Big centred heading'], ['lower', 'Lower third', 'Name or label, bottom left'], ['caption', 'Caption', 'Subtitle line at the bottom'], ['plain', 'Plain text', 'Outlined text anywhere']].map(([k, n, d]) => (
            <button key={k} className="preset" onClick={() => addTextClip({ preset: k, text: k === 'lower' ? 'Your Name' : k === 'caption' ? 'Caption with a *highlight*' : n })}>
              <b>{n}</b><span className="dim small">{d}</span>
            </button>
          ))}
          <p className="dim small pad">Adds at the playhead on a free text track. Edit the words in the Inspector.</p>
        </div>
      )}
      {tab === 'filters' && <FiltersTab />}
      {tab === 'effects' && <EffectsTab />}
      {tab === 'transitions' && <TransitionsTab />}
    </div>
  );
}

const KINDS = [['all', 'All'], ['video', 'Videos'], ['audio', 'Sound'], ['image', 'Pictures'], ['motion', 'Motion graphics']];
function MediaTab() {
  const project = editor.use((s) => s.project);
  const queue = editor.use((s) => s.proxyQueue);
  const thumbs = editor.use((s) => s.thumbs) || {};
  const viewer = editor.use((s) => s.viewer);
  const [q, setQ] = useState(''), [kind, setKind] = useState('all'), [sort, setSort] = useState('added'), [menu, setMenu] = useState(null);
  const used = new Map();
  for (const c of project.clips) if (c.mediaId) used.set(c.mediaId, (used.get(c.mediaId) || 0) + 1);
  const kindOf = (m) => (m.motion ? 'motion' : m.kind);
  const media = project.media.filter((m) => (kind === 'all' || kindOf(m) === kind) && (!q || m.name.toLowerCase().includes(q.toLowerCase())));
  if (sort === 'name') media.sort((a, b) => a.name.localeCompare(b.name)); else if (sort === 'length') media.sort((a, b) => b.duration - a.duration);
  const add = (m) => { try { addMediaClip(m.id, clock.get().t); } catch (e) { toast(e.message, 'error'); } };
  const drop = (e) => { const fs = [...(e.dataTransfer.files || [])]; if (fs.length && api.media.pathOf) { e.preventDefault(); importMedia(fs.map(api.media.pathOf)); } };
  const under = (e) => { const r = e.currentTarget.getBoundingClientRect(); return { x: r.left, y: r.bottom + 4 }; };
  return (
    <>
      <div className="bin-tools">
        <label className="search"><Icon name="search" size={14} /><input aria-label="Search files" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.stopPropagation()} /></label>
        <IconButton icon="only" title="Show only…" on={kind !== 'all'} onClick={(e) => setMenu({ at: under(e), items: KINDS.map(([k, n]) => ({ label: n, icon: k === kind ? 'check' : null, run: () => setKind(k) })) })} />
        <IconButton icon="sort" title="Sort by…" onClick={(e) => setMenu({ at: under(e), items: [['added', 'Order added'], ['name', 'Name'], ['length', 'Longest first']].map(([k, n]) => ({ label: n, icon: k === sort ? 'check' : null, run: () => setSort(k) })) })} />
        <IconButton icon="plus" title="Import video, sound or pictures" onClick={() => importMedia()} />
      </div>
      <div className="lib-title">{KINDS.find((x) => x[0] === kind)[1]} <span className="dim">{media.length}</span></div>
      {queue?.busy && <div className="queue">Making preview copies {queue.done + 1}/{queue.total}: {queue.name} {queue.fraction ? `${Math.round(queue.fraction * 100)}%` : ''}</div>}
      <div className="bin-list" onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }} onDrop={drop}>
        {!project.media.length && <div className="empty-pane"><Icon name="media" size={26} /><b>Add your footage</b><p>Video, sound or pictures. Then drag them onto the timeline, or ask the assistant to lay them out.</p><button className="primary" onClick={() => importMedia()}>Import files</button></div>}
        {project.media.length > 0 && !media.length && <p className="dim small pad">Nothing matches.</p>}
        <div className="media-grid">
          {media.map((m) => (
            <div key={m.id} className={`media-card${m.missing ? ' missing' : ''}${viewer?.mediaId === m.id ? ' on' : ''}`} draggable tabIndex={0} role="button" aria-label={m.name}
              onDragStart={(e) => { e.dataTransfer.setData('application/x-cutline-media', m.id); e.dataTransfer.effectAllowed = 'copy'; }}
              onContextMenu={(e) => { e.preventDefault(); setMenu({ at: { x: e.clientX, y: e.clientY }, items: [{ icon: 'sparkle', label: 'Ask about this', run: () => pointAt(refTo.media(m)) }, { icon: 'plus', label: 'Add at the playhead', run: () => add(m) }, { icon: 'play', label: 'View', run: () => editor.set({ viewer: { mediaId: m.id } }) }] }); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); editor.set({ viewer: { mediaId: m.id } }); } }}
              onClick={() => editor.set({ viewer: { mediaId: m.id } })} onDoubleClick={() => { add(m); editor.set({ viewer: null }); }} title={`${m.name}\n${m.path}\nClick to view · double-click to add at the playhead · drag onto the timeline`}>
              <div className={`mthumb k-${m.kind}`}>
                {thumbs[m.id] ? <img src={thumbs[m.id]} alt="" draggable={false} /> : <Icon name={m.motion ? 'motion' : ICON[m.kind]} size={20} />}
                {m.kind !== 'image' && <span className="dur">{short(m.duration)}</span>}
                {used.get(m.id) ? <span className="used" title={`On the timeline ${used.get(m.id)} time(s)`}><Icon name="check" size={11} /></span> : null}
              </div>
              <div className="mname">{m.name}</div>
            </div>
          ))}
        </div>
      </div>
      {menu && <Menu {...menu} close={() => setMenu(null)} />}
    </>
  );
}

// a small picture to try filters on: the selected clip's file, else the first video
function useSample() {
  const project = editor.use((s) => s.project);
  const sel = editor.use((s) => s.selection);
  const thumbs = editor.use((s) => s.thumbs) || {};
  const c = project.clips.find((x) => x.id === sel);
  const cm = c?.mediaId ? TL.mediaOf(project, c.mediaId) : null;
  const m = (cm && cm.kind !== 'audio' && thumbs[cm.id] ? cm : null) || project.media.find((x) => x.kind === 'video' && thumbs[x.id]);
  const url = m ? thumbs[m.id] : null;
  const [px, setPx] = useState(null);
  useEffect(() => {
    let dead = false;
    const W = 96, H = 64;
    const done = (draw) => { const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d'); draw(g); try { if (!dead) setPx(g.getImageData(0, 0, W, H)); } catch { if (!dead) setPx(null); } };
    if (!url) {
      done((g) => { const gr = g.createLinearGradient(0, 0, W, H); gr.addColorStop(0, '#d9824b'); gr.addColorStop(0.5, '#6aa0c8'); gr.addColorStop(1, '#2c3e2d'); g.fillStyle = gr; g.fillRect(0, 0, W, H); g.fillStyle = '#f2d7c4'; g.beginPath(); g.arc(30, 30, 14, 0, 7); g.fill(); });
      return () => { dead = true; };
    }
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => done((g) => { const s = Math.max(W / im.naturalWidth, H / im.naturalHeight); g.drawImage(im, (W - im.naturalWidth * s) / 2, (H - im.naturalHeight * s) / 2, im.naturalWidth * s, im.naturalHeight * s); });
    im.src = url;
    return () => { dead = true; };
  }, [url]);
  return px;
}
function swatch(px, f) {
  if (!px) return null;
  const out = new ImageData(new Uint8ClampedArray(px.data), px.width, px.height), d = out.data;
  if (f) for (let i = 0; i < d.length; i += 4) { const c = f([d[i] / 255, d[i + 1] / 255, d[i + 2] / 255]); d[i] = c[0] * 255; d[i + 1] = c[1] * 255; d[i + 2] = c[2] * 255; }
  const cv = document.createElement('canvas'); cv.width = px.width; cv.height = px.height;
  cv.getContext('2d').putImageData(out, 0, 0);
  return cv.toDataURL();
}

function FiltersTab() {
  const project = editor.use((s) => s.project);
  const sel = editor.use((s) => s.selection);
  const px = useSample();
  const [lutPx, setLutPx] = useState({});
  const luts = project.luts || [];
  const target = project.clips.find((x) => x.id === sel && x.kind !== 'audio');
  const current = target?.effects?.find((e) => e.type === 'filter')?.params?.preset;
  const pics = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.id, swatch(px, f.f)])), [px]);
  const lutKey = luts.map((l) => l.id).join();
  useEffect(() => {
    let dead = false;
    (async () => { const o = {}; for (const L of luts) { try { const d = await loadLut(project, L.id); if (d) o[L.id] = swatch(px, (c) => sampleLut(d, c)); } catch { /* unreadable */ } } if (!dead) setLutPx(o); })();
    return () => { dead = true; };
  }, [px, lutKey]);
  const apply = (item) => { try { const r = applyLibraryItem(item); toast(r.layer ? 'Added a filter clip at the playhead: it changes everything below it' : `Applied to ${r.clips.length === 1 ? 'the selected clip' : `${r.clips.length} clips`}`); } catch (e) { toast(e.message, 'error'); } };
  return (
    <div className="bin-list lib">
      <p className="dim small lib-hint">{target ? <>Click to apply to <b>{target.label || target.kind}</b>; set its strength in the Inspector.</> : 'Select a clip to filter it, or click to add a filter clip at the playhead.'} You can also drag onto a clip or an empty part of the timeline.</p>
      <div className="swatches">
        {FILTERS.map((f) => (
          <button key={f.id} className={`swatch${current === f.id ? ' on' : ''}`} draggable onDragStart={fxDrag({ kind: 'filter', id: f.id })} onClick={() => apply({ kind: 'filter', id: f.id })} title={f.name}>
            {pics[f.id] ? <img src={pics[f.id]} alt="" draggable={false} /> : <span className="sw-blank" />}
            <span>{f.name}</span>
          </button>
        ))}
      </div>
      <h5 className="lib-h">LUTs <span className="grow" /><button className="tiny" onClick={async () => { const added = await importLuts(); if (added.length) toast(`${added.length} LUT(s) added. Click one to apply it.`); }}>+ Import .cube</button></h5>
      {!luts.length && <p className="dim small">Import 3D LUT files (.cube), for example from your camera maker or a colourist. They work like filters, with a strength.</p>}
      <div className="swatches">
        {luts.map((L) => (
          <button key={L.id} className="swatch" draggable onDragStart={fxDrag({ kind: 'lut', id: L.id })} onClick={() => apply({ kind: 'lut', id: L.id })} title={L.path}>
            {lutPx[L.id] ? <img src={lutPx[L.id]} alt="" draggable={false} /> : <span className="sw-blank" />}
            <span>{L.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

const FX_ICON = { key: 'image', adjust: 'filters', wash: 'sparkle', blur: 'dot', motionblur: 'forward', rgbsplit: 'media', vignette: 'focus', grain: 'grip', sharpen: 'key', glow: 'sparkle' };
const FX_HELP = { key: 'Makes a green, blue or other plain background see-through', adjust: 'Exposure, contrast, colour', wash: 'Tint everything one colour (flashes, fades)', blur: 'Soft focus', motionblur: 'Speed smear in one direction', rgbsplit: 'Colour-fringe glitch', vignette: 'Darker corners', grain: 'Film noise', sharpen: 'Crisper detail', glow: 'Soft bloom on bright parts' };
function EffectsTab() {
  const sel = editor.use((s) => s.selection);
  const project = editor.use((s) => s.project);
  const target = project.clips.find((x) => x.id === sel && x.kind !== 'audio');
  const apply = (item, asLayer) => { try { const r = applyLibraryItem(item, { asLayer }); toast(r.layer ? 'Added an effect clip at the playhead: it changes everything below it' : 'Effect added: adjust it in the Inspector'); } catch (e) { toast(e.message, 'error'); } };
  return (
    <div className="bin-list lib">
      <p className="dim small lib-hint">{target ? <>Click to add to <b>{target.label || target.kind}</b>.</> : 'Nothing selected: a click adds an effect clip at the playhead.'} The copy button always adds an effect clip, which changes every track below it.</p>
      <div className="fx-list">
        {Object.entries(EFFECTS).filter(([k]) => k !== 'filter' && k !== 'lut').map(([k, d]) => (
          <div key={k} className="fx-item" draggable onDragStart={fxDrag({ kind: 'effect', id: k })} onClick={() => apply({ kind: 'effect', id: k })} title="Click to add · drag onto a clip or the timeline">
            <span className="fx-ico"><Icon name={FX_ICON[k] || 'effects'} size={17} /></span>
            <span className="fx-txt"><b>{d.name}</b><span className="dim small">{FX_HELP[k]}</span></span>
            {k !== 'key' && <IconButton icon="copy" size={14} title="Add as an effect clip at the playhead" onClick={(e) => { e.stopPropagation(); apply({ kind: 'effect', id: k }, true); }} />}
          </div>
        ))}
      </div>
    </div>
  );
}

function TransitionsTab() {
  const sel = editor.use((s) => s.selection);
  const project = editor.use((s) => s.project);
  const target = project.clips.find((x) => x.id === sel && x.kind !== 'audio' && x.kind !== 'effect');
  const apply = (id) => {
    if (!target) { toast('Select the clip the transition goes into, or drag the transition onto a cut.', 'error'); return; }
    try { const w = setTransition(target.id, id); toast(w?.a ? `${transitionById(id).name} between "${w.a.label || 'clip'}" and "${target.label || 'clip'}"` : `${transitionById(id).name} into "${target.label || 'clip'}": no clip ends where it starts, so it comes in from nothing`); } catch (e) { toast(e.message, 'error'); }
  };
  return (
    <div className="bin-list lib">
      <p className="dim small lib-hint">Drag onto the cut between two clips, or select a clip and click: the transition goes into that clip.</p>
      <div className="trans-grid">
        {TRANSITIONS.map((t) => (
          <button key={t.id} className={`trans-item${target?.transition?.type === t.id ? ' on' : ''}`} draggable onDragStart={fxDrag({ kind: 'transition', id: t.id })} onClick={() => apply(t.id)} title={`${t.name} · ${t.def} s`}>
            <span className={`tr-ico tr-${t.id}`}><i /><b /></span>
            <span>{t.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function SettingsModal({ settings, onChange, close, focus }) {
  const [key, setKey] = useState('');
  const [look, setLook] = useState(getTheme());
  const [err, setErr] = useState(null);
  const models = settings?.models || {};
  async function saveKey(k) {
    try { setErr(null); onChange(await api.settings.setKey(k)); setKey(''); toast(k ? 'API key saved' : 'API key removed'); }
    catch (e) { setErr(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
  }
  return (
    <div className="modal-bg" onMouseDown={close}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h3>Settings</h3>
        <h4>Appearance</h4>
        <div className="row-btns" role="group" aria-label="Appearance">{[['system', 'Same as the computer'], ['light', 'Light'], ['dark', 'Dark']].map(([k, n]) => <button key={k} className={look === k ? 'on' : ''} aria-pressed={look === k} onClick={() => { setTheme(k); setLook(k); }}>{n}</button>)}</div>
        <h4>Built-in assistant: Anthropic API key</h4>
        <p className="small dim">Create one at console.anthropic.com → API keys. It is encrypted with Windows' own data protection and stored only on this computer. Using the assistant is billed to your Anthropic account.</p>
        <div className="row-btns">
          <input type="password" placeholder={settings?.hasKey ? '•••••••• (a key is saved)' : 'sk-ant-…'} value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.stopPropagation()} style={{ flex: 1 }} />
          <button className="primary" disabled={!key.trim()} onClick={() => saveKey(key)}>Save key</button>
          {settings?.hasKey && !settings.keyFromEnv && <button onClick={() => saveKey('')}>Remove</button>}
        </div>
        {settings?.keyFromEnv && <p className="small dim">Using the ANTHROPIC_API_KEY environment variable.</p>}
        {err && <p className="error-text">{err}</p>}
        <h4>Model</h4>
        <div className="row-btns">
          <select value={settings?.model} onChange={async (e) => onChange(await api.settings.set({ model: e.target.value }))}>
            {Object.entries(models).map(([id, m]) => <option key={id} value={id}>{m.label}</option>)}
          </select>
          <select value={settings?.effort} onChange={async (e) => onChange(await api.settings.set({ effort: e.target.value }))} title="How hard the model thinks: more effort is slower and costs more">
            <option value="low">Effort: low</option><option value="medium">Effort: medium</option><option value="high">Effort: high</option>
          </select>
        </div>
        <p className="small dim">Opus is the most capable; Sonnet is faster and cheaper; Haiku is the cheapest. Medium effort suits most edits. The 5.6 models need an Anthropic account that keeps data for 30 days, which is the normal setting; if yours has zero data retention, choose a 5.5 model.</p>
        <AgentsSettings focus={focus === 'agents'} />
        <div className="row-btns end"><button onClick={close}>Done</button></div>
      </div>
    </div>
  );
}

export function ExportModal({ close }) {
  const project = editor.use((s) => s.project);
  const path = editor.use((s) => s.path);
  const [res, setRes] = useState('project');
  const [quality, setQuality] = useState('standard');
  const [normalize, setNormalize] = useState(true);
  const [range, setRange] = useState('all');
  const [prog, setProg] = useState(null);
  const [done, setDone] = useState(null);
  const [err, setErr] = useState(null);
  const S = project.settings;
  const sizes = { project: [S.width, S.height], '1080': [Math.round((1080 * S.width) / S.height / 2) * 2, 1080], '720': [Math.round((720 * S.width) / S.height / 2) * 2, 720] };
  useEffect(() => api.on('export:progress', setProg), []);
  async function go() {
    await save();
    let out;
    try { out = await api.exporter.choose(project.name); } catch (e) { setErr(errText(e)); return; }
    if (!out) return;
    setErr(null); setDone(null); setProg({ stage: 'Preparing', fraction: 0 });
    const t = clock.get().t;
    const opts = { width: sizes[res][0], height: sizes[res][1], quality, normalize, range: range === 'all' ? null : [Math.max(0, t), Math.min(TL.projectDuration(project), t + 30)] };
    try {
      // captions are drawn here, by the same engine as the preview, at the export size
      const captions = project.tracks.some((x) => x.kind === 'caption') ? await captionLayers(project, { width: opts.width, height: opts.height, fps: S.fps, range: opts.range, onProgress: (f) => setProg({ stage: 'Drawing captions', fraction: f }) }) : null;
      const r = await api.exporter.start({ project, projectPath: path, texts: await textBitmaps(project), luts: await exportLuts(project), plan: exportPlan(project), captions: captions?.layers.length ? captions : null, out, opts });
      setDone(r);
    }
    catch (e) { setErr(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
    setProg(null);
  }
  return (
    <div className="modal-bg" onMouseDown={() => !prog && close()}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h3>Export video</h3>
        <label>Resolution <select value={res} onChange={(e) => setRes(e.target.value)} disabled={!!prog}>
          <option value="project">{S.width}×{S.height} (project)</option>{S.height > 1080 && <option value="1080">{sizes['1080'].join('×')}</option>}<option value="720">{sizes['720'].join('×')}</option></select></label>
        <label>Quality <select value={quality} onChange={(e) => setQuality(e.target.value)} disabled={!!prog}><option value="high">High</option><option value="standard">Standard</option><option value="small">Smaller file</option></select></label>
        <label><input type="checkbox" checked={normalize} onChange={(e) => setNormalize(e.target.checked)} disabled={!!prog} /> Even out loudness (-14 LUFS, the usual level for YouTube)</label>
        <label>Range <select value={range} onChange={(e) => setRange(e.target.value)} disabled={!!prog}><option value="all">Whole video ({short(TL.projectDuration(project))})</option><option value="30">30 seconds from the playhead (a quick check)</option></select></label>
        {prog && <div className="progress"><div className="bar" style={{ width: `${Math.round(prog.fraction * 100)}%` }} /><span>{prog.stage} · {Math.round(prog.fraction * 100)}%</span></div>}
        {err && <p className="error-text">{err}</p>}
        {done && <div className="done"><p>Exported {done.frames} frames to <b>{done.out.split(/[\\/]/).pop()}</b>.</p>{done.warnings?.map((w) => <p key={w} className="small dim">{w}</p>)}
          <div className="row-btns"><button onClick={() => api.shell.open(done.out)}>Play it</button><button onClick={() => api.shell.reveal(done.out)}>Show in folder</button></div></div>}
        <div className="row-btns end">
          {prog ? <button onClick={() => api.exporter.cancel()}>Cancel</button> : <><button onClick={close}>Close</button><button className="primary" onClick={go}>Export…</button></>}
        </div>
      </div>
    </div>
  );
}

export function ReportModal({ report, close }) {
  return (
    <div className="modal-bg" onMouseDown={close}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h3>Project imported</h3>
        {report.kind === 'reel'
          ? <p>{report.clips} main clips, {report.overlays} captions, labels and stickers, {report.sounds} sound effects{report.extraMedia ? `; ${report.extraMedia} more files from the folder are in the media panel` : ''}.</p>
          : <p>{report.clips} clips: {report.graphics} graphics, {report.captions} captions, {report.sounds} sound effects; {report.cuts} pacing cuts and {report.zooms} zooms became cuts and keyframes.</p>}
        {report.missing?.length > 0 && <><h4>Could not read</h4><ul className="small">{report.missing.map((w) => <li key={w}>{w}</li>)}</ul></>}
        <p className="small dim">Preview copies are being made in the background (see the media panel). Until each is ready, that clip may play slowly.</p>
        {report.warnings?.length > 0 && <><h4>Notes</h4><ul className="small">{report.warnings.map((w) => <li key={w}>{w}</li>)}</ul></>}
        <div className="row-btns end"><button className="primary" onClick={close}>Start editing</button></div>
      </div>
    </div>
  );
}

export function ShortcutsModal({ close }) {
  const rows = [['Space', 'Play / pause'], ['← / →', 'One frame back / forward'], ['Shift + ← / →', 'One second back / forward'], ['S', 'Split at the playhead'], ['Q / W', 'Delete left / right of the playhead'], ['Delete', 'Delete the selected clip'], ['Shift + Delete', 'Delete and close the gap'], ['Ctrl + C / Ctrl + V', 'Copy the clip / paste it at the playhead'], ['Ctrl + D', 'Duplicate the clip'], ['M', 'Add or remove a marker at the playhead'], ['Ctrl + K', 'Ask the assistant about what is selected'], ['Shift + drag on the ruler', 'Mark a stretch of time'], ['Ctrl + Z / Ctrl + Shift + Z', 'Undo / redo'], ['Ctrl + S', 'Save (also saves automatically)'], ['Ctrl + E', 'Export'], ['Ctrl + wheel', 'Zoom the timeline'], ['Home / End', 'Start / end'], ['K', 'Keyframe all properties of the selected clip at the playhead']];
  return (
    <div className="modal-bg" onMouseDown={close}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h3>Keyboard shortcuts</h3>
        <table className="keys"><tbody>{rows.map(([k, d]) => <tr key={k}><td><kbd>{k}</kbd></td><td>{d}</td></tr>)}</tbody></table>
        <div className="row-btns end"><button onClick={close}>Close</button></div>
      </div>
    </div>
  );
}
