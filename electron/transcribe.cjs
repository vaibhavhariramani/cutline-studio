// Speech to text, on this computer. Two engines, both offline once installed:
//
//   whisper.cpp    a single native program (MIT) — the default the app installs for the user (see
//                  installWhisperCpp). Word timings come from one-word segments (-ml 1 -sow).
//   faster-whisper Python + CTranslate2 (MIT) — fastest on NVIDIA GPUs; used when the captioner's Python
//                  environment exists (~/.captioner/venv) or CUTLINE_PYTHON points at one.
//
// Both return Whisper-style JSON ({ language, segments: [{ words: [{ word, start, end, probability }] }] })
// that the editor turns into caption words. Nothing is uploaded anywhere.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const https = require('node:https');
const { spawn } = require('node:child_process');
const { run } = require('./tools.cjs');

const HOME = path.join(os.homedir(), '.cutline');
const WHISPER_DIR = path.join(HOME, 'whisper');
const MODEL_DIR = path.join(WHISPER_DIR, 'models');
const exe = (n) => (process.platform === 'win32' ? `${n}.exe` : n);

// the Python helper ships next to the app (unpacked) in a build, or in the repo when running from source
function serviceDir() {
  const packed = process.resourcesPath ? path.join(process.resourcesPath, 'services', 'transcribe') : null;
  if (packed && fs.existsSync(packed)) return packed;
  return path.join(__dirname, '..', 'services', 'transcribe');
}
function pythonPath() {
  if (process.env.CUTLINE_PYTHON) return process.env.CUTLINE_PYTHON;
  const venv = path.join(os.homedir(), '.captioner', 'venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  return fs.existsSync(venv) ? venv : null;
}
function whisperCppBin() {
  if (process.env.CUTLINE_WHISPER_CPP && fs.existsSync(process.env.CUTLINE_WHISPER_CPP)) return process.env.CUTLINE_WHISPER_CPP;
  for (const n of ['whisper-cli', 'main']) {
    const direct = path.join(WHISPER_DIR, exe(n));
    if (fs.existsSync(direct)) return direct;
    const rel = path.join(WHISPER_DIR, 'Release', exe(n));
    if (fs.existsSync(rel)) return rel;
  }
  return null;
}
const MODELS = {
  base: { file: 'ggml-base.bin', size: '148 MB', note: 'fast, fine for clear English' },
  small: { file: 'ggml-small.bin', size: '488 MB', note: 'good balance; recommended for Hindi / Hinglish' },
  'large-v3-turbo': { file: 'ggml-large-v3-turbo.bin', size: '1.6 GB', note: 'best accuracy, needs a fast computer' },
};
const installedModels = () => (fs.existsSync(MODEL_DIR) ? Object.entries(MODELS).filter(([, m]) => fs.existsSync(path.join(MODEL_DIR, m.file))).map(([k]) => k) : []);

/** What can transcribe on this computer right now. */
function engines() {
  const py = pythonPath();
  return {
    whisperCpp: { bin: whisperCppBin(), models: installedModels(), available: Object.entries(MODELS).map(([id, m]) => ({ id, ...m })), dir: WHISPER_DIR },
    fasterWhisper: { python: py, script: path.join(serviceDir(), 'transcribe_cli.py'), ready: Boolean(py && fs.existsSync(path.join(serviceDir(), 'transcribe_cli.py'))) },
  };
}

// Roman Hinglish: a Roman-script primer steers Whisper away from Devanagari. It never translates.
const HINGLISH_PROMPT = 'Haan toh dosto, aaj hum baat karenge ki yeh kaise kaam karta hai. Main honestly bolun toh it was really amazing.';

async function extractWav(file, out, { start, duration, signal } = {}) {
  const args = [];
  if (start != null) args.push('-ss', String(start));
  args.push('-i', file);
  if (duration != null) args.push('-t', String(duration));
  args.push('-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', out);
  await run(args, { signal });
  return out;
}

function spawnLines(cmd, args, { signal, onLine, onErrLine, env } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8', ...env } });
    let err = '', outBuf = '', errBuf = '';
    const lines = (buf, chunk, fn) => { buf += chunk; const parts = buf.split(/\r?\n|\r/); const rest = parts.pop(); for (const l of parts) if (l.trim()) fn?.(l); return rest; };
    p.stdout.on('data', (d) => { outBuf = lines(outBuf, String(d), onLine); });
    p.stderr.on('data', (d) => { err = (err + d).slice(-6000); errBuf = lines(errBuf, String(d), onErrLine); });
    if (signal) signal.addEventListener('abort', () => p.kill());
    p.on('error', (e) => reject(new Error(`Could not start ${path.basename(cmd)}: ${e.message}`)));
    p.on('close', (code) => (signal?.aborted ? reject(new Error('cancelled')) : code === 0 ? resolve() : reject(new Error(`${path.basename(cmd)} failed (${code}): ${err.trim().split('\n').slice(-4).join(' | ')}`))));
  });
}

/** whisper.cpp full JSON (-ojf) with one word per segment -> Whisper-style words (seconds). */
function parseWhisperCpp(j) {
  const words = [];
  for (const seg of j.transcription || []) {
    const text = String(seg.text || '').trim();
    if (!text || /^\[.*\]$/.test(text)) continue; // [MUSIC], [BLANK_AUDIO]
    const probs = (seg.tokens || []).filter((t) => !/^\[_/.test(t.text || '') && typeof t.p === 'number').map((t) => t.p);
    const w = { word: text, start: seg.offsets.from / 1000, end: seg.offsets.to / 1000 };
    if (probs.length) w.probability = probs.reduce((a, b) => a + b, 0) / probs.length;
    words.push(w);
  }
  return { language: j.result?.language, segments: [{ words }] };
}

/**
 * Transcribe [start, start + duration) of a media file (all of it when omitted).
 * opts: { engine: 'auto' | 'whisper.cpp' | 'faster-whisper', model, language, script }
 * Word times in the result are seconds of the media file.
 */
async function transcribe(file, opts = {}, { onProgress, signal } = {}) {
  const E = engines();
  let engine = opts.engine && opts.engine !== 'auto' ? opts.engine : E.whisperCpp.bin && E.whisperCpp.models.length ? 'whisper.cpp' : E.fasterWhisper.ready ? 'faster-whisper' : null;
  if (!engine) throw new Error('No speech-to-text engine is installed yet. Install one from Captions › Speech engine.');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cutline-stt-'));
  const report = (fraction, message) => onProgress?.({ fraction: fraction == null ? null : Math.max(0, Math.min(1, fraction)), message });
  try {
    report(0, 'Extracting the sound');
    const wav = await extractWav(file, path.join(work, 'audio.wav'), { start: opts.start, duration: opts.duration, signal });
    const offset = opts.start || 0;
    let result;
    if (engine === 'whisper.cpp') {
      if (!E.whisperCpp.bin) throw new Error('whisper.cpp is not installed.');
      const modelId = opts.model && MODELS[opts.model] && E.whisperCpp.models.includes(opts.model) ? opts.model : E.whisperCpp.models.includes('small') ? 'small' : E.whisperCpp.models[0];
      if (!modelId) throw new Error('No whisper.cpp model is downloaded yet.');
      const outBase = path.join(work, 'out');
      const args = ['-m', path.join(MODEL_DIR, MODELS[modelId].file), '-f', wav, '-l', opts.language || 'auto', '-ml', '1', '-sow', '-ojf', '-of', outBase, '-pp', '-t', String(Math.max(2, Math.min(8, os.cpus().length - 1)))];
      if (opts.script === 'roman' && (!opts.language || opts.language === 'hi')) args.push('--prompt', HINGLISH_PROMPT);
      report(0.02, `Transcribing with whisper.cpp (${modelId})`);
      await spawnLines(E.whisperCpp.bin, args, { signal, onErrLine: (l) => { const m = /progress\s*=\s*(\d+)%/.exec(l); if (m) report(Number(m[1]) / 100, `Transcribing with whisper.cpp (${modelId})`); } });
      result = { ...parseWhisperCpp(JSON.parse(fs.readFileSync(outBase + '.json', 'utf8'))), provider: `whisper.cpp:${modelId}` };
    } else {
      if (!E.fasterWhisper.ready) throw new Error('faster-whisper is not set up (expected ~/.captioner/venv).');
      const out = path.join(work, 'result.json');
      const args = [E.fasterWhisper.script, '--audio', wav, '--out', out, '--script', opts.script || 'auto'];
      if (opts.model) args.push('--model', opts.model);
      if (opts.language) args.push('--language', opts.language);
      let lastErr = '';
      await spawnLines(E.fasterWhisper.python, args, { signal, onLine: (l) => {
        try { const ev = JSON.parse(l); if (ev.event === 'progress') report(ev.fraction, ev.message); if (ev.event === 'error') lastErr = ev.message; } catch { /* library output */ }
      } }).catch((e) => { throw new Error(lastErr || e.message); });
      result = JSON.parse(fs.readFileSync(out, 'utf8'));
    }
    // times relative to the extracted range -> times in the media file
    if (offset) for (const s of result.segments || []) for (const w of s.words || []) { w.start += offset; w.end += offset; }
    report(1, 'Done');
    return result;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

// ── installing whisper.cpp (only when the person asks, from the official sources) ──
const WHISPER_RELEASE = 'https://api.github.com/repos/ggml-org/whisper.cpp/releases/latest';
const MODEL_URL = (file) => `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${file}`;

function get(url, { json, file, onBytes, signal } = {}, redirects = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'Cutline-Studio', Accept: json ? 'application/vnd.github+json' : '*/*' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects < 8) { res.resume(); resolve(get(new URL(res.headers.location, url).toString(), { json, file, onBytes, signal }, redirects + 1)); return; }
      if (res.statusCode !== 200) { res.resume(); reject(new Error(`Download failed (${res.statusCode}) from ${new URL(url).host}`)); return; }
      const total = Number(res.headers['content-length'] || 0);
      if (file) {
        const tmp = file + '.part';
        const ws = fs.createWriteStream(tmp);
        let got = 0;
        res.on('data', (d) => { got += d.length; onBytes?.(got, total); });
        res.pipe(ws);
        ws.on('finish', () => { ws.close(() => { fs.renameSync(tmp, file); resolve(file); }); });
        ws.on('error', reject);
      } else {
        let body = '';
        res.on('data', (d) => (body += d));
        res.on('end', () => { try { resolve(json ? JSON.parse(body) : body); } catch (e) { reject(e); } });
      }
    });
    req.on('error', reject);
    if (signal) signal.addEventListener('abort', () => req.destroy(new Error('cancelled')));
  });
}

/** Download the whisper.cpp program for this computer and one model. Windows x64 for now. */
async function installWhisperCpp({ model = 'small' } = {}, { onProgress, signal } = {}) {
  if (!MODELS[model]) throw new Error(`Unknown model ${model}`);
  fs.mkdirSync(MODEL_DIR, { recursive: true });
  const report = (fraction, message) => onProgress?.({ fraction, message });
  if (!whisperCppBin()) {
    if (process.platform !== 'win32') throw new Error('Automatic install is Windows-only for now. Build whisper.cpp (github.com/ggml-org/whisper.cpp) and set CUTLINE_WHISPER_CPP to whisper-cli.');
    report(0, 'Finding the latest whisper.cpp release');
    const rel = await get(WHISPER_RELEASE, { json: true, signal });
    const asset = (rel.assets || []).find((a) => /^whisper-bin-x64\.zip$/i.test(a.name));
    if (!asset) throw new Error('No Windows build in the latest whisper.cpp release.');
    const zip = path.join(WHISPER_DIR, asset.name);
    await get(asset.browser_download_url, { file: zip, signal, onBytes: (g, t) => report(t ? 0.1 * (g / t) : null, `Downloading whisper.cpp ${rel.tag_name}`) });
    // Windows 10+ ships tar, which unpacks zip files
    await spawnLines('tar', ['-xf', zip, '-C', WHISPER_DIR], { signal });
    fs.rmSync(zip, { force: true });
    if (!whisperCppBin()) throw new Error('The whisper.cpp download did not contain whisper-cli.');
  }
  const target = path.join(MODEL_DIR, MODELS[model].file);
  if (!fs.existsSync(target)) {
    await get(MODEL_URL(MODELS[model].file), { file: target, signal, onBytes: (g, t) => report(0.1 + 0.9 * (t ? g / t : 0), `Downloading the ${model} model (${MODELS[model].size})`) });
  }
  report(1, 'Speech engine ready');
  return engines();
}

module.exports = { engines, transcribe, installWhisperCpp, parseWhisperCpp, MODELS };
