// Cutline Studio: the main process. Owns the window, files, ffmpeg, settings and the API key;
// the editor page asks for everything through the narrow API in preload.cjs.
const path = require('node:path');
const fs = require('node:fs');
const { app, BrowserWindow, ipcMain, dialog, protocol, shell, Menu } = require('electron');
const crypto = require('node:crypto');
const store = require('./store.cjs');
const { mediaEntry, ProxyQueue, ThumbQueue } = require('./media.cjs');
const { importReel, isReel } = require('./import-reel.cjs');
const { importPipeline } = require('./import-pipeline.cjs');
const capcut = require('./import-capcut.cjs');
const { probeAsync } = require('./tools.cjs');
const { exportProject } = require('./export.cjs');
const { Agent, MODELS, TOOLS, GUIDE, validate } = require('./agent.cjs');
const mcp = require('./mcp.cjs');
const versions = require('./versions.cjs');
const { renderMotion, fontCss } = require('./motion.cjs');
const { scan } = require('./scan.cjs');
const analyze = require('./analyze.cjs');
const hyper = require('./hyperframes.cjs');
const handoffMod = require('./handoff/index.cjs');
const stt = require('./transcribe.cjs');
const { spawn } = require('node:child_process');

const DEV_URL = process.env.CUTLINE_DEV_URL; // set by `npm run dev:app` to load Vite's dev server
// a separate settings folder (and so a separate running copy), for trying a build next to the installed app
if (process.env.CUTLINE_PROFILE) app.setPath('userData', process.env.CUTLINE_PROFILE);
let win = null;
const send = (ch, payload) => { if (win && !win.isDestroyed()) win.webContents.send(ch, payload); };
const proxies = new ProxyQueue(send);
const thumbs = new ThumbQueue(send);
let ids = 0;
const idGen = { next: (p) => `${p}_${Date.now().toString(36)}${(ids++).toString(36)}` };

// ── local media for the page: cutline-media://f/<encoded absolute path>, with byte ranges so video can seek ──
protocol.registerSchemesAsPrivileged([{ scheme: 'cutline-media', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, bypassCSP: true } }]);
const MIME = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.flac': 'audio/flac', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp' };
function serveMedia(request) {
  const u = new URL(request.url);
  const file = decodeURIComponent(u.pathname.replace(/^\//, ''));
  let st;
  try { st = fs.statSync(file); } catch { return new Response('not found', { status: 404 }); }
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-cache' };
  const range = /bytes=(\d*)-(\d*)/.exec(request.headers.get('range') || '');
  if (range) {
    const start = range[1] ? Number(range[1]) : 0;
    const end = range[2] ? Math.min(Number(range[2]), st.size - 1) : st.size - 1;
    if (start >= st.size) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${st.size}` } });
    const body = require('node:stream').Readable.toWeb(fs.createReadStream(file, { start, end }));
    return new Response(body, { status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': String(end - start + 1) } });
  }
  return new Response(require('node:stream').Readable.toWeb(fs.createReadStream(file)), { status: 200, headers: { ...headers, 'Content-Length': String(st.size) } });
}

// ── project files ──
const cacheDirFor = (projectPath) => path.join(path.dirname(projectPath), path.basename(projectPath, '.cutline') + '.cutline-cache');
// the file's modification time when this window last read or wrote it: a newer one on disk means
// something else changed the project (another window, a script), and saving over it would lose that
const known = new Map();
const stamp = (p) => { try { known.set(p, fs.statSync(p).mtimeMs); } catch { /* not there */ } };
function readProject(p, { peek } = {}) {
  const project = JSON.parse(fs.readFileSync(p, 'utf8'));
  if (!peek) stamp(p);
  // media that moved or vanished is reported, not dropped. A file that is gone from its saved absolute
  // path but sits at the same place relative to the project (the folder was copied to another drive or
  // machine) is picked up from there.
  for (const m of project.media || []) {
    if (!fs.existsSync(m.path) && m.relPath) {
      const rel = path.resolve(path.dirname(p), m.relPath);
      if (fs.existsSync(rel)) { m.path = rel; delete m.proxy; }
    }
    m.missing = !fs.existsSync(m.path);
  }
  return project;
}
// media that came in from another editor's project file is looked at here, the first time it is needed
async function probeNew(project, quietly) {
  const todo = project.media.filter((m) => m.unprobed && !m.missing);
  if (!todo.length) return;
  if (!quietly) send('busy', { text: `Reading ${todo.length} media file${todo.length > 1 ? 's' : ''}…` });
  const next = async () => {
    for (let m; (m = todo.shift());) {
      try {
        const f = await probeAsync(m.path);
        delete m.unprobed;
        Object.assign(m, m.kind === 'audio' ? { duration: f.duration || m.duration, codec: f.codec, hasAudio: f.hasAudio } : { ...f, kind: m.kind });
      } catch { /* unreadable: it keeps what the other editor wrote */ }
    }
  };
  try { await Promise.all([next(), next(), next(), next()]); } finally { if (!quietly) send('busy', null); }
}
function writeProject(p, project) {
  // media paths are also stored relative to the project file (format 2), so the folder can move
  const dir = path.dirname(p);
  const out = { ...project, media: (project.media || []).map((m) => {
    const { missing, ...rest } = m;
    const rel = path.relative(dir, m.path);
    return path.isAbsolute(rel) ? rest : { ...rest, relPath: rel.split(path.sep).join('/') };
  }) };
  const tmp = p + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(out));
  fs.renameSync(tmp, p);
  stamp(p);
}

function createWindow() {
  const s = store.read();
  const b = s.bounds || { width: 1500, height: 900 };
  win = new BrowserWindow({
    ...b, minWidth: 1100, minHeight: 680, backgroundColor: '#141414', title: 'Cutline Studio', show: false,
    // the page draws the title bar; the system still draws the window's own buttons in it
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden', ...(process.platform === 'darwin' ? {} : { titleBarOverlay: { color: '#202020', symbolColor: '#f0f0f0', height: 35 } }),
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  if (s.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  const saveBounds = () => { if (!win.isDestroyed()) store.write({ bounds: win.isMaximized() ? s.bounds : win.getBounds(), maximized: win.isMaximized() }); };
  win.on('resize', saveBounds); win.on('move', saveBounds);
  win.on('close', (e) => {
    if (win.__closingOk) return;
    e.preventDefault();
    send('app:before-close'); // the page saves, then calls app:close-ok
    setTimeout(() => { if (!win.isDestroyed()) { win.__closingOk = true; win.close(); } }, 3000);
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  if (DEV_URL) win.loadURL(DEV_URL); else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'File', submenu: [
      { label: 'Home', accelerator: 'CmdOrCtrl+H', click: () => send('menu', 'home') },
      { label: 'New project…', accelerator: 'CmdOrCtrl+N', click: () => send('menu', 'new') },
      { label: 'Open project…', accelerator: 'CmdOrCtrl+O', click: () => send('menu', 'open') },
      { label: 'Import CapCut projects…', click: () => send('menu', 'import-capcut') },
      { label: 'Import talking-head project…', click: () => send('menu', 'import-pipeline') },
      { label: 'Open Hyperframes project…', click: () => send('menu', 'open-hyperframes') },
      { label: 'Import media…', accelerator: 'CmdOrCtrl+I', click: () => send('menu', 'import-media') },
      { type: 'separator' },
      { label: 'Save', accelerator: 'CmdOrCtrl+S', click: () => send('menu', 'save') },
      { label: 'Export video…', accelerator: 'CmdOrCtrl+E', click: () => send('menu', 'export') },
      { label: 'Send to CapCut…', click: () => send('menu', 'send-capcut') },
      { label: 'Send to DaVinci Resolve…', click: () => send('menu', 'send-resolve') },
      { type: 'separator' }, { role: 'quit' },
    ] },
    { label: 'Edit', submenu: [
      { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: () => send('menu', 'undo') },
      { label: 'Redo', accelerator: 'CmdOrCtrl+Shift+Z', click: () => send('menu', 'redo') },
      { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
    ] },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }] },
    { label: 'Help', submenu: [
      { label: 'Settings and Anthropic API key…', click: () => send('menu', 'settings') },
      { label: 'Keyboard shortcuts', click: () => send('menu', 'shortcuts') },
      { label: 'Project page', click: () => shell.openExternal('https://github.com/vaibhavhariramani/cutline-studio') },
    ] },
  ]));
}

// ── the assistant: tool calls are carried out by the page ──
const agent = new Agent({ getKey: store.getApiKey, getSettings: () => ({ model: store.read().model, effort: store.read().effort }) });
const pendingTools = new Map();
let toolSeq = 0;
const SLOW = new Set(['add_captions', 'make_motion', 'edit_motion']); // they listen to or draw whole clips
function callTool(name, input, client) {
  return new Promise((resolve, reject) => {
    const id = ++toolSeq;
    pendingTools.set(id, { resolve, reject });
    send('agent:tool-call', { id, name, input, client });
    setTimeout(() => { if (pendingTools.has(id)) { pendingTools.delete(id); reject(new Error('the editor did not answer in time')); } }, SLOW.has(name) ? 1800000 : 180000);
  });
}

// ── other agents on this computer (mcp.cjs): on only while the person has it switched on ──
let agents = null, agentsError = null;
async function setAgents(on) {
  if (agents) { await agents.close(); agents = null; }
  agentsError = null;
  if (on) {
    try {
      agents = await mcp.startMcp({ token: store.agentToken(mcp.newToken), port: Number(process.env.CUTLINE_MCP_PORT) || mcp.PORT, tools: TOOLS, guide: GUIDE, validate, version: app.getVersion(),
        callTool });
    } catch (e) { agentsError = String(e.message || e); }
  }
  return agentsInfo();
}
const agentsInfo = () => ({ on: Boolean(agents), url: agents?.url, token: agents ? store.agentToken() : undefined, error: agentsError });

function registerIpc() {
  ipcMain.handle('agents:get', agentsInfo);
  ipcMain.handle('agents:set', async (_, on) => { const r = await setAgents(Boolean(on)); store.write({ agents: r.on }); return r; });
  ipcMain.handle('versions:list', (_, p) => versions.list(p));
  ipcMain.handle('versions:save', (_, p, project, info) => versions.save(p, project, info));
  ipcMain.handle('versions:read', (_, p, id) => versions.read(p, id));
  ipcMain.handle('versions:remove', (_, p, id) => versions.remove(p, id));
  // a motion graphic is drawn next to the project: the project depends on it, so it is not in the cache folder
  ipcMain.handle('motion:render', async (_, projectPath, { html, name, width, height, fps, duration }) => {
    const dir = path.join(path.dirname(projectPath), `${path.basename(projectPath, '.cutline')} - motion`);
    fs.mkdirSync(dir, { recursive: true });
    const base = String(name || 'motion').replace(/[^\w .()-]+/g, '').trim().slice(0, 50) || 'motion';
    let out = path.join(dir, `${base}.mov`);
    for (let i = 2; fs.existsSync(out); i++) out = path.join(dir, `${base} (${i}).mov`);
    const r = await renderMotion({ html, width, height, fps, duration, out, fontsDir: path.join(__dirname, '..', 'dist', 'assets'), tempDir: path.join(app.getPath('temp'), 'cutline-motion'), onProgress: (f) => send('motion:progress', { name, fraction: f }) });
    return { media: mediaEntry(out, idGen.next('m')), problems: r.problems };
  });
  ipcMain.handle('motion:fonts', (_, html) => fontCss(String(html), path.join(__dirname, '..', 'dist', 'assets')));
  ipcMain.on('app:menu', (_, x, y) => Menu.getApplicationMenu()?.popup({ window: win, x: Math.round(x), y: Math.round(y) }));
  ipcMain.on('app:titlebar', (_, { color, symbolColor }) => { if (process.platform !== 'darwin' && /^#[0-9a-f]{6}$/i.test(color) && /^#[0-9a-f]{6}$/i.test(symbolColor)) try { win.setTitleBarOverlay({ color, symbolColor, height: 35 }); } catch { /* this window has the system's own title bar */ } });
  ipcMain.handle('app:info', () => ({ version: app.getVersion(), models: MODELS, platform: process.platform }));
  ipcMain.on('app:close-ok', () => { if (win) { win.__closingOk = true; win.close(); } });
  ipcMain.handle('settings:get', () => store.publicSettings());
  ipcMain.handle('settings:set', (_, patch) => { const allowed = {}; if (MODELS[patch.model]) allowed.model = patch.model; if (['low', 'medium', 'high', 'xhigh', 'max'].includes(patch.effort)) allowed.effort = patch.effort; store.write(allowed); return store.publicSettings(); });
  ipcMain.handle('apikey:set', (_, key) => { const k = String(key || '').trim(); if (k && !/^sk-ant-/.test(k)) throw new Error('That does not look like an Anthropic API key (they start with sk-ant-).'); store.setApiKey(k || null); return store.publicSettings(); });

  ipcMain.handle('project:last', async () => {
    const p = store.read().lastProject;
    if (!p || !fs.existsSync(p)) return null;
    try { const project = readProject(p); await probeNew(project); return { path: p, project }; } catch { return null; }
  });
  ipcMain.handle('project:open', async (_, p) => {
    if (!p) {
      const r = await dialog.showOpenDialog(win, { title: 'Open project', filters: [{ name: 'Cutline project', extensions: ['cutline'] }], properties: ['openFile'] });
      if (r.canceled) return null;
      p = r.filePaths[0];
    }
    const project = readProject(p);
    await probeNew(project);
    store.addRecent(p);
    proxies.add(project.media.filter((m) => !m.missing && !(m.proxy && fs.existsSync(m.proxy))), cacheDirFor(p));
    return { path: p, project };
  });
  ipcMain.handle('project:choose-path', async (_, name) => {
    const r = await dialog.showSaveDialog(win, { title: 'Save project as', defaultPath: `${name || 'Untitled'}.cutline`, filters: [{ name: 'Cutline project', extensions: ['cutline'] }] });
    return r.canceled ? null : r.filePath;
  });
  let asking = null;
  ipcMain.handle('project:save', async (_, p, project) => {
    let disk = 0;
    try { disk = fs.statSync(p).mtimeMs; } catch { /* new file */ }
    const k = known.get(p);
    if (k && disk > k + 1) {
      if (asking) return { busy: true };
      try {
        asking = dialog.showMessageBox(win, {
          type: 'warning', title: 'Project changed on disk', buttons: ['Keep both', 'Overwrite it', 'Open the changed file'], defaultId: 0, cancelId: 0, noLink: true,
          message: `"${path.basename(p)}" was changed by another program since you opened it.`,
          detail: 'Keep both: your version is saved as a copy next to it, and you carry on in the copy.\nOverwrite it: your version replaces the file on disk.\nOpen the changed file: your changes since the last save are dropped.',
        });
        const r = await asking;
        if (r.response === 1) { writeProject(p, project); return { ok: true }; }
        if (r.response === 2) return { reload: { path: p, project: readProject(p) } };
        let q = p.replace(/\.cutline$/i, ' (my copy).cutline');
        for (let i = 2; fs.existsSync(q); i++) q = p.replace(/\.cutline$/i, ` (my copy ${i}).cutline`);
        writeProject(q, project);
        store.addRecent(q);
        store.write({ lastProject: q });
        return { movedTo: q };
      } finally { asking = null; }
    }
    writeProject(p, project);
    store.addRecent(p);
    return { ok: true };
  });
  ipcMain.handle('recent:list', () => store.read().recent.filter((p) => fs.existsSync(p)));
  // a picture for the home page: the editor saves the composed frame; failing that, a frame of the main video
  ipcMain.handle('project:thumb', (_, p, b64) => { const d = cacheDirFor(p); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'thumb.jpg'), Buffer.from(b64, 'base64')); return true; });
  async function thumbFor(p, j) {
    const f = path.join(cacheDirFor(p), 'thumb.jpg');
    if (fs.existsSync(f)) return f;
    const vt = new Set((j.tracks || []).filter((t) => t.kind === 'video').map((t) => t.id));
    const c = (j.clips || []).filter((x) => vt.has(x.trackId) && x.mediaId).sort((a, b) => a.start - b.start)[0];
    const m2 = c && j.media.find((x) => x.id === c.mediaId);
    const src = m2 && [m2.proxy, m2.path].find((x) => x && fs.existsSync(x));
    if (!src) return null;
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const t = c.in + Math.min(3, Math.max(0, (c.out - c.in) / 4));
    const r = require('node:child_process').spawnSync(require('./tools.cjs').ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(t), '-i', src, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', f], { windowsHide: true });
    return r.status === 0 && fs.existsSync(f) ? f : null;
  }
  ipcMain.handle('recent:info', async () => Promise.all(store.read().recent.map(async (p) => {
    try {
      const st = fs.statSync(p), j = JSON.parse(fs.readFileSync(p, 'utf8'));
      const thumb = await thumbFor(p, j);
      return { path: p, name: j.name || path.basename(p, '.cutline'), modified: st.mtimeMs, clips: j.clips?.length || 0, duration: (j.clips || []).reduce((d, c) => Math.max(d, c.start + (c.out - c.in) / (c.speed || 1)), 0), size: j.settings ? `${j.settings.width}×${j.settings.height}` : '', thumb, thumbAt: thumb ? fs.statSync(thumb).mtimeMs : 0 };
    } catch { return { path: p, name: path.basename(p, '.cutline'), missing: true }; }
  })));
  ipcMain.handle('recent:forget', (_, p) => { store.write({ recent: store.read().recent.filter((x) => x !== p) }); return true; });
  // a Hyperframes project opens as its rendered video (see hyperframes.cjs)
  ipcMain.handle('hyperframes:open', async (_, given, chosen) => {
    let dir = given;
    if (!dir) {
      const r = await dialog.showOpenDialog(win, { title: 'Choose a Hyperframes project folder', properties: ['openDirectory'] });
      if (r.canceled) return null;
      dir = r.filePaths[0];
    }
    if (!chosen) { // opened before: reuse that project
      const existing = fs.readdirSync(dir).find((f) => f.toLowerCase().endsWith('.cutline'));
      if (existing) { const p = path.join(dir, existing); const project = readProject(p); store.addRecent(p); proxies.add(project.media.filter((x) => !x.missing && !x.proxy), cacheDirFor(p)); return { path: p, project }; }
    }
    const renders = hyper.findRenders(dir);
    const file = chosen || renders[0]?.path;
    if (!file) return { needRender: true, dir, hasIndex: fs.existsSync(path.join(dir, 'index.html')) };
    const project = hyper.buildProject(dir, file, idGen);
    const safe = path.basename(dir).replace(/[^\w .()-]+/g, '').trim() || 'project';
    let p = path.join(dir, `${safe}.cutline`);
    for (let i = 2; fs.existsSync(p); i++) p = path.join(dir, `${safe} ${i}.cutline`);
    writeProject(p, project);
    store.addRecent(p);
    proxies.add(project.media, cacheDirFor(p));
    return { path: p, project, render: file, others: renders.slice(1).map((r) => r.path) };
  });
  ipcMain.handle('dialog:video', async (_, dir) => {
    const r = await dialog.showOpenDialog(win, { title: 'Choose the rendered video', defaultPath: dir, properties: ['openFile'], filters: [{ name: 'Video', extensions: ['mp4', 'mov', 'webm', 'm4v', 'mkv'] }] });
    return r.canceled ? null : r.filePaths[0];
  });
  // CapCut drafts, imported next to each other in Documents
  const capcutOut = () => store.read().capcutOut || path.join(app.getPath('documents'), 'Cutline', 'CapCut');
  let capcutAbort = null;
  const capcutList = () => ({ out: capcutOut(), found: fs.existsSync(capcut.defaultRoot()), drafts: capcut.listDrafts({ out: capcutOut() }) });
  ipcMain.handle('capcut:list', capcutList);
  ipcMain.handle('capcut:import', async (_, names) => {
    if (capcutAbort) return null;
    capcutAbort = new AbortController();
    try { const r = await capcut.importDrafts({ out: capcutOut(), names, signal: capcutAbort.signal, onProgress: (p) => send('capcut:progress', p) }); return { ...r, list: capcutList() }; } finally { capcutAbort = null; }
  });
  ipcMain.handle('capcut:cancel', () => capcutAbort?.abort());
  let scanAbort = null;
  ipcMain.handle('scan:last', () => store.read().scan || null);
  ipcMain.handle('scan:start', async () => {
    if (scanAbort) return null;
    scanAbort = new AbortController();
    try {
      const r = await scan({ signal: scanAbort.signal, onProgress: (p) => send('scan:progress', p) });
      if (!r.cancelled) store.write({ scan: r });
      return r;
    } finally { scanAbort = null; }
  });
  ipcMain.handle('scan:cancel', () => scanAbort?.abort());

  ipcMain.handle('media:import', async (_, projectPath, paths) => {
    if (!paths) {
      const r = await dialog.showOpenDialog(win, { title: 'Import media', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Media', extensions: ['mp4', 'mov', 'mkv', 'm4v', 'webm', 'wav', 'mp3', 'm4a', 'aac', 'ogg', 'flac', 'png', 'jpg', 'jpeg', 'webp', 'gif'] }] });
      if (r.canceled) return [];
      paths = r.filePaths;
    }
    const out = [], errors = [];
    for (const f of paths) { try { out.push(mediaEntry(f, idGen.next('m'))); } catch (e) { errors.push(e.message); } }
    if (projectPath) proxies.add(out, cacheDirFor(projectPath));
    return { media: out, errors };
  });
  ipcMain.handle('media:proxies', (_, projectPath, media) => { proxies.add(media.filter((m) => fs.existsSync(m.path)), cacheDirFor(projectPath)); return true; });
  ipcMain.handle('media:thumbs', (_, projectPath, media) => { thumbs.add(media, cacheDirFor(projectPath)); return true; });

  ipcMain.handle('media:silences', (_, file, { from, to, threshold, min } = {}) => analyze.silences(file, { from, to, threshold, min }));
  ipcMain.handle('media:beats', (_, file) => analyze.beats(file));
  // a frame held on the timeline is a picture the project depends on, so it is kept next to the project
  // and not in the cache folder, which can be deleted
  ipcMain.handle('media:still', async (_, projectPath, file, t, name) => {
    const dir = path.join(path.dirname(projectPath), `${path.basename(projectPath, '.cutline')} - freeze frames`);
    fs.mkdirSync(dir, { recursive: true });
    const base = `${String(name || 'frame').replace(/\.[^.]+$/, '').replace(/[^\w .()-]+/g, '').trim().slice(0, 60) || 'frame'} ${Number(t).toFixed(2)}s`;
    let out = path.join(dir, `${base}.png`);
    for (let i = 2; fs.existsSync(out); i++) out = path.join(dir, `${base} (${i}).png`);
    return mediaEntry(await analyze.still(file, Number(t), out), idGen.next('m'));
  });

  // LUT files (.cube) stay where they are; the project keeps their paths
  ipcMain.handle('luts:import', async (_, paths) => {
    if (!paths) {
      const r = await dialog.showOpenDialog(win, { title: 'Import LUTs', properties: ['openFile', 'multiSelections'], filters: [{ name: '3D LUT', extensions: ['cube'] }] });
      if (r.canceled) return [];
      paths = r.filePaths;
    }
    return paths.map((f) => ({ path: f, name: path.basename(f).replace(/\.cube$/i, '') }));
  });
  ipcMain.handle('luts:read', (_, f) => {
    if (!/\.cube$/i.test(f)) throw new Error('Only .cube LUT files can be read.');
    if (fs.statSync(f).size > 40 * 1024 * 1024) throw new Error('That LUT file is too large.');
    return fs.readFileSync(f, 'utf8');
  });

  ipcMain.handle('pipeline:import', async (_, given) => {
    let dir = given;
    if (!dir) {
      const r = await dialog.showOpenDialog(win, { title: 'Choose the folder of a talking-head-editor project', properties: ['openDirectory'] });
      if (r.canceled) return null;
      dir = r.filePaths[0];
    }
    send('busy', { text: 'Reading the project…' });
    try {
      // an Instagram reel from the older HTML reel editor (editor/project.json), or a talking-head-editor project
      const { project, report } = isReel(dir) ? importReel(dir, { ids: idGen }) : await importPipeline(dir, { ids: idGen });
      let p = path.join(dir, `${path.basename(dir).replace(/[^\w .()-]+/g, '').trim() || 'project'}.cutline`);
      for (let i = 2; fs.existsSync(p); i++) p = path.join(dir, `${path.basename(dir).replace(/[^\w .()-]+/g, '').trim() || 'project'} ${i}.cutline`);
      writeProject(p, project);
      store.addRecent(p);
      proxies.add(project.media, cacheDirFor(p));
      return { path: p, project, report };
    } finally { send('busy', null); }
  });

  // ── captions: speech to text on this computer, subtitle files ──
  let sttAbort = null;
  ipcMain.handle('captions:engines', () => stt.engines());
  ipcMain.handle('captions:transcribe', async (_, { file, opts }) => {
    sttAbort = new AbortController();
    try { return await stt.transcribe(file, opts, { signal: sttAbort.signal, onProgress: (p) => send('captions:progress', p) }); } finally { sttAbort = null; }
  });
  ipcMain.handle('captions:install', async (_, opts) => {
    sttAbort = new AbortController();
    try { return await stt.installWhisperCpp(opts, { signal: sttAbort.signal, onProgress: (p) => send('captions:progress', p) }); } finally { sttAbort = null; }
  });
  ipcMain.handle('captions:cancel', () => sttAbort?.abort());
  ipcMain.handle('captions:save-subtitles', async (_, { name, ext, text }) => {
    const r = await dialog.showSaveDialog(win, { title: 'Save subtitles', defaultPath: `${name || 'captions'}.${ext}`, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (r.canceled) return null;
    fs.writeFileSync(r.filePath, text, 'utf8');
    return r.filePath;
  });

  let exportAbort = null;
  // ── send to CapCut / DaVinci Resolve ──
  let handoffAbort = null;
  ipcMain.handle('handoff:available', () => handoffMod.available());
  ipcMain.handle('handoff:start', async (_, job) => {
    handoffAbort = new AbortController();
    try { return await handoffMod.handoff({ ...job, signal: handoffAbort.signal, onProgress: (p) => send('handoff:progress', p) }); } finally { handoffAbort = null; }
  });
  ipcMain.handle('handoff:cancel', () => handoffAbort?.abort());
  ipcMain.handle('handoff:launch', (_, target) => {
    const exe = target === 'capcut' ? path.join(process.env.LOCALAPPDATA || '', 'CapCut', 'Apps', 'CapCut.exe') : path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Blackmagic Design', 'DaVinci Resolve', 'Resolve.exe');
    if (!fs.existsSync(exe)) throw new Error(`${target === 'capcut' ? 'CapCut' : 'DaVinci Resolve'} was not found at ${exe}`);
    if (handoffMod.isRunning(path.basename(exe))) return { running: true };
    spawn(exe, [], { detached: true, stdio: 'ignore', cwd: path.dirname(exe) }).unref();
    return { started: true };
  });
  ipcMain.handle('handoff:install-resolve-script', (_, script) => handoffMod.installResolveScript(script));

  ipcMain.handle('export:choose', async (_, name) => {
    // automated tests export without a dialog into this folder
    if (process.env.CUTLINE_TEST_EXPORT_DIR) return path.join(process.env.CUTLINE_TEST_EXPORT_DIR, `${name || 'video'}.mp4`);
    const r = await dialog.showSaveDialog(win, { title: 'Export video', defaultPath: `${name || 'video'}.mp4`, filters: [{ name: 'MP4 video', extensions: ['mp4'] }] });
    return r.canceled ? null : r.filePath;
  });
  // what the editor drew for an export (texts, colour tables), as files for ffmpeg
  function exportFiles(projectPath, { texts, luts }, sub = '') {
    const dir = path.join(cacheDirFor(projectPath), `text${sub}`);
    fs.mkdirSync(dir, { recursive: true });
    const textImages = {};
    for (const [id, t] of Object.entries(texts || {})) {
      const f = path.join(dir, `${id}.png`);
      fs.writeFileSync(f, Buffer.from(t.data.replace(/^data:image\/png;base64,/, ''), 'base64'));
      textImages[id] = { path: f, width: t.width, height: t.height };
    }
    // each clip's colour effects, as one LUT the renderer built
    const lutDir = path.join(cacheDirFor(projectPath), `luts${sub}`);
    fs.mkdirSync(lutDir, { recursive: true });
    const lutFiles = {}, tableFile = {};
    for (const [k, text] of Object.entries(luts?.tables || {})) {
      const f = path.join(lutDir, `${String(k).replace(/[^\w-]/g, '_')}.cube`);
      fs.writeFileSync(f, text);
      tableFile[k] = f;
    }
    for (const [id, k] of Object.entries(luts?.of || {})) if (tableFile[k]) lutFiles[id] = tableFile[k];
    return { textImages, lutFiles };
  }
  ipcMain.handle('export:start', async (_, { project, projectPath, texts, luts, plan, captions, out, opts }) => {
    exportAbort = new AbortController();
    try {
      const r = await exportProject({ project, ...exportFiles(projectPath, { texts, luts }), plan, captions, out, opts: { ...opts, tempDir: cacheDirFor(projectPath) }, signal: exportAbort.signal, onProgress: (p) => send('export:progress', p) });
      return r;
    } finally { exportAbort = null; }
  });
  ipcMain.handle('export:cancel', () => exportAbort?.abort());

  // ── playing a project from the home page: a small video of it, made once and kept until its timeline changes.
  // The project file itself is only read, so this never counts as opening or editing it. ──
  let watchAbort = null;
  const watchFile = (p, project) => {
    const files = project.media.map((m) => { try { const s = fs.statSync(m.path); return [m.path, s.size, s.mtimeMs]; } catch { return [m.path]; } });
    const key = crypto.createHash('sha1').update(JSON.stringify([1, app.getVersion(), project.settings, project.tracks, project.clips, project.luts, files])).digest('hex').slice(0, 16);
    return path.join(cacheDirFor(p), `watch-${key}.mp4`);
  };
  ipcMain.handle('watch:open', async (_, p) => {
    const project = readProject(p, { peek: true }), file = watchFile(p, project), missing = project.media.filter((m) => m.missing).length;
    if (fs.existsSync(file)) return { file, missing };
    await probeNew(project, true);
    return { project, missing };
  });
  ipcMain.handle('watch:make', async (_, { projectPath, project, texts, luts, plan, captions, opts }) => {
    watchAbort?.abort();
    const mine = watchAbort = new AbortController(), dir = cacheDirFor(projectPath);
    // named after the file as it is on disk, which is what the next click looks at
    const file = watchFile(projectPath, readProject(projectPath, { peek: true })), tmp = `${file}.part.mp4`;
    fs.mkdirSync(dir, { recursive: true });
    const gone = new Set(project.media.filter((m) => !fs.existsSync(m.path)).map((m) => m.id));
    const job = { project: { ...project, clips: project.clips.filter((c) => !gone.has(c.mediaId)) }, ...exportFiles(projectPath, { texts, luts }, '-watch'), plan: { ...plan, windows: plan.windows.map((w) => { const lost = (id) => gone.has(project.clips.find((c) => c.id === id)?.mediaId); return { ...w, aId: w.aId && lost(w.aId) ? null : w.aId, lost: lost(w.bId) }; }).filter((w) => !w.lost) }, captions, out: tmp, signal: mine.signal, onProgress: (x) => { if (!mine.signal.aborted) send('watch:progress', { path: projectPath, ...x }); } };
    // the preview copies are quicker to read than the originals, where they exist (see-through ones need the original)
    const source = (m) => (m.kind === 'video' && !m.alpha && m.proxy && fs.existsSync(m.proxy) ? m.proxy : null);
    try {
      // left behind when the app was closed halfway
      for (const f of fs.readdirSync(dir)) if (f.startsWith('.cutline-export-') && Date.now() - fs.statSync(path.join(dir, f)).mtimeMs > 6 * 3600e3) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
      const r = await exportProject({ ...job, opts: { ...opts, quality: 'small', tempDir: dir, source, draft: true } });
      for (const w of r.warnings) console.warn(w);
      for (const f of fs.readdirSync(dir)) if (/^watch-[0-9a-f]{16}\.mp4$/.test(f)) { try { fs.rmSync(path.join(dir, f)); } catch { /* still playing somewhere */ } }
      fs.renameSync(tmp, file);
      return { file, missing: gone.size };
    } catch (e) { if (mine.signal.aborted) return { cancelled: true }; throw e; } finally { fs.rmSync(tmp, { force: true }); if (watchAbort === mine) watchAbort = null; }
  });
  ipcMain.handle('watch:cancel', () => watchAbort?.abort());
  ipcMain.handle('shell:reveal', (_, f) => shell.showItemInFolder(f));
  ipcMain.handle('shell:open', (_, f) => shell.openPath(f));

  ipcMain.handle('agent:send', async (_, { history, text }) => agent.send({ history, text, emit: (e) => send('agent:event', e), callTool }));
  ipcMain.handle('agent:stop', () => agent.stop());
  ipcMain.on('agent:tool-result', (_, { id, result, error }) => {
    const p = pendingTools.get(id);
    if (!p) return;
    pendingTools.delete(id);
    if (error) p.reject(new Error(error)); else p.resolve(result);
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    protocol.handle('cutline-media', serveMedia);
    registerIpc();
    createWindow();
    if (store.read().agents) setAgents(true);
  });
  app.on('window-all-closed', () => app.quit());
}
