// Saved versions of a project, one file each in a folder next to it. Named ones stay until the person removes them;
// the automatic ones (taken before an agent starts working) are kept for the last twenty times.
const path = require('node:path');
const fs = require('node:fs');

const KEEP = 20;
const dirFor = (p) => path.join(path.dirname(p), `${path.basename(p, '.cutline')} - versions`);
const fileFor = (p, id) => { if (!/^\d{10,16}[am]$/.test(id)) throw new Error('No such version.'); return path.join(dirFor(p), `${id}.json`); };

function list(p) {
  let files = [];
  try { files = fs.readdirSync(dirFor(p)); } catch { return []; }
  return files.filter((f) => /^\d{10,16}[am]\.json$/.test(f)).map((f) => {
    // the name comes first in the file, so the project behind it need not be read
    try {
      const fd = fs.openSync(path.join(dirFor(p), f), 'r'), b = Buffer.alloc(1024);
      let n; try { n = fs.readSync(fd, b, 0, 1024, 0); } finally { fs.closeSync(fd); }
      const info = JSON.parse(b.toString('utf8', 0, n).split('\n')[0]);
      return { id: f.replace('.json', ''), at: parseInt(f, 10), auto: /a\.json$/.test(f), ...info };
    } catch { return null; }
  }).filter(Boolean).sort((a, b) => b.at - a.at);
}
function save(p, project, { name, auto = false } = {}) {
  fs.mkdirSync(dirFor(p), { recursive: true });
  let at = Date.now();
  while (['a', 'm'].some((k) => fs.existsSync(path.join(dirFor(p), `${at}${k}.json`)))) at++;
  const id = `${at}${auto ? 'a' : 'm'}`, info = { name: String(name || 'Version').slice(0, 80), clips: project.clips?.length || 0 };
  // the conversation belongs to the project, not to a version of the edit
  const { chat, agentMessages, ...edit } = project;
  fs.writeFileSync(fileFor(p, id), `${JSON.stringify(info)}\n${JSON.stringify(edit)}`);
  if (auto) for (const old of list(p).filter((v) => v.auto).slice(KEEP)) remove(p, old.id);
  return { id, at, auto, ...info };
}
const read = (p, id) => { const s = fs.readFileSync(fileFor(p, id), 'utf8'); return JSON.parse(s.slice(s.indexOf('\n') + 1)); };
function remove(p, id) { try { fs.unlinkSync(fileFor(p, id)); } catch (e) { if (e.code !== 'ENOENT') throw e; } return true; }

module.exports = { list, save, read, remove };
