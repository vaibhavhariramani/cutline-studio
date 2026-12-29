// Earlier versions of the edit: ones the person named, and one from before each request to an agent.
import { useEffect, useState } from 'react';
import { editor, toast } from '../store.js';
import { restoreVersion, saveVersion } from '../actions.js';
import { errText } from '../lib/format.js';
import { IconButton } from './Icon.jsx';

const api = window.cutline;
const when = (at) => { const d = new Date(at), today = new Date().toDateString() === d.toDateString(); return d.toLocaleString([], today ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
export default function VersionsModal({ close }) {
  const path = editor.use((s) => s.path);
  const [list, setList] = useState(null), [name, setName] = useState('');
  const load = () => api.versions.list(path).then(setList, (e) => { setList([]); toast(errText(e), 'error'); });
  useEffect(() => { load(); }, []);
  const act = (fn) => async () => { try { await fn(); } catch (e) { toast(errText(e), 'error'); } };
  const save = act(async () => { await saveVersion(name.trim() || 'Version'); setName(''); toast('Version saved'); load(); });
  return (
    <div className="modal-bg" onMouseDown={close}>
      <div className="modal versions" role="dialog" aria-label="Versions" onMouseDown={(e) => e.stopPropagation()}>
        <h3>Versions</h3>
        <form className="row-btns" onSubmit={(e) => { e.preventDefault(); save(); }}><input className="grow" autoFocus placeholder="Name this version, e.g. First cut" value={name} onChange={(e) => setName(e.target.value)} /><button className="primary">Save version</button></form>
        <p className="dim small">A version is also saved before each request to the assistant or another agent; the last 20 of those are kept.</p>
        <ul>
          {list?.map((v) => (
            <li key={v.id}><div className="grow"><b>{v.name}</b><small>{when(v.at)} · {v.clips} clips{v.auto ? ' · automatic' : ''}</small></div>
              <button onClick={act(async () => { await restoreVersion(v.id); close(); toast(`Back to "${v.name}". Undo returns to where you were.`); })}>Go back to this</button>
              <IconButton icon="trash" title={`Delete version ${v.name}`} onClick={act(async () => { await api.versions.remove(path, v.id); load(); })} /></li>
          ))}
          {list && !list.length && <li className="dim">No versions yet.</li>}
        </ul>
        <div className="row-btns end"><button onClick={close}>Close</button></div>
      </div>
    </div>
  );
}
