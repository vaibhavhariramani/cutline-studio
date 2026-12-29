import { useEffect, useState } from 'react';
import { editor, clock, undo, redo, quiet, commit, toast } from './store.js';
import * as TL from '@cutline/engine';
import { save, newProject, openProject, importPipeline, importMedia, splitAtPlayhead, deleteSelection, rippleDeleteSelection, trimAtPlayhead, setProject, goHome, saveThumb, openHyperframes, copySelection, paste, duplicateClip, toggleMarker } from './actions.js';
import { toggle, step, seek } from './playback.js';
import { runTool } from './agentTools.js';
import { pointAt, refTo } from './live.js';
import Preview from './components/Preview.jsx';
import Timeline from './components/Timeline.jsx';
import Inspector from './components/Inspector.jsx';
import ChatPanel from './components/ChatPanel.jsx';
import { MediaBin, SettingsModal, ExportModal, ReportModal, ShortcutsModal } from './components/Panels.jsx';
import Home from './components/Home.jsx';
import SendModal from './components/SendModal.jsx';
import { applyTheme } from './lib/theme.js';
import SilenceModal from './components/SilenceModal.jsx';
import VersionsModal from './components/VersionsModal.jsx';
import Icon, { IconButton } from './components/Icon.jsx';

const api = window.cutline;

// the widths of the panes, kept on this computer
const SIZES = { lib: 270, insp: 290, chat: 340, tl: Math.round(window.innerHeight * 0.38) }, LIMITS = { lib: [220, 460], insp: [250, 460], chat: [280, 560], tl: [180, 640] };
const loadSizes = () => { try { return { ...SIZES, ...JSON.parse(localStorage.getItem('cutline-panes') || '{}') }; } catch { return SIZES; } };
function Splitter({ k, dir, sizes, setSizes, label }) {
  const set = (v) => setSizes((s) => { const n = { ...s, [k]: Math.round(Math.max(LIMITS[k][0], Math.min(LIMITS[k][1], v))) }; try { localStorage.setItem('cutline-panes', JSON.stringify(n)); } catch { /* lasts until the window closes */ } return n; });
  const down = (e) => {
    const at = dir === 'y' ? e.clientY : e.clientX, from = sizes[k], el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (ev) => set(from + ((dir === 'y' ? ev.clientY : ev.clientX) - at) * (dir === 'x' ? 1 : -1));
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  };
  const key = (e) => { const d = { ArrowLeft: dir === 'x' ? -16 : 16, ArrowRight: dir === 'x' ? 16 : -16, ArrowUp: 16, ArrowDown: -16 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); set(sizes[k] + d); } };
  return <div className={`splitter ${dir === 'y' ? 'h' : 'v'}`} role="separator" aria-orientation={dir === 'y' ? 'horizontal' : 'vertical'} aria-label={label} aria-valuenow={sizes[k]} tabIndex={0} onPointerDown={down} onKeyDown={key} onDoubleClick={() => set(SIZES[k])} />;
}

// Ctrl+K: ask about what is selected, or the marked stretch, or this moment
function askSelection() {
  const { project: p, selection, stretch } = editor.get(), c = p.clips.find((x) => x.id === selection);
  pointAt(stretch ? refTo.stretch(stretch.a, stretch.b) : c ? refTo.clip(p, c) : refTo.moment(clock.get().t));
}

export default function App() {
  const project = editor.use((s) => s.project);
  const path = editor.use((s) => s.path);
  const dirty = editor.use((s) => s.dirty);
  const modal = editor.use((s) => s.modal);
  const lib = editor.use((s) => s.libOpen), insp = editor.use((s) => s.inspOpen), chat = editor.use((s) => s.chatOpen);
  const [sizes, setSizes] = useState(loadSizes);
  const busy = editor.use((s) => s.busy);
  const toastMsg = editor.use((s) => s.toast);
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

  // ── messages from the main process ──
  useEffect(() => {
    const offs = [
      api.on('menu', (cmd) => {
        const has = Boolean(editor.get().project);
        if (cmd === 'home') { if (has) goHome(); }
        else if (cmd === 'new') newProject(); else if (cmd === 'open') openProject(); else if (cmd === 'import-capcut') { editor.set({ homeTab: 'capcut' }); if (has) goHome(); } else if (cmd === 'import-pipeline') importPipeline(); else if (cmd === 'open-hyperframes') openHyperframes();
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
      api.on('agent:tool-call', async ({ id, name, input, client }) => {
        try { api.agent.toolResult(id, await runTool(name, input, client)); } catch (e) { api.agent.toolResult(id, null, String(e.message || e)); }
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
  useEffect(() => { document.title = project ? `${project.name}${dirty ? ' •' : ''} · Cutline Studio` : 'Cutline Studio'; }, [project?.name, dirty]);

  // ── keyboard ──
  useEffect(() => {
    const onKey = (e) => {
      if (!editor.get().project || editor.get().modal) return;
      const tag = e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const k = e.key, ctrl = e.ctrlKey || e.metaKey;
      if (k === ' ' && tag === 'BUTTON') return; // the focused button is pressed
      if (k === 'Escape' && (editor.get().marking || editor.get().stretch)) editor.set({ marking: false, stretch: null });
      else if (ctrl && k.toLowerCase() === 'k') { e.preventDefault(); askSelection(); }
      else if (k === ' ') { e.preventDefault(); toggle(); }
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
      {modal?.type === 'settings' && <SettingsModal focus={modal.at} settings={settings} onChange={onSettings} close={() => editor.set({ modal: null })} />}
      {modal?.type === 'export' && project && <ExportModal close={() => editor.set({ modal: null })} />}
      {modal?.type === 'send' && project && <SendModal target={modal.target} close={() => editor.set({ modal: null })} />}
      {modal?.type === 'silence' && project && <SilenceModal close={() => editor.set({ modal: null })} />}
      {modal?.type === 'versions' && project && <VersionsModal close={() => editor.set({ modal: null })} />}
      {modal?.type === 'report' && <ReportModal report={modal.report} close={() => editor.set({ modal: null })} />}
      {modal?.type === 'shortcuts' && <ShortcutsModal close={() => editor.set({ modal: null })} />}
      {busy && <div className="modal-bg"><div className="modal small-modal"><div className="spinner" /> {busy.text}</div></div>}
      {toastMsg && <div className={`toast ${toastMsg.kind}`}>{toastMsg.text}</div>}
    </>
  );
  if (!booted) return <div className="boot">Cutline Studio</div>;
  if (!project) return <><Home settings={settings} openSettings={() => editor.set({ modal: { type: 'settings' } })} />{modals}</>;

  const flip = (k) => editor.set({ [k]: !editor.get()[k] });
  return (
    <div className={`app${api.menu ? ' own-bar' : ''}`} style={{ '--w-lib': `${sizes.lib}px`, '--w-insp': `${sizes.insp}px`, '--w-chat': `${sizes.chat}px`, '--h-tl': `${sizes.tl}px` }}>
      <header className="titlebar">
        <IconButton icon="home" title="Home: recent work and projects on this computer (Ctrl+H)" onClick={goHome} />
        {api.menu && <IconButton icon="menu" title="Menu" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); api.menu(r.left, r.bottom + 2); }} />}
        <IconButton icon="panelleft" title="Library" on={lib} onClick={() => flip('libOpen')} />
        {settings?.demo && <a className="demo-tag" href="https://github.com/vaibhavhariramani/cutline-studio/releases" target="_blank" rel="noreferrer">Browser demo. Get the desktop app to export</a>}
        <span className="grow" />
        <input className="pname" aria-label="Project name" size={Math.max(8, Math.min(40, project.name.length + 1))} value={project.name} onChange={(e) => quiet({ ...project, name: e.target.value })} onKeyDown={(e) => e.stopPropagation()} title={path} />
        <span className={`saved${dirty ? ' busy' : ''}`} title={dirty ? 'Saving' : 'Saved on this computer'} />
        <span className="grow" />
        <IconButton icon="history" title="Versions: save one, or go back" onClick={() => editor.set({ modal: { type: 'versions' } })} />
        <IconButton icon="panelright" title="Inspector" on={insp} onClick={() => flip('inspOpen')} />
        <IconButton icon="chat" title="Assistant" on={chat} onClick={() => flip('chatOpen')} />
        <IconButton icon="settings" title="Settings" onClick={() => editor.set({ modal: { type: 'settings' } })} />
        <button className="bar-btn" onClick={() => editor.set({ modal: { type: 'send', target: 'capcut' } })} title="Carry on editing in CapCut or DaVinci Resolve"><Icon name="share" size={15} /> Send to</button>
        <button className="bar-btn primary" onClick={() => editor.set({ modal: { type: 'export' } })}>Export</button>
      </header>
      <div className="desk">
        <div className="stage-side">
          <div className="upper">
            {lib && <><aside className="left" aria-label="Library"><MediaBin /></aside><Splitter k="lib" dir="x" label="Library width" sizes={sizes} setSizes={setSizes} /></>}
            <section className="center" aria-label="Viewer"><Preview /></section>
            {insp && <><Splitter k="insp" dir="-x" label="Inspector width" sizes={sizes} setSizes={setSizes} /><aside className="right" aria-label="Inspector"><Inspector /></aside></>}
          </div>
          <Splitter k="tl" dir="y" label="Timeline height" sizes={sizes} setSizes={setSizes} />
          <Timeline />
        </div>
        {chat && <Splitter k="chat" dir="-x" label="Assistant width" sizes={sizes} setSizes={setSizes} />}
        {/* stays mounted when hidden, so a reply that is under way is not lost */}
        <div className="chat-side" hidden={!chat}><ChatPanel settings={settings} onSettings={onSettings} openSettings={() => editor.set({ modal: { type: 'settings' } })} /></div>
      </div>
      {modals}
    </div>
  );
}
