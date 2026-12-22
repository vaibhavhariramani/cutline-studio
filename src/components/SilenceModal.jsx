// Remove silences: find the pauses first and say how much would go, then cut them as one undoable change.
import { useState } from 'react';
import { editor, toast } from '../store.js';
import { findSilences, cutSilences } from '../actions.js';
import { errText } from '../lib/format.js';

export default function SilenceModal({ close }) {
  const project = editor.use((s) => s.project);
  const sel = editor.use((s) => s.selection);
  const [o, setO] = useState({ threshold: -35, min: 0.5, pad: 0.12 });
  const [found, setFound] = useState(null), [busy, setBusy] = useState(false), [err, setErr] = useState(null);
  const clip = project.clips.find((c) => c.id === sel);
  const set = (k) => (e) => { setO({ ...o, [k]: Number(e.target.value) }); setFound(null); };
  async function find() {
    setBusy(true); setErr(null); setFound(null);
    try { setFound(await findSilences(o)); } catch (e) { setErr(errText(e)); }
    setBusy(false);
  }
  function cut() {
    try { cutSilences(found); toast(`Removed ${found.ranges.length} pause(s), ${found.seconds.toFixed(1)} s. Ctrl+Z brings them back.`); close(); } catch (e) { setErr(errText(e)); }
  }
  return (
    <div className="modal-bg" onMouseDown={() => !busy && close()}>
      <div className="modal silence" onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <h3>Remove silences</h3>
        <p className="small dim">{clip ? `Listens to "${clip.label || clip.kind}".` : 'Listens to every clip with sound on the main video track.'} The gaps are closed on all unlocked tracks, so captions and overlays stay in step. Music is moved, not chopped.</p>
        <label>Quieter than <input type="range" min="-60" max="-15" step="1" value={o.threshold} onChange={set('threshold')} disabled={busy} /> <span className="val">{o.threshold} dB</span></label>
        <label>Pauses longer than <input type="range" min="0.2" max="3" step="0.05" value={o.min} onChange={set('min')} disabled={busy} /> <span className="val">{o.min.toFixed(2)} s</span></label>
        <label>Quiet to keep around speech <input type="range" min="0" max="0.5" step="0.01" value={o.pad} onChange={set('pad')} disabled={busy} /> <span className="val">{o.pad.toFixed(2)} s</span></label>
        {busy && <p className="dim"><span className="dots">Listening</span></p>}
        {err && <p className="error-text">{err}</p>}
        {found && <p>{found.ranges.length ? <>Found <b>{found.ranges.length}</b> pause(s), <b>{found.seconds.toFixed(1)} s</b> in total.</> : 'No pauses found. Raise the level if the room is noisy, or allow shorter pauses.'}</p>}
        <div className="row-btns end">
          <button onClick={close} disabled={busy}>Cancel</button>
          {found?.ranges.length ? <button className="primary" onClick={cut}>Remove them</button> : <button className="primary" onClick={find} disabled={busy}>Find pauses</button>}
        </div>
      </div>
    </div>
  );
}
