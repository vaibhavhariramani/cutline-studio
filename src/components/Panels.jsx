// The smaller panels: media bin, welcome screen, settings, export, import report.
import { useEffect, useState } from 'react';
import { editor, clock, toast } from '../store.js';
import * as TL from '../shared/timeline.js';
import { addMediaClip, addTextClip, importMedia, textBitmaps, save } from '../actions.js';
import { short } from '../lib/format.js';

const api = window.cutline;
const ICON = { video: '🎞', audio: '♪', image: '🖼' };

export function MediaBin() {
  const project = editor.use((s) => s.project);
  const queue = editor.use((s) => s.proxyQueue);
  const [tab, setTab] = useState('media');
  const [q, setQ] = useState('');
  const used = new Map();
  for (const c of project.clips) if (c.mediaId) used.set(c.mediaId, (used.get(c.mediaId) || 0) + 1);
  const media = project.media.filter((m) => !q || m.name.toLowerCase().includes(q.toLowerCase()));
  const add = (m) => { try { addMediaClip(m.id, clock.get().t); } catch (e) { toast(e.message, 'error'); } };
  return (
    <div className="bin">
      <div className="tabs">
        <button className={tab === 'media' ? 'on' : ''} onClick={() => setTab('media')}>Media</button>
        <button className={tab === 'text' ? 'on' : ''} onClick={() => setTab('text')}>Text</button>
      </div>
      {tab === 'media' ? (
        <>
          <div className="bin-tools">
            <button className="primary" onClick={() => importMedia()}>+ Import</button>
            <input placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
          </div>
          {queue?.busy && <div className="queue">Making preview copies {queue.done + 1}/{queue.total}: {queue.name} {queue.fraction ? `${Math.round(queue.fraction * 100)}%` : ''}</div>}
          <div className="bin-list">
            {!media.length && <p className="dim small pad">Import video, audio or images, then drag them onto the timeline (or double-click to add at the playhead).</p>}
            {media.map((m) => (
              <div key={m.id} className={`bin-item${m.missing ? ' missing' : ''}`} draggable onDragStart={(e) => { e.dataTransfer.setData('application/x-cutline-media', m.id); e.dataTransfer.effectAllowed = 'copy'; }} onDoubleClick={() => add(m)} title={m.path}>
                <span className="ico">{ICON[m.kind]}</span>
                <span className="nm">{m.name}</span>
                <span className="meta">{m.kind !== 'image' ? short(m.duration) : ''}{used.get(m.id) ? ` · ×${used.get(m.id)}` : ''}{m.kind === 'video' && !m.proxy && m.width > 1280 ? ' · …' : ''}</span>
              </div>
            ))}
          </div>
        </>
      ) : (
        <div className="bin-list text-presets">
          {[['title', 'Title', 'Big centred heading'], ['lower', 'Lower third', 'Name or label, bottom left'], ['caption', 'Caption', 'Subtitle line at the bottom'], ['plain', 'Plain text', 'Outlined text anywhere']].map(([k, n, d]) => (
            <button key={k} className="preset" onClick={() => addTextClip({ preset: k, text: k === 'lower' ? 'Your Name' : k === 'caption' ? 'Caption with a *highlight*' : n })}>
              <b>{n}</b><span className="dim small">{d}</span>
            </button>
          ))}
          <p className="dim small pad">Adds at the playhead on a free text track. Edit the words in the Inspector.</p>
        </div>
      )}
    </div>
  );
}

export function SettingsModal({ settings, onChange, close }) {
  const [key, setKey] = useState('');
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
        <h4>Claude API key</h4>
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
        <p className="small dim">Opus is the most capable; Sonnet is faster and cheaper; Haiku is the cheapest. Medium effort suits most edits.</p>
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
    const out = await api.exporter.choose(project.name);
    if (!out) return;
    setErr(null); setDone(null); setProg({ stage: 'Preparing', fraction: 0 });
    const t = clock.get().t;
    const opts = { width: sizes[res][0], height: sizes[res][1], quality, normalize, range: range === 'all' ? null : [Math.max(0, t), Math.min(TL.projectDuration(project), t + 30)] };
    try { const r = await api.exporter.start({ project, projectPath: path, texts: textBitmaps(project), out, opts }); setDone(r); }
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
        <p>{report.clips} clips: {report.graphics} graphics, {report.captions} captions, {report.sounds} sound effects; {report.cuts} pacing cuts and {report.zooms} zooms became cuts and keyframes.</p>
        <p className="small dim">Preview copies are being made in the background (see the media panel). Until each is ready, that clip may play slowly.</p>
        {report.warnings?.length > 0 && <><h4>Notes</h4><ul className="small">{report.warnings.map((w) => <li key={w}>{w}</li>)}</ul></>}
        <div className="row-btns end"><button className="primary" onClick={close}>Start editing</button></div>
      </div>
    </div>
  );
}

export function ShortcutsModal({ close }) {
  const rows = [['Space', 'Play / pause'], ['← / →', 'One frame back / forward'], ['Shift + ← / →', 'One second back / forward'], ['S', 'Split at the playhead'], ['Delete', 'Delete the selected clip'], ['Ctrl + Z / Ctrl + Shift + Z', 'Undo / redo'], ['Ctrl + S', 'Save (also saves automatically)'], ['Ctrl + E', 'Export'], ['Ctrl + wheel', 'Zoom the timeline'], ['Home / End', 'Start / end'], ['K', 'Keyframe all properties of the selected clip at the playhead']];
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
