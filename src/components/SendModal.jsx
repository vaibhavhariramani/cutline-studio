// Send the project to CapCut or DaVinci Resolve, to carry on editing there.
import { useEffect, useState } from 'react';
import { editor } from '../store.js';
import { save, saveThumb, textBitmaps, exportLuts, exportPlan } from '../actions.js';

const api = window.cutline;
const NAME = { capcut: 'CapCut', resolve: 'DaVinci Resolve' };

export default function SendModal({ target: initial, close }) {
  const project = editor.use((s) => s.project);
  const path = editor.use((s) => s.path);
  const [target, setTarget] = useState(initial || 'capcut');
  const [bake, setBake] = useState(true);
  const [avail, setAvail] = useState(null);
  const [prog, setProg] = useState(null);
  const [done, setDone] = useState(null);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);
  useEffect(() => { api.handoff.available().then(setAvail); return api.on('handoff:progress', setProg); }, []);
  const hasFx = project.clips.some((c) => c.effects?.some((e) => e.on !== false)) || project.clips.some((c) => c.kind === 'effect');
  const clean = (e) => String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

  async function go() {
    setErr(null); setDone(null); setMsg(null); setProg({ stage: 'Preparing', fraction: 0 });
    try {
      await saveThumb(); await save();
      const r = await api.handoff.start({ target, project, projectPath: path, texts: await textBitmaps(project), luts: await exportLuts(project), plan: exportPlan(project), opts: { bake } });
      setDone(r);
    } catch (e) { setErr(clean(e)); }
    setProg(null);
  }
  async function launch() {
    try { const r = await api.handoff.launch(target); setMsg(r.running ? `${NAME[target]} is already open.` : `Starting ${NAME[target]}…`); } catch (e) { setErr(clean(e)); }
  }
  const missing = avail && ((target === 'capcut' && !avail.capcut) || (target === 'resolve' && !avail.resolve));

  return (
    <div className="modal-bg" onMouseDown={() => !prog && close()}>
      <div className="modal send-modal" onMouseDown={(e) => e.stopPropagation()}>
        <h3>Send to another editor</h3>
        <div className="send-targets">
          {['capcut', 'resolve'].map((t) => (
            <button key={t} className={`send-target${target === t ? ' on' : ''}`} disabled={!!prog} onClick={() => { setTarget(t); setDone(null); }}>
              <b>{NAME[t]}</b>
              <span className="dim small">{t === 'capcut' ? 'Opens as a CapCut project, with editable text.' : 'A timeline to import (File › Import › Timeline).'}</span>
              {avail && !(t === 'capcut' ? avail.capcut : avail.resolve) && <span className="small error-text">Not found on this computer</span>}
            </button>
          ))}
        </div>
        <p className="small">Comes across: every clip with its trim, speed and volume; position, scale and rotation with their keyframes; fades; {target === 'capcut' ? 'text as CapCut text; transitions, where CapCut has a similar one downloaded' : 'text as transparent pictures (exact look); transitions as cross dissolves'}; music and sound effects. Media stays where it is.</p>
        <label><input type="checkbox" checked={bake} onChange={(e) => setBake(e.target.checked)} disabled={!!prog} /> Bake colour and effects into the clips{hasFx ? '' : ' (this project has none)'}</label>
        <p className="small dim">{NAME[target]} cannot read Cutline's filters, LUTs, effects or effect clips. Baking renders them into copies of the affected clips (in a folder next to the project), so they look the same there; position and timing stay editable.{target === 'resolve' ? ' Without baking, each clip\'s colour comes as a LUT that a small script puts back in Resolve.' : ''}</p>
        {missing && <p className="error-text small">{NAME[target]} does not seem to be installed; the files are still written.</p>}
        {prog && <div className="progress"><div className="bar" style={{ width: `${Math.round(prog.fraction * 100)}%` }} /><span>{prog.stage}</span></div>}
        {err && <p className="error-text">{err}</p>}
        {done && (
          <div className="done">
            {done.target === 'capcut'
              ? <p>Made the CapCut project <b>{done.draftName}</b>{done.baked ? ` (${done.baked} clip(s) baked)` : ''}. {done.capcutRunning ? 'CapCut is open: go back to its home screen, or restart it, to see the new project at the top of the list.' : 'Open CapCut: it is at the top of your projects.'}</p>
              : <p>Wrote <b>{done.file.split(/[\\/]/).pop()}</b>{done.baked ? ` (${done.baked} clip(s) baked)` : ''}. In DaVinci Resolve: open or create a project, then <b>File › Import › Timeline…</b> and pick that file, with "Use sizing information" ticked.</p>}
            {done.lutScript && <p className="small">Colour: after importing, run <b>Workspace › Scripts › Edit › Cutline Studio - apply colour</b> to put each clip's LUT on its first node. <button className="tiny" onClick={async () => { try { await api.handoff.installResolveScript(done.lutScript); setMsg('Script added to Resolve\'s Scripts menu (restart Resolve if it is open).'); } catch (e) { setErr(clean(e)); } }}>Add the script to Resolve</button></p>}
            {done.notes?.length > 0 && <ul className="small dim">{done.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
            {msg && <p className="small">{msg}</p>}
            <div className="row-btns">
              <button className="primary" onClick={launch}>Open {NAME[done.target]}</button>
              <button onClick={() => api.shell.reveal(done.target === 'capcut' ? done.draft : done.file)}>Show {done.target === 'capcut' ? 'the project folder' : 'the file'}</button>
            </div>
          </div>
        )}
        <div className="row-btns end">
          {prog ? <button onClick={() => api.handoff.cancel()}>Cancel</button> : <><button onClick={close}>Close</button><button className="primary" onClick={go}>{done ? 'Send again' : `Send to ${NAME[target]}`}</button></>}
        </div>
      </div>
    </div>
  );
}
