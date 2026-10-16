// Finds AI-assisted projects on this computer, read-only:
//   cutline      *.cutline project files
//   pipeline     talking-head-editor projects (edit.config.json, or cues.resolved.json from the older scripts)
//   hyperframes  Hyperframes motion-graphics projects (hyperframes.json)
//   claude       folders worked on with Claude Code (from ~/.claude/projects, which records each one)
// System folders, caches and dependency folders are skipped. Nothing is changed or uploaded.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SKIP = new Set(['windows', 'program files', 'program files (x86)', 'programdata', '$recycle.bin', 'system volume information', 'recovery', 'perflogs', 'msocache', '$windows.~bt', '$windows.~ws', 'appdata',
  'node_modules', '.git', '.svn', '.hg', '.cache', '__pycache__', 'site-packages', '.venv', 'venv', 'pyenv', 'env', '.npm', '.npm-cache', '.pip-cache', '.hf-cache', '.hf-cache-py', 'hf-cache', '.gradle', '.m2', '.nuget', '.cargo', '.rustup', 'go', '.vscode', '.idea', 'dist', 'build', 'release', 'win-unpacked', 'renders', 'segments', 'tmp', 'temp', '.next', '.nuxt', 'bower_components', 'vendor', 'library', 'steamapps', 'onedrivetemp']);

function drives() {
  if (process.platform !== 'win32') return [os.homedir()];
  const out = [];
  for (let c = 66; c <= 90; c++) { const d = `${String.fromCharCode(c)}:\\`; try { fs.accessSync(d); out.push(d); } catch { /* no drive */ } }
  return out;
}

function claudeProjects() {
  const dir = path.join(os.homedir(), '.claude', 'projects');
  const out = [];
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const pdir = path.join(dir, e.name);
    let logs = [];
    try { logs = fs.readdirSync(pdir).filter((f) => f.endsWith('.jsonl')).map((f) => ({ f, t: fs.statSync(path.join(pdir, f)).mtimeMs })).sort((a, b) => b.t - a.t); } catch { continue; }
    if (!logs.length) continue;
    // the folder name is the working folder with every other character turned into "-"; the logs
    // record the real path as "cwd" (a session can start somewhere else, so match against the name)
    const enc = (p) => p.replace(/[^A-Za-z0-9]/g, '-').toLowerCase();
    const seen = [];
    for (const { f } of logs.slice(0, 4)) {
      try {
        const file = path.join(pdir, f), size = fs.statSync(file).size, fd = fs.openSync(file, 'r');
        for (const pos of [0, Math.max(0, size - 512 * 1024)]) {
          const buf = Buffer.alloc(Math.min(512 * 1024, size));
          const n = fs.readSync(fd, buf, 0, buf.length, pos);
          for (const m of buf.toString('utf8', 0, n).matchAll(/"cwd":"((?:[^"\\]|\\.)*)"/g)) { try { seen.push(JSON.parse(`"${m[1]}"`)); } catch { /* cut off */ } }
        }
        fs.closeSync(fd);
      } catch { /* unreadable log */ }
      if (seen.some((c) => enc(c) === e.name.toLowerCase())) break;
    }
    const cwd = seen.find((c) => enc(c) === e.name.toLowerCase()) || null;
    if (!cwd) continue;
    out.push({ type: 'claude', path: cwd, name: path.basename(cwd) || cwd, modified: logs[0].t, sessions: logs.length, exists: fs.existsSync(cwd) });
  }
  return out;
}

async function scan({ onProgress, signal } = {}) {
  const found = new Map();
  const add = (o) => { const k = `${o.type}|${o.path.toLowerCase()}`; if (!found.has(k)) found.set(k, o); };
  for (const c of claudeProjects()) add(c);
  let dirsSeen = 0, last = 0;
  const stamp = (p) => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } };

  async function walk(dir, depth) {
    if (signal?.aborted || depth > 14) return;
    let d;
    try { d = await fs.promises.opendir(dir); } catch { return; }
    const subdirs = [], files = new Set();
    try { for await (const e of d) { if (e.isDirectory() && !e.isSymbolicLink()) subdirs.push(e.name); else if (e.isFile()) files.add(e.name); } } catch { /* access denied part-way */ }
    dirsSeen++;
    if (onProgress && Date.now() - last > 250) { last = Date.now(); onProgress({ dirs: dirsSeen, found: found.size, at: dir }); }
    for (const f of files) if (f.toLowerCase().endsWith('.cutline')) add({ type: 'cutline', path: path.join(dir, f), name: f.replace(/\.cutline$/i, ''), modified: stamp(path.join(dir, f)) });
    const lower = new Set([...files].map((f) => f.toLowerCase()));
    if (lower.has('edit.config.json') && subdirs.some((x) => ['edit', 'transcripts', 'renders'].includes(x.toLowerCase()))) add({ type: 'pipeline', path: dir, name: path.basename(dir), modified: stamp(path.join(dir, 'edit.config.json')), layout: 'skill' });
    if (lower.has('cues.resolved.json')) {
      const parent = path.dirname(dir), base = path.basename(dir).toLowerCase();
      if (base === 'hf' && path.basename(parent).toLowerCase() === 'animations') add({ type: 'pipeline', path: path.dirname(parent), name: path.basename(path.dirname(parent)), modified: stamp(path.join(dir, 'cues.resolved.json')), layout: 'scripts' });
      else if (base === 'edit') add({ type: 'pipeline', path: parent, name: path.basename(parent), modified: stamp(path.join(dir, 'cues.resolved.json')), layout: 'skill' });
    }
    if (lower.has('hyperframes.json')) add({ type: 'hyperframes', path: dir, name: path.basename(dir), modified: stamp(path.join(dir, 'hyperframes.json')) });
    for (const s of subdirs) {
      const l = s.toLowerCase();
      if (SKIP.has(l) || l.endsWith('.cutline-cache') || (l.startsWith('.') && l !== '.claude')) continue;
      await walk(path.join(dir, s), depth + 1);
    }
  }
  const roots = drives();
  for (const r of roots) await walk(r, 0);
  // a Hyperframes project inside a talking-head project is that project's graphics, not a separate one
  const pipes = [...found.values()].filter((x) => x.type === 'pipeline').map((x) => x.path.toLowerCase() + path.sep);
  const own = (p) => /[\\/](animations[\\/]hf|edit[\\/]comps)$/i.test(p);
  const out = [...found.values()].filter((x) => !(x.type === 'hyperframes' && own(x.path) && pipes.some((p) => x.path.toLowerCase().startsWith(p))));
  return { at: Date.now(), roots, dirs: dirsSeen, cancelled: Boolean(signal?.aborted), items: out.sort((a, b) => (b.modified || 0) - (a.modified || 0)) };
}

module.exports = { scan, claudeProjects };
