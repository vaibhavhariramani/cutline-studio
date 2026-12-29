// "Send to CapCut" and "Send to DaVinci Resolve": prepares the media (baking colour and effects
// into clip files when asked), then writes a CapCut draft or a Resolve timeline package.
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { run } = require('../tools.cjs');
const { bakeClip, bakePlan } = require('./bake.cjs');
const capcut = require('./capcut.cjs');
const { buildFcpxml, resolveLutScript, luaPlacements } = require('./fcpxml.cjs');

const safe = (s) => String(s || 'project').replace(/[<>:"/\\|?*]+/g, ' ').trim() || 'project';

// installed fonts: family name -> file, from the registry (machine-wide and per-user)
let fontIndex = null;
function fonts() {
  if (fontIndex) return fontIndex;
  fontIndex = new Map();
  for (const key of ['HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts', 'HKCU\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts']) {
    try {
      const out = execFileSync('reg', ['query', key], { encoding: 'utf8', windowsHide: true });
      for (const line of out.split(/\r?\n/)) {
        const m = /^\s{4}(.+?)\s{4}REG_SZ\s{4}(.+)$/.exec(line);
        if (!m) continue;
        const name = m[1].replace(/\s*\((TrueType|OpenType)\)\s*$/i, '').trim();
        const file = /[\\/]/.test(m[2]) ? m[2] : path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts', m[2]);
        for (const n of name.split(/\s*&\s*/)) fontIndex.set(n.toLowerCase(), file);
      }
    } catch { /* no such key */ }
  }
  return fontIndex;
}
function fontFile(family, weight) {
  const idx = fonts(), f = String(family || 'Segoe UI').toLowerCase();
  const bold = (weight || 400) >= 600;
  const tries = bold ? [`${f} bold`, `${f} black`, `${f} semibold`, f] : [f, `${f} regular`];
  for (const t of tries) if (idx.has(t)) return idx.get(t);
  return '';
}

async function handoff({ target, project, projectPath, texts, luts, plan, opts = {}, onProgress, signal }) {
  const dir0 = path.dirname(projectPath);
  const name = project.name || path.basename(projectPath, '.cutline');
  const report = (stage, fraction) => onProgress?.({ stage, fraction: Math.max(0, Math.min(1, fraction)) });
  const notes = [];
  // where the files that the other app reads live: next to the project, kept
  let pkg = path.join(dir0, `${safe(name)} - for ${target === 'capcut' ? 'CapCut' : 'Resolve'}`);
  fs.mkdirSync(pkg, { recursive: true });

  // each clip's colour as a .cube file
  const lutDir = path.join(pkg, 'luts');
  const lutFiles = {};
  const tableFile = {};
  for (const [k, text] of Object.entries(luts?.tables || {})) { fs.mkdirSync(lutDir, { recursive: true }); const f = path.join(lutDir, `${k}.cube`); fs.writeFileSync(f, text); tableFile[k] = f; }
  for (const [id, k] of Object.entries(luts?.of || {})) if (tableFile[k]) lutFiles[id] = tableFile[k];

  // media per clip: the original file, or a baked copy with the effects in it
  const byId = new Map(project.media.map((m) => [m.id, m]));
  const media = {};
  const visualTracks = new Set(project.tracks.filter((t) => t.kind === 'video' && !t.hidden).map((t) => t.id));
  const toBake = project.clips.filter((c) => c.mediaId && visualTracks.has(c.trackId) && bakePlan(project, c, plan, lutFiles).needed);
  let baked = 0;
  for (const c of project.clips) {
    if (!c.mediaId) continue;
    const m = byId.get(c.mediaId);
    if (!m || m.missing) { if (m) notes.push(`Missing file left out: ${m.name}`); continue; }
    media[c.id] = { path: m.path, kind: m.kind, duration: m.duration, width: m.width, height: m.height, hasAudio: m.hasAudio, fps: m.fps, inOffset: 0 };
  }
  if (opts.bake && toBake.length) {
    const mediaDir = path.join(pkg, 'media');
    for (let i = 0; i < toBake.length; i++) {
      if (signal?.aborted) throw new Error('cancelled');
      const c = toBake[i], m = byId.get(c.mediaId);
      if (!m || m.missing) continue;
      report(`Baking effects ${i + 1}/${toBake.length}: ${c.label || m.name}`, i / toBake.length);
      const r = await bakeClip({ project, c, m, plan, lutFiles, outDir: mediaDir, signal, onProgress: (f) => report(`Baking effects ${i + 1}/${toBake.length}: ${c.label || m.name}`, (i + f) / toBake.length) });
      if (r) { media[c.id] = r; baked++; }
    }
  } else if (toBake.length) {
    for (const c of toBake) if (lutFiles[c.id] && media[c.id]) media[c.id].lut = lutFiles[c.id];
    notes.push(`${toBake.length} clip(s) have effects or colour that ${target === 'capcut' ? 'CapCut' : 'Resolve'} cannot read; they arrive without them${target === 'resolve' ? ' (run the colour script to put each clip\'s LUT back)' : ''}. Tick "Bake effects" to keep the look.`);
  }
  const effectClips = project.clips.filter((c) => c.kind === 'effect');
  if (effectClips.length) notes.push(opts.bake ? `${effectClips.length} effect clip(s) were baked into the clips under them.` : `${effectClips.length} effect clip(s) were left out (effect tracks have no equivalent).`);
  if (target !== 'capcut' && project.clips.some((c) => plan.key?.[c.id])) notes.push('Green screen was left out: add Resolve\'s own keyer to those clips.');
  const textScale = (project.settings.textRef === 'short' ? Math.min(project.settings.width, project.settings.height) : project.settings.height) / 1080;
  const cover = path.join(path.dirname(projectPath), path.basename(projectPath, '.cutline') + '.cutline-cache', 'thumb.jpg');

  if (target === 'capcut') {
    report('Writing the CapCut project', 0.95);
    const root = opts.capcutRoot || capcut.defaultRoot();
    const fontsById = {};
    for (const c of project.clips) if (c.kind === 'text') fontsById[c.id] = fontFile(c.text?.font, c.text?.weight);
    const { draft, duration, notes: n2 } = capcut.buildDraft({
      project: { ...project, __windows: plan.windows || [] }, media, fonts: fontsById, transitions: capcut.knownTransitions(root), chromaPath: capcut.chromaPath(), version: capcut.localVersion(root), name, textScale,
    });
    const files = [...new Map(Object.values(media).map((f) => [f.path, f])).values()];
    const w = capcut.writeDraft({ root, name: `${name} (Cutline)`, draft, duration, coverFile: cover, mediaFiles: files });
    return { target, draft: w.dir, draftName: w.name, folder: pkg, baked, notes: [...notes, ...n2], capcutRunning: isRunning('CapCut.exe'), capcutExe: capcut.capcutExe() };
  }

  // Resolve: text as full-frame transparent pictures, then the timeline file
  const S = project.settings;
  const textPictures = {};
  const textDir = path.join(pkg, 'text');
  const textClips = project.clips.filter((c) => c.kind === 'text' && texts?.[c.id]);
  if (textClips.length) fs.mkdirSync(textDir, { recursive: true });
  for (let i = 0; i < textClips.length; i++) {
    const c = textClips[i], t = texts[c.id];
    report(`Text ${i + 1}/${textClips.length}`, 0.9 + (0.05 * i) / textClips.length);
    const src = path.join(textDir, `${c.id}.src.png`), out = path.join(textDir, `${safe(c.label || 'text').slice(0, 30)} ${c.id.slice(-6)}.png`);
    fs.writeFileSync(src, Buffer.from(t.data.replace(/^data:image\/png;base64,/, ''), 'base64'));
    await run(['-f', 'lavfi', '-i', `color=c=black@0:s=${S.width}x${S.height},format=rgba`, '-i', src, '-filter_complex', '[0][1]overlay=(W-w)/2:(H-h)/2:format=auto,format=rgba', '-frames:v', '1', out], { signal });
    fs.rmSync(src, { force: true });
    textPictures[c.id] = out;
  }
  report('Writing the Resolve timeline', 0.97);
  const { xml, notes: n2, lutPlacements } = buildFcpxml({ project, media, textPictures, windows: plan.windows || [], name });
  const file = path.join(pkg, `${safe(name)}.fcpxml`);
  fs.writeFileSync(file, xml);
  let lutScript = null;
  if (lutPlacements.length) {
    const pf = path.join(pkg, 'cutline-luts.lua');
    fs.writeFileSync(pf, luaPlacements(lutPlacements));
    lutScript = path.join(pkg, 'Apply Cutline colour.lua');
    fs.writeFileSync(lutScript, resolveLutScript(pf));
  }
  return { target, file, folder: pkg, baked, notes: [...notes, ...n2], lutScript, resolveExe: resolveExe() };
}

function isRunning(exe) {
  try { return execFileSync('tasklist', ['/FI', `IMAGENAME eq ${exe}`, '/NH'], { encoding: 'utf8', windowsHide: true }).toLowerCase().includes(exe.toLowerCase()); } catch { return false; }
}
function resolveExe() {
  const p = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Blackmagic Design', 'DaVinci Resolve', 'Resolve.exe');
  return fs.existsSync(p) ? p : null;
}
// the Scripts menu of Resolve: a copy of the colour script goes there, so it shows up in Workspace > Scripts
function installResolveScript(script) {
  const dir = path.join(process.env.APPDATA || '', 'Blackmagic Design', 'DaVinci Resolve', 'Support', 'Fusion', 'Scripts', 'Edit');
  fs.mkdirSync(dir, { recursive: true });
  const to = path.join(dir, 'Cutline Studio - apply colour.lua');
  fs.copyFileSync(script, to);
  return to;
}
const available = () => ({ capcut: fs.existsSync(capcut.capcutExe()) || fs.existsSync(capcut.defaultRoot()), capcutRoot: capcut.defaultRoot(), resolve: Boolean(resolveExe()) });

module.exports = { handoff, installResolveScript, available, isRunning };
