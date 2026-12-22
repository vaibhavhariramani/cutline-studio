// The assistant: describe the edit and it is made with the editor's own tools.
// The conversation is saved in the project, so it is still there after a restart.
import { useEffect, useRef, useState } from 'react';
import { editor, quiet } from '../store.js';

const api = window.cutline;
const TOOL_LABEL = { get_project: 'Reading the project', list_clips: 'Looking at clips', search_text: 'Searching the words', add_text: 'Adding text', add_media: 'Adding media', update_clip: 'Changing a clip', delete_clips: 'Deleting clips', split_clip: 'Splitting a clip', set_keyframes: 'Setting keyframes', punch_in: 'Adding a zoom', add_track: 'Adding a track', seek: 'Moving the playhead', get_frame: 'Looking at the frame', undo: 'Undoing', list_library: 'Looking at the effects', add_effect: 'Adding an effect', edit_effect: 'Changing an effect', set_transition: 'Setting a transition', remove_silences: 'Cutting out silences', find_beats: 'Finding the beats', add_marker: 'Adding a marker', freeze_frame: 'Freezing a frame', duplicate_clip: 'Copying a clip' };
const SUGGEST = ['Add a title "Moving to Ireland" for the first 3 seconds', 'Zoom in to 115% whenever I say "important"', 'Cut out the long pauses', 'Add a slow zoom from 100% to 110% over the first 10 seconds'];

export default function ChatPanel({ settings, openSettings }) {
  const project = editor.use((s) => s.project);
  const busy = editor.use((s) => s.chatBusy);
  const [text, setText] = useState('');
  const [live, setLive] = useState(null); // the reply as it streams in
  const list = useRef(null);
  const chat = project.chat || [];

  useEffect(() => { list.current?.scrollTo(0, list.current.scrollHeight); }, [chat.length, live]);

  async function send(msg) {
    const words = (msg ?? text).trim();
    if (!words || busy) return;
    setText('');
    const p0 = editor.get().project;
    quiet({ ...p0, chat: [...(p0.chat || []), { role: 'user', text: words, at: Date.now() }] });
    editor.set({ chatBusy: true });
    let reply = '', steps = [], errors = [];
    setLive({ reply, steps });
    const off = api.on('agent:event', (e) => {
      if (e.type === 'text') reply += e.delta;
      else if (e.type === 'tool') steps = [...steps, TOOL_LABEL[e.name] || e.name];
      else if (e.type === 'error') errors.push(e.text);
      setLive({ reply, steps, errors: [...errors] });
    });
    try {
      const history = await api.agent.send(editor.get().project.agentMessages || [], words);
      const p = editor.get().project;
      const add = [];
      if (reply.trim() || steps.length) add.push({ role: 'assistant', text: reply.trim(), steps, at: Date.now() });
      for (const er of errors) add.push({ role: 'error', text: er, at: Date.now() });
      quiet({ ...p, agentMessages: history, chat: [...(p.chat || []), ...add] });
    } catch (e) {
      const p = editor.get().project;
      quiet({ ...p, chat: [...(p.chat || []), { role: 'error', text: String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), at: Date.now() }] });
    } finally {
      off();
      setLive(null);
      editor.set({ chatBusy: false });
    }
  }
  const clear = () => { if (confirm('Clear this conversation? The edits stay.')) quiet({ ...editor.get().project, chat: [], agentMessages: [] }); };

  return (
    <div className="chat">
      <div className="chat-head">
        <span>Assistant · <span className="dim">{settings?.modelLabel || ''}</span></span>
        <span className="grow" />
        {chat.length > 0 && <button className="tiny" onClick={clear} title="Clear conversation">Clear</button>}
      </div>
      <div className="chat-list" ref={list}>
        {!settings?.hasKey && (
          <div className="chat-empty">
            <p><b>Add your Anthropic API key</b> to edit by describing what you want.</p>
            <button className="primary" onClick={openSettings}>Open settings</button>
            <p className="dim small">The key is stored encrypted on this computer and is only sent to Anthropic.</p>
          </div>
        )}
        {settings?.hasKey && !chat.length && !live && (
          <div className="chat-empty">
            <p>Describe an edit. For example:</p>
            {SUGGEST.map((s) => <button key={s} className="suggest" onClick={() => send(s)}>{s}</button>)}
          </div>
        )}
        {chat.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            {m.steps?.length > 0 && <div className="steps">{m.steps.map((s, j) => <span key={j}>✓ {s}</span>)}</div>}
            {m.text && <div className="body">{m.text}</div>}
          </div>
        ))}
        {live && (
          <div className="msg assistant live">
            {live.steps.length > 0 && <div className="steps">{live.steps.map((s, j) => <span key={j}>✓ {s}</span>)}</div>}
            <div className="body">{live.reply || <span className="dots">Thinking</span>}</div>
            {live.errors?.map((er, j) => <div key={j} className="msg error">{er}</div>)}
          </div>
        )}
      </div>
      <div className="chat-input">
        <textarea rows={3} placeholder={settings?.hasKey ? 'Describe the edit… (Enter to send, Shift+Enter for a new line)' : 'Add an API key in Settings first'} disabled={!settings?.hasKey}
          value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
        {busy ? <button onClick={() => api.agent.stop()}>Stop</button> : <button className="primary" disabled={!text.trim() || !settings?.hasKey} onClick={() => send()}>Send</button>}
      </div>
    </div>
  );
}
