// The home page: start something new, pick up recent work, or find AI-assisted projects that
// already exist on this computer (Cutline projects, talking-head pipeline projects that can be
// imported, Hyperframes projects and folders worked on with Claude Code).
import { useEffect, useMemo, useState } from 'react';
import { editor, toast } from '../store.js';
import { newProject, openProject, importPipeline, setProject, openHyperframes } from '../actions.js';
import { short } from '../lib/format.js';
import Icon, { IconButton } from './Icon.jsx';
import Watch from './Watch.jsx';
import CapCutDrafts from './CapCutDrafts.jsx';

const api = window.cutline;
const when = (ms) => {
  if (!ms) return '';
  const d = (Date.now() - ms) / 86400000;
  if (d < 1 / 24) return 'just now';
  if (d < 1) return `${Math.round(d * 24)} h ago`;
  if (d < 30) return `${Math.round(d)} day${Math.round(d) === 1 ? '' : 's'} ago`;
  return new Date(ms).toLocaleDateString();
};
const GROUPS = [
  ['cutline', 'Cutline projects', 'Open in the editor'],
  ['pipeline', 'Talking-head projects', 'Made with the talking-head-editor pipeline: import them as an editable timeline'],
  ['hyperframes', 'Hyperframes projects', 'Motion graphics: opens the rendered video in the editor'],
  ['claude', 'Claude Code workspaces', 'Folders you have worked on with Claude Code'],
];

export default function Home({ openSettings, settings }) {
  const [ask, setAsk] = useState('');
  const start = () => { if (ask.trim()) newProject(ask.trim()); };
  const [recent, setRecent] = useState(null);
  const [scan, setScan] = useState(null);
  const [progress, setProgress] = useState(null);
  const [filter, setFilter] = useState(''), [watching, setWatching] = useState(null);
  const [tab, setTab] = useState(() => editor.get().homeTab || 'recent');
  useEffect(() => { editor.set({ homeTab: null }); return api.on('menu', (m) => { if (m === 'import-capcut') setTab('capcut'); }); }, []);

  const loadRecent = () => api.project.recentInfo().then(setRecent);
  useEffect(() => { loadRecent(); api.scan.last().then(setScan); }, []);
  useEffect(() => api.on('scan:progress', setProgress), []);

  async function runScan() {
    setTab('scan');
    setProgress({ dirs: 0, found: 0 });
    try { const r = await api.scan.start(); if (r && !r.cancelled) setScan(r); } catch (e) { toast(String(e.message || e), 'error'); }
    setProgress(null);
  }
  async function importFolder(dir) {
    try { const r = await api.project.importPipeline(dir); if (r) setProject(r, r.report); } catch (e) { toast(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error'); }
  }
  const items = useMemo(() => (scan?.items || []).filter((x) => !filter || `${x.name} ${x.path}`.toLowerCase().includes(filter.toLowerCase())), [scan, filter]);
  const cutlineIn = (dir) => (scan?.items || []).find((x) => x.type === 'cutline' && x.path.toLowerCase().startsWith(dir.toLowerCase() + '\\'));

  return (
    <div className="home">
      <aside className="home-nav">
        <div className="home-logo"><Icon name="cut" size={18} /> Cutline Studio</div>
        <button className={tab === 'recent' ? 'on' : ''} onClick={() => setTab('recent')}><Icon name="clock" /> Recent work</button>
        <button className={tab === 'scan' ? 'on' : ''} onClick={() => setTab('scan')}><Icon name="scan" /> Projects on this computer {scan?.items ? <span className="count-pill">{scan.items.length}</span> : null}</button>
        <button className={tab === 'capcut' ? 'on' : ''} onClick={() => setTab('capcut')}><Icon name="video" /> CapCut projects</button>
        <div className="grow" />
        <button onClick={openSettings}><Icon name="settings" /> Settings</button>
      </aside>
      <main className="home-main">
        <h1>What are we making?</h1>
        <div className="composer home-ask">
          <textarea rows={2} aria-label="Describe your film" placeholder={settings?.demo ? 'Describe your film. This browser demo plays a few scripted requests' : 'Describe your film, for example: a 30 second reel from my Donegal clips, cut to the music, with a title'} value={ask} onChange={(e) => setAsk(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); start(); } }} />
          <div className="composer-row"><span className="dim small grow">Starts a new project and hands this to the assistant</span><IconButton icon="up" className="send" title="Start" disabled={!ask.trim()} onClick={start} /></div>
        </div>
        <div className="home-actions">
          <button className="primary big" onClick={() => newProject()}><Icon name="plus" /> New project</button>
          <button className="big" onClick={() => openProject()}>Open project…</button>
          <button className="big" onClick={() => setTab('capcut')}>Import from CapCut</button>
          <button className="big" onClick={() => importPipeline()}>Import talking-head project…</button>
          <button className="big" onClick={() => openHyperframes()}>Open Hyperframes project…</button>
        </div>

        {tab === 'capcut' && <CapCutDrafts when={when} />}

        {tab === 'recent' && (
          <section>
            <h2>Recent work</h2>
            {recent === null ? <p className="dim">Loading…</p> : !recent.length ? <p className="dim">Nothing yet. Start a new project, or look for projects already on this computer.</p> : (
              <div className="cards">
                {recent.map((r) => (
                  <div key={r.path} className={`card${r.missing ? ' missing' : ''}`}>
                    <Watch path={r.missing || settings?.demo ? null : r.path} name={r.name} ratio={r.size ? r.size.replace('×', ' / ') : '9 / 16'} picture={r.thumb ? `${api.media.url(r.thumb)}?v=${Math.round(r.thumbAt)}` : null} label={r.missing ? 'Missing' : 'No picture yet'} onOpen={r.missing ? null : () => openProject(r.path)} />
                    <div className="card-title" title={r.path}>{r.name}</div>
                    <div className="dim small path-line" title={r.path}>{r.path}</div>
                    <div className="small">{r.missing ? 'File not found' : `${when(r.modified)} · ${r.clips} clips · ${short(r.duration || 0)} · ${r.size}`}</div>
                    <div className="row-btns">
                      {!r.missing && <button className="primary" onClick={() => openProject(r.path)}>Open</button>}
                      {!r.missing && <button onClick={() => api.shell.reveal(r.path)}>Show in folder</button>}
                      <button className="ghost small" onClick={async () => { await api.project.forget(r.path); loadRecent(); }}>Remove from list</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {tab === 'scan' && (
          <section>
            <h2>AI-assisted projects on this computer</h2>
            <p className="dim small">Looks through every drive (skipping system, program and cache folders) for Cutline projects, talking-head pipeline projects, Hyperframes projects and folders you have worked on with Claude Code. It only reads; nothing is changed or sent anywhere.</p>
            <div className="row-btns">
              {progress ? <button onClick={() => api.scan.cancel()}>Stop scan</button> : <button className="primary" onClick={runScan}>{scan ? 'Scan again' : 'Scan this computer'}</button>}
              {progress && <span className="small dim">Scanning… {progress.dirs.toLocaleString()} folders, {progress.found} found <span className="path-line">{progress.at}</span></span>}
              {!progress && scan && <span className="small dim">Last scan {when(scan.at)}: {scan.dirs.toLocaleString()} folders on {scan.roots.join(' ')}</span>}
              <span className="grow" />
              {scan && <input placeholder="Filter" value={filter} onChange={(e) => setFilter(e.target.value)} />}
            </div>
            {scan && GROUPS.map(([type, title, hint]) => {
              const list = items.filter((x) => x.type === type);
              if (!list.length) return null;
              return (
                <div key={type} className="group">
                  <h3>{title} <span className="count-pill">{list.length}</span> <span className="dim small">{hint}</span></h3>
                  <div className="rows">
                    {list.map((x) => {
                      const existing = x.type === 'pipeline' && cutlineIn(x.path);
                      return (
                        <div key={x.type + x.path}><div className={`row-item${x.exists === false ? ' missing' : ''}`}>
                          <div className="ri-main">
                            <div className="ri-name">{x.name}</div>
                            <div className="dim small path-line" title={x.path}>{x.path}</div>
                          </div>
                          <div className="ri-meta small dim">{when(x.modified)}{x.sessions ? ` · ${x.sessions} session${x.sessions > 1 ? 's' : ''}` : ''}{x.exists === false ? ' · folder gone' : ''}</div>
                          <div className="ri-btns">
                            {x.type === 'cutline' && <button aria-expanded={watching === x.path} onClick={() => setWatching(watching === x.path ? null : x.path)}>{watching === x.path ? 'Close' : 'Play'}</button>}
                            {x.type === 'cutline' && <button className="primary" onClick={() => openProject(x.path)}>Open</button>}
                            {x.type === 'pipeline' && (existing ? <button className="primary" onClick={() => openProject(existing.path)}>Open</button> : <button className="primary" onClick={() => importFolder(x.path)}>Import</button>)}
                            {x.type === 'hyperframes' && <button className="primary" onClick={() => openHyperframes(x.path)} title="Opens the project's rendered video in the editor">Open in editor</button>}
                            {x.type === 'pipeline' && existing && <button onClick={() => importFolder(x.path)} title="Make a fresh timeline from the pipeline's files">Import again</button>}
                            {x.exists !== false && <button onClick={() => (x.type === 'cutline' ? api.shell.reveal(x.path) : api.shell.open(x.path))}>{x.type === 'cutline' ? 'Show in folder' : 'Open folder'}</button>}
                          </div>
                        </div>
                        {watching === x.path && <div className="row-watch"><Watch path={x.path} name={x.name} auto onOpen={() => openProject(x.path)} /></div>}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            {scan && !items.length && <p className="dim">Nothing matches.</p>}
          </section>
        )}
      </main>
    </div>
  );
}
