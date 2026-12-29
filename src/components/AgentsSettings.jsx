// Settings for letting an agent on this computer edit the open project.
import { useEffect, useState } from 'react';
import { toast } from '../store.js';
import { errText } from '../lib/format.js';

const api = window.cutline;
export default function AgentsSettings({ focus }) {
  const [s, setS] = useState(null), [tab, setTab] = useState('claude');
  useEffect(() => { api.agents.get().then(setS); }, []);
  const flip = async (on) => { try { setS(await api.agents.set(on)); } catch (e) { toast(errText(e), 'error'); } };
  const HOW = s?.on ? {
    claude: ['Claude Code', 'Run this once in a terminal, then start Claude Code and ask it to edit the video open in Cutline.', `claude mcp add --transport http cutline ${s.url} --header "Authorization: Bearer ${s.token}"`],
    codex: ['Codex', 'Add these lines to the file .codex/config.toml in your home folder, then start Codex.', `[mcp_servers.cutline]\nurl = "${s.url}"\nhttp_headers = { "Authorization" = "Bearer ${s.token}" }`],
    other: ['Another agent', 'Any agent that can use an MCP server over HTTP: give it this address and header.', `${s.url}\nAuthorization: Bearer ${s.token}`],
  } : null;
  const copy = () => navigator.clipboard.writeText(HOW[tab][2]).then(() => toast('Copied'), () => toast('Select the text and copy it.', 'error'));
  return (
    <div className={`agents-set${focus ? ' focus' : ''}`}>
      <h4>Other agents on this computer</h4>
      <label className="switch-row"><input type="checkbox" role="switch" checked={Boolean(s?.on)} disabled={!s} onChange={(e) => flip(e.target.checked)} /> <span>Let agents such as Claude Code and Codex edit the project that is open</span></label>
      {s?.error && <p className="error-text small">{s.error}</p>}
      {HOW && <>
        <div className="seg" role="tablist">{Object.entries(HOW).map(([k, h]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{h[0]}</button>)}</div>
        <p className="small dim">{HOW[tab][1]}</p>
        <pre className="cmd">{HOW[tab][2]}</pre>
        <div className="row-btns"><button onClick={copy}>Copy</button></div>
        <p className="small dim">Works on this computer only, while Cutline is open. The long code is a password: keep it to yourself. What an agent does shows in the assistant panel and can be undone.</p>
      </>}
    </div>
  );
}
