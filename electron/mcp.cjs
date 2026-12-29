// Lets other agents on this computer (Claude Code, Codex and others) edit the project that is open, with the same
// tools as the built-in assistant, over the Model Context Protocol. Off until the person turns it on. It listens on
// this computer only, and every request needs the secret from Settings.
const http = require('node:http');
const crypto = require('node:crypto');

const PORT = 47821;
const INSTRUCTIONS = 'Cutline Studio is a video editor that is open on this computer. These tools read and change the project the person has open, and they watch each change as it lands. Start with get_project.';

const equal = (a, b) => { const x = crypto.createHash('sha256').update(String(a)).digest(), y = crypto.createHash('sha256').update(String(b)).digest(); return crypto.timingSafeEqual(x, y); };

function toContent(r) {
  if (r && r.image) return [{ type: 'image', data: r.image, mimeType: 'image/jpeg' }, { type: 'text', text: r.note || 'Frame at the requested time.' }];
  let s = typeof r === 'string' ? r : JSON.stringify(r ?? null);
  if (s.length > 60000) s = `${s.slice(0, 60000)} …(cut: ask for a narrower range)`;
  return [{ type: 'text', text: s }];
}

/** `tools`, `guide` and `validate` come from agent.cjs. callTool(name, input, client) runs one in the editor. */
async function startMcp({ token, port = PORT, tools, guide, validate, version, callTool }) {
  if (!token) throw new Error('The connection needs a secret.');
  const { createMcpHandler, Server } = require('@modelcontextprotocol/server');
  let client = 'Another agent';
  const handler = createMcpHandler(() => {
    const server = new Server({ name: 'cutline-studio', version }, { capabilities: { tools: {} }, instructions: `${INSTRUCTIONS}\n\n${guide}` });
    server.setRequestHandler('tools/list', async () => ({ tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.input_schema })) }));
    server.setRequestHandler('tools/call', async (req) => {
      const { name, arguments: input = {} } = req.params, tool = tools.find((t) => t.name === name);
      const bad = tool ? validate(tool, input) : `unknown tool ${name}`;
      if (bad) return { isError: true, content: [{ type: 'text', text: `Invalid input: ${bad}` }] };
      const info = server.getClientVersion?.();
      try { return { content: toContent(await callTool(name, input, info?.title || info?.name || client)) }; } catch (e) { return { isError: true, content: [{ type: 'text', text: String(e.message || e) }] }; }
    });
    return server;
  });
  const srv = http.createServer(async (req, res) => {
    const end = (code, text) => { res.writeHead(code, { 'content-type': 'application/json', ...(code === 401 ? { 'www-authenticate': 'Bearer' } : {}) }); res.end(JSON.stringify({ error: text })); };
    try {
      // a web page cannot reach it: browsers send an Origin, and a renamed host shows in Host
      if (req.headers.origin || !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || '')) return end(403, 'not allowed');
      if (!equal(req.headers.authorization || '', `Bearer ${token}`)) return end(401, 'wrong or missing secret: copy the command from Settings again');
      if (new URL(req.url, 'http://x').pathname !== '/mcp') return end(404, 'not found');
      const chunks = [];
      let size = 0;
      for await (const c of req) { size += c.length; if (size > 4e6) return end(413, 'too large'); chunks.push(c); }
      const body = Buffer.concat(chunks);
      try { // agents that open with a greeting say their name once; later requests come without it
        const m = JSON.parse(body), i = m?.params?.clientInfo || m?.params?._meta?.['io.modelcontextprotocol/clientInfo'];
        if (i?.name) client = String(i.title || i.name).slice(0, 40);
      } catch { /* not a message with a name in it */ }
      const gone = new AbortController();
      res.on('close', () => gone.abort());
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      const r = await handler.fetch(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, signal: gone.signal, ...(body.length ? { body } : {}) }));
      res.writeHead(r.status, Object.fromEntries(r.headers));
      if (r.body) for await (const part of r.body) res.write(part);
      res.end();
    } catch (e) { if (!res.headersSent) end(500, String(e.message || e)); else res.end(); }
  });
  await new Promise((ok, no) => { srv.once('error', (e) => no(e.code === 'EADDRINUSE' ? new Error(`Port ${port} is in use by another program.`) : e)); srv.listen(port, '127.0.0.1', ok); });
  const url = `http://127.0.0.1:${srv.address().port}/mcp`;
  return { url, close: () => new Promise((r) => { srv.closeAllConnections?.(); srv.close(r); }) };
}

module.exports = { startMcp, PORT, newToken: () => crypto.randomBytes(24).toString('base64url') };
