// App settings that live outside any project: window size, last project, recent projects,
// model choice and the API key. The key is encrypted with the operating system's
// credential protection (Electron safeStorage, DPAPI on Windows) and never written in plain text.
const path = require('node:path');
const fs = require('node:fs');
const { app, safeStorage } = require('electron');

const file = () => path.join(app.getPath('userData'), 'settings.json');
let cache = null;

function read() {
  if (cache) return cache;
  try { cache = JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { cache = {}; }
  cache.recent ??= [];
  cache.model ??= 'claude-opus-5-6';
  cache.effort ??= 'medium';
  return cache;
}
function write(patch) {
  cache = { ...read(), ...patch };
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file() + '.tmp', JSON.stringify(cache, null, 1));
  fs.renameSync(file() + '.tmp', file());
  return cache;
}

function setApiKey(key) {
  if (!key) return write({ apiKey: null });
  if (!safeStorage.isEncryptionAvailable()) throw new Error('This system cannot encrypt the key, so it was not saved.');
  return write({ apiKey: safeStorage.encryptString(key).toString('base64') });
}
function getApiKey() {
  const enc = read().apiKey;
  if (!enc) return process.env.ANTHROPIC_API_KEY || null;
  try { return safeStorage.decryptString(Buffer.from(enc, 'base64')); } catch { return null; }
}
// the secret other agents use to connect; made once, kept like the API key
function agentToken(make) {
  const enc = read().agentToken;
  if (enc) try { return safeStorage.decryptString(Buffer.from(enc, 'base64')); } catch { /* made on another account: make a new one */ }
  if (!make) return null;
  if (!safeStorage.isEncryptionAvailable()) throw new Error('This system cannot encrypt the secret, so other agents cannot be connected.');
  const token = make();
  write({ agentToken: safeStorage.encryptString(token).toString('base64') });
  return token;
}
function addRecent(p) {
  const recent = [p, ...read().recent.filter((x) => x !== p)].slice(0, 12);
  return write({ recent, lastProject: p });
}
// what the editor may see (never the key itself)
const publicSettings = () => { const s = read(); return { model: s.model, effort: s.effort, recent: s.recent, hasKey: Boolean(getApiKey()), keyFromEnv: !s.apiKey && Boolean(process.env.ANTHROPIC_API_KEY) }; };

module.exports = { read, write, setApiKey, getApiKey, addRecent, publicSettings, agentToken };
