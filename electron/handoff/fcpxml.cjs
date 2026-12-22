// Writes a Cutline project as FCPXML 1.10, the timeline format DaVinci Resolve imports
// (File > Import > Timeline), keeping tracks, trims, speed, position / scale / rotation and
// their keyframes, volume and fades, and transitions (as Resolve's cross dissolve).
// Every track is a connected storyline over one long gap, so each lands on its own track.
// Text arrives as full-frame transparent pictures, so it looks exactly as in Cutline.
// FCPXML positions are percentages of the frame height, y up; rotation is counter-clockwise.
const path = require('node:path');

const clipDur = (c) => Math.max(0, (c.out - c.in) / (c.speed || 1));
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fileUrl = (p) => 'file:///' + p.replace(/\\/g, '/').split('/').map((s, i) => (i === 0 ? s : encodeURIComponent(s))).join('/');

function rateOf(fps) {
  if (Math.abs(fps - Math.round(fps)) < 0.01) return { num: Math.round(fps), den: 1 };
  return { num: Math.round(fps * 1001), den: 1001 };
}

function buildFcpxml({ project, media, textPictures = {}, windows = [], name }) {
  const S = project.settings, W = S.width, H = S.height;
  const R = rateOf(S.fps);
  const frames = (t) => Math.round(t * R.num / R.den);
  const TF = (f) => (f === 0 ? '0s' : `${f * R.den}/${R.num}s`);
  const T = (t) => TF(frames(t));
  const res = [], assets = new Map(), formats = new Map();
  let rid = 1;
  const nextId = () => `r${++rid}`;
  res.push(`<format id="r1" frameDuration="${R.den}/${R.num}s" width="${W}" height="${H}" colorSpace="1-1-1 (Rec. 709)"/>`);
  const formatFor = (w, h, fps) => {
    const key = `${w}x${h}@${fps || 0}`;
    if (formats.has(key)) return formats.get(key);
    const id = nextId();
    const fr = fps ? rateOf(fps) : null;
    res.push(`<format id="${id}"${fr ? ` frameDuration="${fr.den}/${fr.num}s"` : ' name="FFVideoFormatRateUndefined"'} width="${w}" height="${h}"/>`);
    formats.set(key, id);
    return id;
  };
  const assetFor = (f) => {
    if (assets.has(f.path)) return assets.get(f.path);
    const id = nextId();
    const still = f.kind === 'image';
    const vid = f.kind !== 'audio';
    const fmt = vid ? formatFor(f.width || W, f.height || H, still ? 0 : f.fps) : null;
    const dur = still ? '0s' : `${Math.round(f.duration * 1000)}/1000s`;
    res.push(`<asset id="${id}" name="${esc(path.basename(f.path))}" start="0s" duration="${dur}" hasVideo="${vid ? 1 : 0}"${fmt ? ` format="${fmt}"` : ''} hasAudio="${f.hasAudio ? 1 : 0}"${f.hasAudio ? ' audioSources="1" audioChannels="2" audioRate="48000"' : ''}><media-rep kind="original-media" src="${esc(fileUrl(f.path))}"/></asset>`);
    assets.set(f.path, id);
    return id;
  };
  let dissolve = null;
  const dissolveId = () => { if (!dissolve) { dissolve = nextId(); res.push(`<effect id="${dissolve}" name="Cross Dissolve" uid="FxPlug:4731E73A-8DAC-4113-9A30-AE85B1761265"/>`); } return dissolve; };

  // position, scale and rotation, with keyframes on the clip's own clock (localStart + seconds)
  const transform = (c, localStart) => {
    const tf = c.transform || {}, kf = c.keyframes || {};
    const val = (p, t, base) => { const ks = kf[p]; if (!ks?.length) return base; if (t <= ks[0].t) return ks[0].v; if (t >= ks[ks.length - 1].t) return ks[ks.length - 1].v; for (let i = 0; i < ks.length - 1; i++) if (t >= ks[i].t && t < ks[i + 1].t) { const u = (t - ks[i].t) / (ks[i + 1].t - ks[i].t); const e = ks[i].ease === 'hold' ? 0 : ks[i].ease === 'ease' ? u * u * (3 - 2 * u) : u; return ks[i].v + (ks[i + 1].v - ks[i].v) * e; } return base; };
    const pos = (t) => `${((val('x', t, tf.x ?? 0) / H) * 100).toFixed(4)} ${((-val('y', t, tf.y ?? 0) / H) * 100).toFixed(4)}`;
    const sc = (t) => { const s = val('scale', t, tf.scale ?? 1).toFixed(5); return `${s} ${s}`; };
    const rot = (t) => (-val('rotation', t, tf.rotation ?? 0)).toFixed(4);
    const times = (props) => [...new Set(props.flatMap((p) => (kf[p] || []).flatMap((k, i, a) => (k.ease === 'hold' && a[i + 1] ? [k.t, Math.max(k.t, a[i + 1].t - 1 / S.fps)] : k.ease === 'ease' && a[i + 1] ? [k.t, k.t + (a[i + 1].t - k.t) / 3, k.t + (2 * (a[i + 1].t - k.t)) / 3] : [k.t]))))].sort((a, b) => a - b);
    const param = (pname, props, fn) => {
      const ts = times(props);
      if (!ts.length) return '';
      return `<param name="${pname}"><keyframeAnimation>${ts.map((t) => `<keyframe time="${T(localStart + t)}" value="${fn(t)}"/>`).join('')}</keyframeAnimation></param>`;
    };
    const inner = param('position', ['x', 'y'], pos) + param('scale', ['scale'], sc) + param('rotation', ['rotation'], rot);
    return `<adjust-transform position="${pos(0)}" scale="${sc(0)}" rotation="${rot(0)}"${inner ? `>${inner}</adjust-transform>` : '/>'}`;
  };
  const volume = (c, muted) => {
    const v = muted ? 0 : c.volume ?? 1;
    const db = v <= 0.0001 ? -96 : 20 * Math.log10(v);
    const fades = (c.fadeIn > 0 ? `<fadeIn type="easeIn" duration="${T(c.fadeIn)}"/>` : '') + (c.fadeOut > 0 ? `<fadeOut type="easeIn" duration="${T(c.fadeOut)}"/>` : '');
    return `<adjust-volume amount="${db.toFixed(2)}dB"${fades ? `><param name="amount">${fades}</param></adjust-volume>` : '/>'}`;
  };

  const notes = new Set();
  const visual = project.tracks.filter((t) => t.kind === 'video' || t.kind === 'text');
  const audio = project.tracks.filter((t) => t.kind === 'audio');
  let total = 0;
  const lutPlacements = [];
  const storyline = (tr, lane) => {
    const clips = project.clips.filter((c) => c.trackId === tr.id).sort((a, b) => a.start - b.start);
    // whole frames, so the storyline's pieces meet exactly
    let cursorF = 0, body = '';
    for (const c of clips) {
      const sp = c.speed || 1;
      const offF = Math.max(cursorF, frames(c.start)), endF = frames(c.start + clipDur(c));
      if (endF <= offF) continue;
      if (offF > cursorF) body += `<gap name="Gap" offset="${TF(cursorF)}" start="0s" duration="${TF(offF - cursorF)}"/>`;
      const off = offF / (R.num / R.den), d = (endF - offF) / (R.num / R.den);
      total = Math.max(total, off + d);
      const label = esc(c.label || c.kind);
      if (c.kind === 'text') {
        const pic = textPictures[c.id];
        if (!pic) continue;
        const a = assetFor({ path: pic, kind: 'image', width: W, height: H });
        body += `<video ref="${a}" offset="${T(off)}" name="${label}" start="0s" duration="${T(d)}">${transform(c, 0)}</video>`;
      } else {
        const f = media[c.id];
        if (!f) continue;
        const a = assetFor(f);
        if (f.kind === 'image') body += `<video ref="${a}" offset="${T(off)}" name="${label}" start="0s" duration="${T(d)}">${transform(c, 0)}</video>`;
        else {
          const inn = c.in - (f.inOffset || 0);
          const retime = Math.abs(sp - 1) > 1e-4;
          const start = retime ? inn / sp : inn;
          const tm = retime ? `<timeMap><timept time="0s" value="0s" interp="linear"/><timept time="${Math.round((f.duration / sp) * 1000)}/1000s" value="${Math.round(f.duration * 1000)}/1000s" interp="linear"/></timeMap>` : '';
          const kids = tm + (tr.kind === 'audio' ? '' : transform(c, start)) + (f.hasAudio ? volume(c, tr.muted || (tr.kind !== 'audio' && !(c.volume > 0))) : '');
          body += `<asset-clip ref="${a}" offset="${T(off)}" name="${label}" start="${T(start)}" duration="${T(d)}" tcFormat="NDF">${kids}</asset-clip>`;
          if (f.lut) lutPlacements.push({ name: path.basename(f.path), start: frames(c.start), lut: f.lut });
        }
      }
      if (c.keyframes?.opacity?.length || (c.opacity ?? 1) < 0.999) notes.add('Opacity is not carried over to Resolve; set it in the Inspector there.');
      if (c.flip?.h || c.flip?.v) notes.add('Mirrored clips arrive unmirrored in Resolve; use Flip in the Inspector there.');
      cursorF = endF;
      // a transition from this clip into the next one on the track
      const w = windows.find((x) => x.aId === c.id);
      if (w) body += `<transition name="Cross Dissolve" offset="${T(w.t0)}" duration="${T(w.t1 - w.t0)}"><filter-video ref="${dissolveId()}" name="Cross Dissolve"/></transition>`;
    }
    if (!body) return '';
    return `<spine lane="${lane}" offset="0s" name="${esc(tr.name)}">${body}</spine>`;
  };
  // video and text tracks on lanes 1, 2, 3… (bottom up); audio tracks on lanes -1, -2…
  let body = '', up = 0, down = 0;
  for (const tr of visual) {
    if (tr.hidden) { notes.add(`The hidden track "${tr.name}" was left out.`); continue; }
    const s = storyline(tr, up + 1);
    if (s) { body += s + '\n'; up++; }
  }
  for (const tr of audio) {
    const s = storyline(tr, -(down + 1));
    if (s) { body += s + '\n'; down++; }
  }
  if (windows.some((w) => !w.aId)) notes.add('Transitions that bring a clip in from nothing (no clip before it) were left out; add them in Resolve.');
  if (windows.some((w) => w.aId && w.type !== 'fade')) notes.add('Transitions arrive as cross dissolves; swap them for other transitions in Resolve\'s Effects library.');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE fcpxml>
<fcpxml version="1.10">
<resources>
${res.join('\n')}
</resources>
<library>
<event name="Cutline Studio">
<project name="${esc(name)}">
<sequence format="r1" duration="${T(total)}" tcStart="0s" tcFormat="NDF" audioLayout="stereo" audioRate="48k">
<spine>
<gap name="Gap" offset="0s" start="0s" duration="${T(total)}">
${body}
</gap>
</spine>
</sequence>
</project>
</event>
</library>
</fcpxml>
`;
  return { xml, notes: [...notes], lutPlacements, fps: S.fps };
}

// a Resolve script (Workspace > Scripts) that puts each clip's LUT on its first colour node
function resolveLutScript(placementsFile) {
  return `-- Cutline Studio: puts each clip's colour (a .cube LUT made by Cutline Studio) on its first
-- node in the current timeline. Run it from Workspace > Scripts after importing the timeline.
local list = dofile([[${placementsFile}]])
local resolve = Resolve()
local project = resolve:GetProjectManager():GetCurrentProject()
local timeline = project and project:GetCurrentTimeline()
if not timeline then print("Open the imported timeline first.") return end
local first = timeline:GetStartFrame()
local done = 0
for track = 1, timeline:GetTrackCount("video") do
  local items = timeline:GetItemListInTrack("video", track) or {}
  for _, item in pairs(items) do
    for _, p in ipairs(list) do
      if item:GetName() == p.name and math.abs(item:GetStart() - first - p.start) <= 1 then
        if item:SetLUT(1, p.lut) then done = done + 1 end
      end
    end
  end
end
print("Cutline Studio: colour set on " .. done .. " of " .. #list .. " clips.")
`;
}
const luaPlacements = (list) => `return {\n${list.map((p) => `  { name = [[${p.name}]], start = ${p.start}, lut = [[${p.lut}]] },`).join('\n')}\n}\n`;

module.exports = { buildFcpxml, resolveLutScript, luaPlacements };
