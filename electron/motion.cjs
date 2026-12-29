// Draws a motion graphic (a web page) to a video file with a transparent background, one exact frame at a time.
// The page may come from an agent, so it runs in a hidden window with nothing to reach: its own session with every
// request refused, no preload, sandboxed, no pop-ups.
//
// Time is ours, not the clock's. For each frame every CSS or Web Animation is paused and moved to t; a page can
// also define window.frame(t), and paused timelines in window.__timelines (the HyperFrames convention) are moved.
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { ffmpeg } = require('./tools.cjs');

const MAX = { seconds: 60, side: 3840, html: 1024 * 1024 };
const FAMILIES = ['Inter', 'Montserrat', 'Poppins', 'Anton', 'Playfair Display', 'Instrument Serif', 'Noto Sans Devanagari'];

function check({ html, width, height, fps, duration }) {
  if (typeof html !== 'string' || !html.trim()) throw new Error('The motion graphic has no page.');
  if (html.length > MAX.html) throw new Error('The page is too large (1 MB at most).');
  if (!(duration > 0) || duration > MAX.seconds) throw new Error(`A motion graphic can last up to ${MAX.seconds} seconds.`);
  if (!(width >= 16 && height >= 16 && width <= MAX.side && height <= MAX.side)) throw new Error('That size is not supported.');
  if (!(fps >= 1 && fps <= 120)) throw new Error('That frame rate is not supported.');
}

// the app's own fonts, written into the page: it cannot load anything itself
function fontCss(html, dir) {
  let files = [];
  try { files = fs.readdirSync(dir); } catch { return ''; }
  let css = '';
  for (const family of FAMILIES) {
    if (!html.toLowerCase().includes(family.toLowerCase())) continue;
    const slug = family.toLowerCase().replace(/ /g, '-');
    for (const f of files) {
      const m = new RegExp(`^${slug}-(latin|latin-ext|devanagari)-(\\d+)-(normal|italic)-.*\\.woff2$`).exec(f);
      if (!m) continue;
      const range = { latin: 'U+0000-00FF,U+0131,U+0152-0153,U+2000-206F,U+20AC,U+2122', 'latin-ext': 'U+0100-02AF,U+1E00-1EFF', devanagari: 'U+0900-097F,U+200C-200D,U+20A8,U+20B9,U+25CC,U+A830-A839' }[m[1]];
      css += `@font-face{font-family:"${family}";font-weight:${m[2]};font-style:${m[3]};unicode-range:${range};src:url(data:font/woff2;base64,${fs.readFileSync(path.join(dir, f)).toString('base64')}) format("woff2")}\n`;
    }
  }
  return css;
}

const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data:";
function pageFor(html, { width, height }, css) {
  const head = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}">
<style>${css}html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden;background:transparent}</style>
<script>(()=>{let s=1;Math.random=()=>{s=(s*16807)%2147483647;return s/2147483647};const seen=new Set();
window.__seek=async(t)=>{await document.fonts.ready;for(const a of document.getAnimations({subtree:true}))seen.add(a);
for(const a of seen){try{a.pause();a.currentTime=t*1000}catch{}}
for(const tl of Object.values(window.__timelines||{})){try{tl.pause(t)}catch{}}
if(typeof window.frame==='function')await window.frame(t);
await new Promise((r)=>requestAnimationFrame(()=>requestAnimationFrame(r)))}})()</script>`;
  const body = html.replace(/<!doctype[^>]*>/i, '');
  return `<!doctype html>\n${/<head[^>]*>/i.test(body) ? body.replace(/<head[^>]*>/i, (m) => m + head) : head + body}`;
}

let count = 0;
/** Draws to `out` (a .mov, ProRes 4444 with alpha). With `still`, returns one frame as a PNG buffer instead. */
async function renderMotion({ html, width, height, fps, duration, out, still, fontsDir, tempDir, signal, onProgress }) {
  check({ html, width, height, fps, duration });
  const { BrowserWindow, session } = require('electron');
  const id = `motion-${process.pid}-${++count}`;
  fs.mkdirSync(tempDir, { recursive: true });
  const file = path.join(tempDir, `${id}.html`);
  fs.writeFileSync(file, pageFor(html, { width, height }, fontCss(html, fontsDir)));
  const ses = session.fromPartition(id);
  const own = require('node:url').pathToFileURL(file).href;
  ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !(d.url === own || d.url.startsWith('data:') || d.url.startsWith('blob:')) }));
  ses.setPermissionRequestHandler((_, __, cb) => cb(false));
  const win = new BrowserWindow({ show: false, width: Math.min(width, 1920), height: Math.min(height, 1920), frame: false, transparent: true, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, session: ses, backgroundThrottling: false } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const tmp = out && `${out}.part.mov`;
  let enc = null, encoded = null;
  const timed = (p, ms, what) => { let id2; return Promise.race([p, new Promise((_, no) => { id2 = setTimeout(() => no(new Error(what)), ms); })]).finally(() => clearTimeout(id2)); };
  const problems = [];
  win.webContents.on('console-message', (e) => { if (e.level === 'error') problems.push(String(e.message).slice(0, 200)); });
  try {
    await timed(win.loadFile(file), 15000, 'The page took too long to load.');
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    const dbg = win.webContents.debugger;
    dbg.attach('1.3');
    await dbg.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await dbg.sendCommand('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
    const shot = async (t) => {
      const r = await timed(dbg.sendCommand('Runtime.evaluate', { expression: `__seek(${t})`, awaitPromise: true }), 10000, 'The page stopped answering while being drawn.');
      if (r.exceptionDetails) throw new Error(`The page has an error: ${r.exceptionDetails.exception?.description?.split('\n')[0] || r.exceptionDetails.text}`);
      const s = await timed(dbg.sendCommand('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width, height, scale: 1 }, optimizeForSpeed: true }), 15000, 'The page could not be drawn.');
      return Buffer.from(s.data, 'base64');
    };
    if (still !== undefined) return { png: await shot(still), problems };
    const frames = Math.max(1, Math.round(duration * fps));
    enc = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-i', 'pipe:0', '-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le', '-alpha_bits', '16', '-vendor', 'apl0', '-vf', 'scale=out_color_matrix=bt709:out_range=tv', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', tmp], { windowsHide: true });
    let err = '';
    enc.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    enc.stdin.on('error', () => { /* reported when it closes */ });
    encoded = new Promise((ok, no) => { enc.on('error', no); enc.on('close', (c) => (c === 0 ? ok() : no(new Error(`The motion graphic could not be saved: ${err.trim().split('\n').pop()}`)))); });
    encoded.catch(() => {});
    for (let i = 0; i < frames; i++) {
      if (signal?.aborted) throw new Error('cancelled');
      const png = await shot(i / fps);
      if (enc.exitCode !== null) break;
      if (!enc.stdin.write(png)) await Promise.race([new Promise((r) => enc.stdin.once('drain', r)), encoded]);
      onProgress?.((i + 1) / frames);
    }
    enc.stdin.end();
    await encoded;
    fs.renameSync(tmp, out);
    return { out, frames, problems };
  } catch (e) {
    enc?.kill();
    await encoded?.catch(() => {});
    if (tmp) try { fs.unlinkSync(tmp); } catch { /* never written */ }
    throw e;
  } finally {
    if (!win.isDestroyed()) win.destroy();
    try { fs.unlinkSync(file); } catch { /* already gone */ }
  }
}

module.exports = { renderMotion, pageFor, fontCss, check };
