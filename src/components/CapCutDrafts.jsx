// CapCut drafts on this computer: bring them in as Cutline projects, and again when they change in CapCut.
import { useEffect, useMemo, useState } from 'react';
import { toast } from '../store.js';
import { openProject } from '../actions.js';
import Watch from './Watch.jsx';

const api = window.cutline;
const STATE = { new: 'Not imported', changed: 'Changed in CapCut', better: 'Imported; green screen can be added', done: 'Imported', empty: 'Empty' };
const TODO = new Set(['new', 'changed', 'better']);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

export default function CapCutDrafts({ when }) {
  const [data, setData] = useState(null), [progress, setProgress] = useState(null), [result, setResult] = useState(null);
  const [filter, setFilter] = useState(''), [open, setOpen] = useState(null), [show, setShow] = useState({});
  useEffect(() => { api.capcut.list().then(setData, (e) => toast(String(e.message || e), 'error')); }, []);
  useEffect(() => api.on('capcut:progress', (p) => setProgress(p.finished ? null : p)), []);
  const drafts = useMemo(() => (data?.drafts || []).filter((d) => !filter || [d.name, ...d.timelines.map((t) => t.name)].join(' ').toLowerCase().includes(filter.toLowerCase())), [data, filter]);
  const waiting = (data?.drafts || []).flatMap((d) => d.timelines).filter((t) => TODO.has(t.state)).length;
  const lost = (data?.drafts || []).flatMap((d) => d.timelines).some((t) => t.missing);

  async function run(names) {
    setResult(null);
    setProgress({ done: 0, total: names?.length || data.drafts.length, name: '' });
    try { const r = await api.capcut.import(names); if (r) { setData(r.list); setResult(r); } } catch (e) { toast(String(e.message || e), 'error'); }
    setProgress(null);
  }

  if (!data) return <section><h2>CapCut projects</h2><p className="dim">Looking for CapCut projects…</p></section>;
  return (
    <section>
      <h2>CapCut projects</h2>
      {!data.found ? <p className="dim">No CapCut projects folder was found on this computer.</p> : (
        <>
          <p className="dim small">Each timeline becomes a Cutline project that uses your original footage. CapCut&apos;s own projects are only read, never changed. Importing again brings in what changed in CapCut, and leaves alone any project you have since edited here.</p>
          <div className="row-btns">
            {progress ? <button onClick={() => api.capcut.cancel()}>Stop</button> : <button className="primary" disabled={!waiting && !lost} onClick={() => run()}>{waiting ? `Import ${plural(waiting, 'timeline')}` : lost ? 'Look for missing files' : 'Everything is imported'}</button>}
            {progress ? <span className="small dim">{progress.done} of {progress.total} · {progress.name}</span> : <button onClick={() => api.shell.open(data.out)} disabled={waiting && !data.drafts.some((d) => d.timelines.some((t) => t.file))}>Open folder</button>}
            <span className="grow" />
            <input placeholder="Filter" aria-label="Filter CapCut projects" value={filter} onChange={(e) => setFilter(e.target.value)} />
          </div>
          {result && (
            <div className="small" role="status">
              {plural(result.imported, 'project')} imported{result.updated ? `, ${result.updated} updated` : ''}{result.relinked ? `, ${plural(result.relinked, 'missing file')} found in another folder` : ''}{result.kept.length ? `. Left alone because you edited them here: ${result.kept.join(', ')}` : ''}{result.failed.length ? `. Could not read: ${result.failed.map((f) => f.name).join(', ')}` : ''}.
            </div>
          )}
          <div className="cards">
            {drafts.map((d) => {
              const one = d.timelines.length === 1 ? d.timelines[0] : null, todo = d.timelines.filter((t) => TODO.has(t.state)).length;
              const shown = d.timelines.find((t) => t.id === show[d.dir]?.id) || d.timelines.find((t) => t.file);
              return (
                <div key={d.dir} className="card">
                  <Watch key={shown?.file} path={shown?.file || null} auto={show[d.dir]?.n} name={one ? d.name : `${d.name}, ${shown?.name || ''}`} picture={d.cover ? api.media.url(d.cover) : null} label={one?.state === 'empty' ? 'Empty' : 'No picture yet'} onOpen={shown?.file ? () => openProject(shown.file) : null} />
                  <div className="card-title" title={d.name}>{d.name}</div>
                  <div className="dim small">{when(d.modified)}{one ? ` · ${STATE[one.state]}` : ` · ${d.timelines.length} timelines${todo ? `, ${todo} to import` : ''}`}{one?.missing ? ` · ${plural(one.missing, 'file')} missing` : ''}</div>
                  <div className="row-btns">
                    {one?.file && <button className="primary" onClick={() => openProject(one.file)}>Open</button>}
                    {todo > 0 && <button disabled={Boolean(progress)} onClick={() => run([d.name])}>{d.timelines.some((t) => t.file) ? 'Update' : 'Import'}</button>}
                    {(!one || one.notes.length > 0) && <button aria-expanded={open === d.dir} onClick={() => setOpen(open === d.dir ? null : d.dir)}>{one ? 'Differences' : 'Timelines'}</button>}
                  </div>
                  {open === d.dir && <div className="cc-more small">{d.timelines.map((t) => (
                    <div key={t.id}>
                      {!one && <><div>{t.name} <span className="dim">· {STATE[t.state]}{t.missing ? ` · ${plural(t.missing, 'file')} missing` : ''}</span></div>{t.file && <div className="row-btns"><button onClick={() => setShow({ ...show, [d.dir]: { id: t.id, n: (show[d.dir]?.n || 0) + 1 } })}>Play</button><button onClick={() => openProject(t.file)}>Open</button></div>}</>}
                      {t.notes.length > 0 && <details open={Boolean(one)}><summary className="dim">{plural(t.notes.length, 'difference')} from CapCut</summary><ul className="dim">{t.notes.map((n) => <li key={n}>{n}</li>)}</ul></details>}
                    </div>
                  ))}</div>}
                </div>
              );
            })}
          </div>
          {!drafts.length && <p className="dim">Nothing matches.</p>}
        </>
      )}
    </section>
  );
}
