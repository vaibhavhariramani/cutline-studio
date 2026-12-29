// The assistant, always beside the film: say what to change, or point at something first. Its steps show as they
// happen, and each request can be undone as a whole. The conversation is saved in the project.
import { useEffect, useMemo, useRef, useState } from 'react';
import { editor, clock, quiet, toast } from '../store.js';
import * as TL from '@cutline/engine';
import { saveVersion, restoreVersion, roughCut } from '../actions.js';
import { pointAt, refTo, unpoint, withRefs } from '../live.js';
import { errText } from '../lib/format.js';
import Icon, { IconButton } from './Icon.jsx';
import Menu from './Menu.jsx';

const api = window.cutline;
const SUGGEST = ['Add a title for the first 3 seconds', 'Zoom in a little whenever I say something important', 'Cut out mistakes and repeated sentences', 'Add my name as a lower third when I introduce myself'];
const DEMO = ['Cut the pauses and close the gaps', 'Zoom in when I say "lighthouse"', 'Add an end title', 'Mark the beats of the music'];
export const REF_ICON = { video: 'video', audio: 'audio', text: 'text', caption: 'captions', effect: 'effects', file: 'media', track: 'media', moment: 'clock', stretch: 'split', area: 'area', words: 'transcript' };
const took = (ms) => { const s = Math.max(1, Math.round(ms / 1000)); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`; };

const Chip = ({ r, onRemove }) => <span className="chip" title={r.text}><Icon name={REF_ICON[r.type] || 'at'} size={13} /><span>{r.label}</span>{onRemove && <button aria-label={`Remove ${r.label}`} onClick={onRemove}><Icon name="close" size={12} /></button>}</span>;

function Steps({ steps, ms, live }) {
  const [open, setOpen] = useState(false);
  if (!steps?.length) return null;
  // older projects stored each step as a plain sentence
  const list = steps.map((s) => (typeof s === 'string' ? { label: s } : s));
  const row = (s, i) => <li key={i} className={s.failed ? 'failed' : s.running ? 'running' : ''}><Icon name={s.running ? 'dot' : s.failed ? 'close' : 'check'} size={13} /><span>{s.label}{s.detail && <em> {s.detail}</em>}</span></li>;
  if (live) return <ul className="steps">{list.slice(-6).map(row)}</ul>;
  return (
    <>
      <button className="worked" aria-expanded={open} onClick={() => setOpen(!open)}>{ms ? `Worked ${took(ms)} · ` : ''}{list.length} step{list.length === 1 ? '' : 's'} <Icon name={open ? 'chevron' : 'right'} size={13} /></button>
      {open && <ul className="steps">{list.map(row)}</ul>}
    </>
  );
}

function Message({ m }) {
  const back = async () => { try { await restoreVersion(m.version); toast('Back to before this. Undo brings it back.'); } catch (e) { toast(errText(e), 'error'); } };
  return (
    <div className={`msg ${m.role}`}>
      {m.by && <div className="by"><Icon name="plug" size={13} /> {m.by}</div>}
      {m.refs?.length > 0 && <div className="chips">{m.refs.map((r, i) => <Chip key={i} r={r} />)}</div>}
      <Steps steps={m.steps} ms={m.from ? m.at - m.from : 0} />
      {m.text && <div className="body">{m.text}</div>}
      {m.version && m.steps?.length > 0 && <button className="goback" onClick={back} title="Put the film back to how it was before this request"><Icon name="history" size={13} /> Go back to before this</button>}
    </div>
  );
}

export default function ChatPanel({ settings, openSettings, onSettings }) {
  const project = editor.use((s) => s.project), busy = editor.use((s) => s.chatBusy), refs = editor.use((s) => s.refs) || [], steps = editor.use((s) => s.steps) || [];
  const ask = editor.use((s) => s.ask), askAt = editor.use((s) => s.askAt), other = editor.use((s) => s.agentAt);
  const [text, setText] = useState('');
  const [live, setLive] = useState(null); // the reply as it streams in
  const [menu, setMenu] = useState(null);
  const [rough, setRough] = useState(null);
  const list = useRef(null), box = useRef(null);
  const chat = project.chat || [], can = Boolean(settings?.hasKey);

  useEffect(() => { list.current?.scrollTo(0, list.current.scrollHeight); }, [chat.length, live, steps, rough]);
  useEffect(() => { if (askAt) box.current?.focus(); }, [askAt]);
  // a film described on the home page starts here
  useEffect(() => { if (!ask) return; editor.set({ ask: null }); if (can) send(ask); else { setText(ask); box.current?.focus(); } }, [ask]);
  useEffect(() => { const b = box.current; if (b) { b.style.height = 'auto'; b.style.height = `${Math.min(180, b.scrollHeight)}px`; } }, [text]);

  async function send(msg) {
    const words = (msg ?? text).trim();
    if (!words || editor.get().chatBusy) return;
    setText('');
    const about = editor.get().refs || [], from = Date.now(), path = editor.get().path;
    editor.set({ chatBusy: true, refs: [], steps: [] });
    let reply = '';
    const errors = [];
    const say = (add, more = {}) => { if (editor.get().path === path) { const p = editor.get().project; quiet({ ...p, ...more, chat: [...(p.chat || []), ...add] }); } };
    say([{ role: 'user', text: words, refs: about.length ? about : undefined, at: from }]);
    setLive({ reply });
    const off = api.on('agent:event', (e) => {
      if (e.type === 'text') reply += e.delta;
      else if (e.type === 'tool' && reply && !reply.endsWith('\n\n')) reply += '\n\n'; // what is said after a step starts a new paragraph
      else if (e.type === 'error') errors.push(e.text);
      setLive({ reply, errors: [...errors] });
    });
    let version = null, history;
    try {
      version = await saveVersion(`Before: ${words}`, true).catch(() => null);
      history = await api.agent.send(editor.get().project.agentMessages || [], withRefs(words, about));
    } catch (e) { errors.push(errText(e)); }
    off();
    const did = (editor.get().steps || []).filter((s) => !s.client).map(({ label, detail, failed }) => ({ label, detail, failed }));
    const add = errors.map((er) => ({ role: 'error', text: er, at: Date.now() }));
    if (reply.trim() || did.length) add.unshift({ role: 'assistant', text: reply.trim(), steps: did, from, at: Date.now(), version: version?.id });
    say(add, history ? { agentMessages: history } : {});
    setLive(null);
    editor.set({ chatBusy: false, steps: [] });
  }
  async function quickCut() {
    setRough('Finding the pauses');
    const from = Date.now(), path = editor.get().path, version = await saveVersion('Before the rough cut', true).catch(() => null);
    let add;
    try { const did = await roughCut({ onStep: setRough }); add = { role: 'assistant', by: 'Rough cut', text: `${did[0].toUpperCase()}${did.slice(1)}.`, steps: ['Looked for pauses, then for speech to caption'], from, at: Date.now(), version: version?.id }; } catch (e) { add = { role: 'error', text: errText(e), at: Date.now() }; }
    if (editor.get().path === path) { const p = editor.get().project; quiet({ ...p, chat: [...(p.chat || []), add] }); }
    setRough(null);
  }
  const clear = () => { if (confirm('Clear this conversation? The edits stay.')) quiet({ ...editor.get().project, chat: [], agentMessages: [] }); };

  const atItems = useMemo(() => {
    if (!menu) return [];
    const p = project, t = clock.get().t, sel = p.clips.find((c) => c.id === editor.get().selection), st = editor.get().stretch;
    const put = (r) => () => { if (menu.typed) setText((s) => s.replace(/@$/, '')); pointAt(r); };
    const here = TL.activeClips(p, t).filter((c) => c.id !== sel?.id).reverse().slice(0, 6);
    return [
      sel && { icon: REF_ICON[sel.kind], label: `Selected: ${refTo.clip(p, sel).label}`, run: put(refTo.clip(p, sel)) },
      { icon: 'clock', label: `This moment (${t.toFixed(1)} s)`, run: put(refTo.moment(t)) },
      st && { icon: 'split', label: `Marked stretch (${st.a.toFixed(1)} to ${st.b.toFixed(1)} s)`, run: put(refTo.stretch(st.a, st.b)) },
      { icon: 'area', label: 'A part of the picture…', run: () => { if (menu.typed) setText((s) => s.replace(/@$/, '')); editor.set({ marking: true, viewer: null }); } },
      here.length && { head: 'At the playhead' }, ...here.map((c) => ({ icon: REF_ICON[c.kind], label: refTo.clip(p, c).label, run: put(refTo.clip(p, c)) })),
      p.media.length && { head: 'Files' }, ...p.media.slice(0, 8).map((m) => ({ icon: m.kind === 'audio' ? 'audio' : m.kind === 'image' ? 'image' : 'video', label: m.name, run: put(refTo.media(m)) })),
    ];
  }, [menu]);
  const openAt = (typed) => { const r = box.current.getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom, above: r.top - 6, typed }); };
  const models = settings?.models || {};

  return (
    <aside className="chat" aria-label="Assistant">
      <div className="pane-head">
        <b>{settings?.demo ? 'Assistant (scripted demo)' : 'Assistant'}</b>
        <span className="grow" />
        {chat.length > 0 && <IconButton icon="trash" title="Clear this conversation" onClick={clear} />}
        <IconButton icon="history" title="Versions: go back to an earlier edit" onClick={() => editor.set({ modal: { type: 'versions' } })} />
      </div>
      <div className="chat-list" ref={list} aria-live="polite">
        {!chat.length && !live && !rough && (
          <div className="chat-empty">
            <h2>Say it, or point at it</h2>
            <p>You and the assistant edit the same timeline. Click a clip, a word or a spot in the picture, press <b>Ask</b>, and say what to change.</p>
            {can ? (settings?.demo ? DEMO : SUGGEST).map((s) => <button key={s} className="suggest" onClick={() => send(s)}>{s}</button>) : (
              <div className="setup">
                <button onClick={openSettings}><Icon name="apikey" /> <span><b>Use your Anthropic API key</b><small>The assistant works right here</small></span></button>
                <button onClick={() => editor.set({ modal: { type: 'settings', at: 'agents' } })}><Icon name="plug" /> <span><b>Connect Claude Code or Codex</b><small>An agent you already use edits this film</small></span></button>
              </div>
            )}
            <button className="suggest rough" onClick={quickCut}><Icon name="cut" size={15} /> <span><b>Rough cut</b><small>Cuts the pauses and adds captions. No key needed</small></span></button>
          </div>
        )}
        {chat.map((m, i) => <Message key={i} m={m} />)}
        {live && (
          <div className="msg assistant live">
            <Steps steps={steps.filter((s) => !s.client)} live />
            <div className="body">{live.reply || <span className="dots">Working</span>}</div>
            {live.errors?.map((er, j) => <div key={j} className="msg error">{er}</div>)}
          </div>
        )}
        {rough && <div className="msg assistant live"><span className="dots">{rough}</span></div>}
        {!live && other && other !== 'assistant' && <div className="msg assistant live"><span className="dots">{other} is working</span></div>}
      </div>
      <div className={`composer${can ? '' : ' off'}`}>
        {refs.length > 0 && <div className="chips">{refs.map((r) => <Chip key={r.id} r={r} onRemove={() => unpoint(r.id)} />)}</div>}
        <textarea ref={box} rows={2} aria-label="Message to the assistant" placeholder={can ? 'Say what to change. Type @ to point at a clip, a moment or a file' : 'Add an API key or connect an agent to edit by describing'}
          value={text} onChange={(e) => { setText(e.target.value); if (/(^|\s)@$/.test(e.target.value)) openAt(true); }}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (can) send(); else openSettings(); } }} />
        <div className="composer-row">
          <IconButton icon="plus" title="Point at something (@)" onClick={() => openAt(false)} />
          {can && !settings?.demo && <>
            <select className="quiet" aria-label="Model" value={settings.model} onChange={async (e) => onSettings(await api.settings.set({ model: e.target.value }))}>{Object.entries(models).map(([id, m]) => <option key={id} value={id}>{m.label}</option>)}</select>
            <select className="quiet" aria-label="Effort" value={settings.effort} onChange={async (e) => onSettings(await api.settings.set({ effort: e.target.value }))}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select>
          </>}
          <span className="grow" />
          {busy ? <IconButton icon="stop" className="send" title="Stop" onClick={() => api.agent.stop()} /> : <IconButton icon="up" className="send" title="Send (Enter)" disabled={!text.trim() || !can} onClick={() => send()} />}
        </div>
      </div>
      {menu && <Menu at={menu} items={atItems} close={() => setMenu(null)} />}
    </aside>
  );
}
