import { useEffect, useState } from 'react';
import { editor, clock, undo, redo, quiet, commit, toast } from './store.js';
import * as TL from '@cutline/engine';
import { save, newProject, openProject, importPipeline, importMedia, splitAtPlayhead, deleteSelection, rippleDeleteSelection, trimAtPlayhead, setProject, goHome, saveThumb, openHyperframes, copySelection, paste, duplicateClip, toggleMarker } from './actions.js';
import { toggle, step, seek } from './playback.js';
import { runTool } from './agentTools.js';
import Preview from './components/Preview.jsx';
import Timeline from './components/Timeline.jsx';
import Inspector from './components/Inspector.jsx';
import ChatPanel from './components/ChatPanel.jsx';
import { MediaBin, SettingsModal, ExportModal, ReportModal, ShortcutsModal } from './components/Panels.jsx';
import Home from './components/Home.jsx';
import SendModal from './components/SendModal.jsx';
import { applyTheme } from './lib/theme.js';
import SilenceModal from './components/SilenceModal.jsx';

const api = window.cutline;

export default function App() {
  const project = editor.use((s) => s.project);
  const path = editor.use((s) => s.path);
  const dirty = editor.use((s) => s.dirty);
  const modal = editor.use((s) => s.modal);
  const tab = editor.use((s) => s.rightTab);
  const busy = editor.use((s) => s.busy);
  const toastMsg = editor.use((s) => s.toast);
  const past = editor.use((s) => s.past.length), future = editor.use((s) => s.future.length);
  const [settings, setSettings] = useState(null);
  const [booted, setBooted] = useState(false);

  useEffect(() => applyTheme(), []);
  // ── start: settings, then the last project ──
  useEffect(() => {
    (async () => {
      const [s, info] = await Promise.all([api.settings.get(), api.info()]);
      setSettings({ ...s, models: info.models, demo: info.demo });
      try { const last = await api.project.last(); if (last) setProject(last); } catch { /* start empty */ }
      setBooted(true);
    })();
  }, []);
  const onSettings = (s) => setSettings((old) => ({ ...old, ...s }));
  const modelLabel = settings?.models?.[settings?.model]?.label;

  // ── messages from the main process ──
  useEffect(() => {
    const offs = [
      api.on('menu', (cmd) => {
        const has = Boolean(editor.get().project);
        if (cmd === 'home') { if (has) goHome(); }
        else if (cmd === 'new') newProject(); else if (cmd === 'open') openProject(); else if (cmd === 'import-pipeline') importPipeline(); else if (cmd === 'open-hyperframes') openHyperframes();
        else if (cmd === 'settings') editor.set({ modal: { type: 'settings' } }); else if (cmd === 'shortcuts') editor.set({ modal: { type: 'shortcuts' } });
        else if (!has) return;
        else if (cmd === 'import-media') importMedia(); else if (cmd === 'save') saveThumb().then(save).then(() => toast('Saved'));
        else if (cmd === 'export') editor.set({ modal: { type: 'export' } }); else if (cmd === 'send-capcut' || cmd === 'send-resolve') editor.set({ modal: { type: 'send', target: cmd.slice(5) } }); else if (cmd === 'undo') undo(); else if (cmd === 'redo') redo();
      }),
      api.on('media:proxy', ({ id, proxy }) => {
        const p = editor.get().project;
        if (p?.media.some((m) => m.id === id && m.proxy !== proxy)) quiet({ ...p, media: p.media.map((m) => (m.id === id ? { ...m, proxy } : m)) });
      }),
      api.on('media:thumb', ({ id, file }) => editor.set({ thumbs: { ...(editor.get().thumbs || {}), [id]: api.media.url(file) } })),
      api.on('media:strip', (s) => { const all = editor.get().strips || {}; editor.set({ strips: { ...all, [s.id]: { ...(all[s.id] || {}), [s.kind]: { ...s, url: api.media.url(s.file) } } } }); }),
      api.on('media:proxy-error', ({ id, error }) => toast(`Preview copy failed: ${error.slice(0, 160)}`, 'error')),
      api.on('media:queue', (q) => editor.set({ proxyQueue: q.busy ? q : null })),
      api.on('busy', (b) => editor.set({ busy: b })),
      api.on('app:before-close', async () => { try { await saveThumb(); await save(); } finally { api.closeOk(); } }),
      api.on('agent:tool-call', async ({ id, name, input }) => {
        try { api.agent.toolResult(id, await runTool(name, input)); } catch (e) { api.agent.toolResult(id, null, String(e.message || e)); }
      }),
    ];
    return () => offs.forEach((f) => f());
  }, []);

  // ── autosave a second after the last change ──
  useEffect(() => {
    if (!dirty || !path) return;
    const id = setTimeout(() => save().catch((e) => toast(`Could not save: ${e.message}`, 'error')), 1000);
    return () => clearTimeout(id);
  }, [project, dirty, path]);
  useEffect(() => { document.title = project ? `${project.name}${dirty ? ' •' : ''} — Cutline Studio` : 'Cutline Studio'; }, [project?.name, dirty]);

  // ── keyboard ──
  useEffect(() => {
    const onKey = (e) => {
      if (!editor.get().project || editor.get().modal) return;
      const tag = e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const k = e.key, ctrl = e.ctrlKey || e.metaKey;
      if (k === ' ') { e.preventDefault(); toggle(); }
      else if (ctrl && k.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
      else if (ctrl && k.toLowerCase() === 'y') { e.preventDefault(); redo(); }
      // words marked in the chat are copied as words
      else if (ctrl && k.toLowerCase() === 'c') { if (!String(window.getSelection()) && copySelection()) e.preventDefault(); }
      else if (ctrl && k.toLowerCase() === 'v') { e.preventDefault(); paste(); }
      else if (ctrl && k.toLowerCase() === 'd') { e.preventDefault(); duplicateClip(); }
      else if (!ctrl && k.toLowerCase() === 'm') toggleMarker();
      else if (k === 'ArrowLeft') { e.preventDefault(); e.shiftKey ? seek(clock.get().t - 1) : step(-1); }
      else if (k === 'ArrowRight') { e.preventDefault(); e.shiftKey ? seek(clock.get().t + 1) : step(1); }
      else if (k === 'Home') seek(0);
      else if (k === 'End') seek(TL.projectDuration(editor.get().project));
      else if (!ctrl && k.toLowerCase() === 's') splitAtPlayhead();
      else if ((k === 'Delete' || k === 'Backspace') && e.shiftKey) rippleDeleteSelection();
      else if (k === 'Delete' || k === 'Backspace') deleteSelection();
      else if (!ctrl && k.toLowerCase() === 'q') trimAtPlayhead('left');
      else if (!ctrl && k.toLowerCase() === 'w') trimAtPlayhead('right');
      else if (!ctrl && k.toLowerCase() === 'k') {
        const p = editor.get().project, c = p.clips.find((x) => x.id === editor.get().selection);
        if (!c || c.kind === 'audio') return;
        const tl = TL.snap(clock.get().t - c.start, p.settings.fps);
        if (tl < 0 || tl > TL.clipDuration(c)) return;
        let n = c;
        for (const prop of TL.PROPS) n = TL.setKeyframe(n, prop, tl, TL.valueAt(c, prop, tl));
        commit(TL.updateClip(p, c.id, { keyframes: n.keyframes }));
        toast('Keyframe set on every property');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const modals = (
    <>
      {modal?.type === 'settings' && <SettingsModal settings={settings} onChange={onSettings} close={() => editor.set({ modal: null })} />}
      {modal?.type === 'export' && project && <ExportModal close={() => editor.set({ modal: null })} />}
      {modal?.type === 'send' && project && <SendModal target={modal.target} close={() => editor.set({ modal: null })} />}
      {modal?.type === 'silence' && project && <SilenceModal close={() => editor.set({ modal: null })} />}
      {modal?.type === 'report' && <ReportModal report={modal.report} close={() => editor.set({ modal: null })} />}
      {modal?.type === 'shortcuts' && <ShortcutsModal close={() => editor.set({ modal: null })} />}
      {busy && <div className="modal-bg"><div className="modal small-modal"><div className="spinner" /> {busy.text}</div></div>}
      {toastMsg && <div className={`toast ${toastMsg.kind}`}>{toastMsg.text}</div>}
    </>
  );
  if (!booted) return <div className="boot">Cutline Studio</div>;
  if (!project) return <><Home openSettings={() => editor.set({ modal: { type: 'settings' } })} />{modals}</>;

  return (
    <div className="app">
      <header className="topbar">
        <button className="home-btn" onClick={goHome} title="Home: recent work and projects on this computer (Ctrl+H)">⌂ Home</button>
        <span className="logo">✂ Cutline</span>
        <input className="pname" value={project.name} onChange={(e) => quiet({ ...project, name: e.target.value })} onKeyDown={(e) => e.stopPropagation()} title={path} />
        <span className="dim small">{dirty ? 'Saving…' : 'Saved'}</span>
        {settings?.demo && <a className="demo-tag" href="https://github.com/vaibhavhariramani/cutline-studio/releases" target="_blank" rel="noreferrer">Browser demo: your files stay in this tab. Get the desktop app to export</a>}
        <span className="grow" />
        <button onClick={() => undo()} disabled={!past} title="Undo (Ctrl+Z)">↶</button>
        <button onClick={() => redo()} disabled={!future} title="Redo (Ctrl+Shift+Z)">↷</button>
        <span className="sep" />
        <button onClick={() => importMedia()}>Import media</button>
        <button onClick={() => editor.set({ modal: { type: 'settings' } })} title="Settings and API key">⚙</button>
        <button onClick={() => editor.set({ modal: { type: 'send', target: 'capcut' } })} title="Carry on editing in CapCut or DaVinci Resolve">Send to…</button>
        <button className="primary" onClick={() => editor.set({ modal: { type: 'export' } })}>Export</button>
      </header>
      <div className="main">
        <aside className="left"><MediaBin /></aside>
        <section className="center"><Preview /></section>
        <aside className="right">
          <div className="tabs">
            <button className={tab === 'inspector' ? 'on' : ''} onClick={() => editor.set({ rightTab: 'inspector' })}>Inspector</button>
            <button className={tab === 'chat' ? 'on' : ''} onClick={() => editor.set({ rightTab: 'chat' })}>✦ Assistant</button>
          </div>
          <div className="right-body" style={{ display: tab === 'inspector' ? 'block' : 'none' }}><Inspector /></div>
          <div className="right-body" style={{ display: tab === 'chat' ? 'flex' : 'none' }}><ChatPanel settings={{ ...settings, modelLabel }} openSettings={() => editor.set({ modal: { type: 'settings' } })} /></div>
        </aside>
      </div>
      <Timeline />
      {modals}
    </div>
  );
}
