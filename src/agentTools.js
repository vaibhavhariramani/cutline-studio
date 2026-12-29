// What the assistant's tools do. Each call becomes one undoable change.
import { editor, clock, commit, quiet, undo } from './store.js';
import * as TL from '@cutline/engine';
import { addMediaClip, addTextClip, importMedia, P, addEffect, patchEffect, removeEffect, setTransition, canFlip, duplicateClip, findBeats, findSilences, cutSilences, freezeFrame, captionClips, soundClips, speechClips, speechReady, cutTimes, makeMotion, editMotion, saveVersion } from './actions.js';
import { PRESETS } from '@captioner/core';
import { MOTION_TEMPLATES } from './lib/motionTemplates.js';
import { agentSaw, personChanges, showChanges } from './live.js';
import { EFFECTS, FILTERS, TRANSITIONS, effectLabel } from '@cutline/engine';
import { seek, pause } from './playback.js';
import { snapshot } from './components/Preview.jsx';

const r3 = (x) => Math.round(x * 1000) / 1000;
const summary = (p, c) => {
  const m = c.mediaId ? TL.mediaOf(p, c.mediaId) : null;
  const o = { id: c.id, track: c.trackId, kind: c.kind, start: r3(c.start), end: r3(TL.clipEnd(c)) };
  if (c.kind === 'text') o.text = c.text.content;
  else if (c.kind === 'caption') { const s = (c.caption?.words || []).map((w) => w.text).join(' '); o.text = s.length > 300 ? `${s.slice(0, 300)}…` : s; }
  else { o.media = m?.name; o.in = r3(c.in); o.out = r3(c.out); }
  if (m?.motion) o.motion_graphic = true;
  if (c.flip?.h || c.flip?.v) o.flip = { horizontal: Boolean(c.flip.h), vertical: Boolean(c.flip.v) };
  if (c.label && c.kind !== 'text') o.label = c.label;
  const k = Object.keys(c.keyframes || {}).filter((x) => c.keyframes[x].length);
  if (k.length) o.keyframed = k;
  const tf = c.transform || {};
  if (tf.x || tf.y || (tf.scale ?? 1) !== 1 || tf.rotation) o.transform = { x: r3(tf.x || 0), y: r3(tf.y || 0), scale: r3(tf.scale ?? 1), rotation: r3(tf.rotation || 0) };
  if ((c.volume ?? 1) !== 1) o.volume = c.volume;
  if (c.effects?.length) o.effects = c.effects.map((e) => ({ id: e.id, type: e.type, name: effectLabel(e, p), strength: e.strength, on: e.on !== false ? undefined : false, params: e.params }));
  if (c.transition) o.transition_in = c.transition;
  if (c.kind === 'effect') o.mix = c.opacity ?? 1;
  return o;
};
const need = (id) => { const c = P().clips.find((x) => x.id === id); if (!c) throw new Error(`no clip with id ${id}`); return c; };
const plain = (s) => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
// where the words of a query are said in a caption clip: each run of consecutive words that matches
function saidIn(c, words) {
  const list = c.caption?.words || [], out = [];
  for (let i = 0; i + words.length <= list.length; i++) {
    if (!words.every((w, j) => plain(list[i + j].text).includes(w))) continue;
    const a = list[i], b = list[i + words.length - 1];
    out.push({ id: c.id, start: r3(c.start + a.start), end: r3(c.start + b.end), text: list.slice(Math.max(0, i - 4), i + words.length + 4).map((x) => x.text).join(' '), track: c.trackId });
  }
  return out;
}
const color = (v) => (v === 'none' ? null : v);

const TOOLS = {
  get_project() {
    const p = P();
    return {
      name: p.name, canvas: { width: p.settings.width, height: p.settings.height }, fps: p.settings.fps, duration: r3(TL.projectDuration(p)),
      playhead: r3(clock.get().t), selected_clip: editor.get().selection,
      tracks: [...p.tracks].map((t, i) => ({ id: t.id, kind: t.kind, name: t.name, order: t.kind === 'audio' ? undefined : i, clips: p.clips.filter((c) => c.trackId === t.id).length, muted: t.muted || undefined, hidden: t.hidden || undefined })),
      media: p.media.slice(0, 80).map((m) => ({ id: m.id, name: m.name, kind: m.kind, duration: r3(m.duration), size: m.width ? `${m.width}x${m.height}` : undefined })),
      markers: p.markers?.length ? p.markers.filter((m) => m.kind !== 'beat').slice(0, 60).map((m) => ({ time: m.t, label: m.label })) : undefined,
      beat_markers: p.markers?.filter((m) => m.kind === 'beat').length || undefined,
      note: p.media.length > 80 ? `${p.media.length - 80} more media not listed` : undefined,
    };
  },
  list_clips({ track_id, kind, from = 0, to = Infinity, limit = 60 }) {
    const p = P();
    const all = p.clips.filter((c) => (!track_id || c.trackId === track_id) && (!kind || c.kind === kind) && c.start < to && TL.clipEnd(c) > from).sort((a, b) => a.start - b.start);
    return { total: all.length, clips: all.slice(0, Math.min(limit, 300)).map((c) => summary(p, c)) };
  },
  search_text({ query, limit = 20 }) {
    const p = P(), q = query.toLowerCase().replace(/[*]/g, '');
    const words = q.split(/\s+/).filter(Boolean);
    const hits = p.clips.filter((c) => c.kind === 'text').filter((c) => { const s = c.text.content.toLowerCase().replace(/[*]/g, ''); return s.includes(q) || words.every((w) => s.includes(w)); }).sort((a, b) => a.start - b.start);
    // text split over consecutive captions: also try joining neighbours
    if (!hits.length) {
      const caps = p.clips.filter((c) => c.kind === 'text').sort((a, b) => a.start - b.start);
      for (let i = 0; i < caps.length - 1; i++) {
        const s = (caps[i].text.content + ' ' + caps[i + 1].text.content).toLowerCase().replace(/[*]/g, '');
        if (s.includes(q)) hits.push(caps[i]);
      }
    }
    const said = plain(query) ? p.clips.filter((c) => c.kind === 'caption').flatMap((c) => saidIn(c, plain(query).split(' '))) : [];
    const matches = [...hits.map((c) => ({ id: c.id, start: r3(c.start), end: r3(TL.clipEnd(c)), text: c.text.content, track: c.trackId })), ...said].sort((a, b) => a.start - b.start);
    return { total: matches.length, matches: matches.slice(0, limit) };
  },
  add_text({ text, start, duration, preset = 'title', track_id, x, y, size, color: col, accent, background, fade_in, fade_out }) {
    if (duration <= 0) throw new Error('duration must be positive');
    const style = {};
    if (size) style.size = size;
    if (col) style.color = col;
    if (accent) style.accent = accent;
    if (background !== undefined) style.bg = color(background);
    const c = addTextClip({ text, start, duration, preset, trackId: track_id, x, y, style, fadeIn: fade_in ?? 0.15, fadeOut: fade_out ?? 0.15 });
    return { added: summary(P(), c) };
  },
  async add_media({ media_id, path, start, track_id, in: inn, out, volume }) {
    let id = media_id;
    if (!id && path) { const ms = await importMedia([path]); if (!ms[0]) throw new Error(`could not import ${path}`); id = ms[0].id; }
    if (!id) throw new Error('give media_id or path');
    const c = addMediaClip(id, start, track_id, { in: inn, out, volume });
    return { added: summary(P(), c) };
  },
  update_clip({ clip_id, start, in: inn, out, duration, track_id, speed, volume, opacity, x, y, scale, rotation, fade_in, fade_out, text, size, color: col, accent, background, label, flip_horizontal, flip_vertical }) {
    const p = P(), c = need(clip_id);
    if (c.kind === 'caption' && [inn, out, duration, speed, volume, opacity, x, y, scale, rotation, text].some((v) => v !== undefined)) throw new Error('a caption clip can only be moved in time or renamed here; its words and look are edited in the Inspector');
    const patch = {}, tf = {};
    if (inn !== undefined) patch.in = Math.max(0, inn);
    if (out !== undefined) patch.out = out;
    if (duration !== undefined) patch.out = (patch.in ?? c.in) + duration * (speed ?? c.speed ?? 1);
    if (speed !== undefined) patch.speed = Math.max(0.25, Math.min(4, speed));
    if (start !== undefined) patch.start = Math.max(0, TL.snap(start, p.settings.fps));
    if (track_id !== undefined) { const t = TL.trackOf(p, track_id); if (!t) throw new Error(`no track ${track_id}`); if ((t.kind === 'audio') !== (c.kind === 'audio') || (t.kind === 'effect') !== (c.kind === 'effect') || (t.kind === 'caption') !== (c.kind === 'caption')) throw new Error(`a ${c.kind} clip cannot go on a ${t.kind} track`); patch.trackId = track_id; }
    if (volume !== undefined) patch.volume = Math.max(0, Math.min(2, volume));
    if (opacity !== undefined) patch.opacity = Math.max(0, Math.min(1, opacity));
    for (const [k, v] of Object.entries({ x, y, scale, rotation })) if (v !== undefined) tf[k] = v;
    if (Object.keys(tf).length) patch.transform = tf;
    if (fade_in !== undefined) patch.fadeIn = Math.max(0, fade_in);
    if (fade_out !== undefined) patch.fadeOut = Math.max(0, fade_out);
    if (flip_horizontal !== undefined || flip_vertical !== undefined) {
      if (!canFlip(p, c)) throw new Error('only video and image clips can be mirrored');
      patch.flip = { h: flip_horizontal ?? Boolean(c.flip?.h), v: flip_vertical ?? Boolean(c.flip?.v) };
    }
    if (label !== undefined) patch.label = label;
    if (c.kind === 'text') {
      const t = { ...c.text };
      if (text !== undefined) { t.content = text; patch.label = text.replace(/\*/g, '').replace(/\s+/g, ' ').slice(0, 40); }
      if (size !== undefined) t.size = size;
      if (col !== undefined) t.color = col;
      if (accent !== undefined) t.accent = accent;
      if (background !== undefined) t.bg = color(background);
      patch.text = t;
    } else if (text !== undefined) throw new Error('only text clips have text');
    const next = TL.updateClip(p, clip_id, patch);
    const n = next.clips.find((q) => q.id === clip_id);
    const m = n.mediaId ? TL.mediaOf(p, n.mediaId) : null;
    if (n.out <= n.in) throw new Error('out must be after in');
    if (m && m.kind !== 'image' && n.out > m.duration + 0.05) throw new Error(`out is past the end of the source (${r3(m.duration)} s)`);
    if (TL.overlaps(next, n.trackId, n.start, TL.clipEnd(n), n.id)) throw new Error('that would overlap another clip on the same track; move it to another track or free the space first');
    commit(next);
    return { updated: summary(next, n) };
  },
  delete_clips({ clip_ids }) {
    const p = P(), have = clip_ids.filter((id) => p.clips.some((c) => c.id === id));
    if (!have.length) throw new Error('none of those clips exist');
    commit(TL.deleteClips(p, have), { select: null });
    return { deleted: have.length, missing: clip_ids.length - have.length || undefined };
  },
  split_clip({ clip_id, time }) {
    const p = P(), c = need(clip_id);
    const next = TL.splitClip(p, clip_id, TL.snap(time, p.settings.fps));
    if (next === p) throw new Error(`time must be inside the clip (${r3(c.start)} to ${r3(TL.clipEnd(c))})`);
    commit(next);
    const parts = next.clips.filter((x) => x.id === clip_id || (x.trackId === c.trackId && Math.abs(x.start - TL.snap(time, p.settings.fps)) < 1e-6));
    return { parts: parts.map((x) => summary(next, x)) };
  },
  set_keyframes({ clip_id, property, keyframes, replace }) {
    const p = P();
    let c = need(clip_id);
    if (replace) c = { ...c, keyframes: { ...(c.keyframes || {}), [property]: [] } };
    for (const k of keyframes) {
      const tl = k.time - c.start;
      if (tl < -1e-3 || tl > TL.clipDuration(c) + 1e-3) throw new Error(`keyframe at ${k.time} s is outside the clip (${r3(c.start)} to ${r3(TL.clipEnd(c))})`);
      c = TL.setKeyframe(c, property, Math.max(0, tl), k.value, k.ease || 'linear');
    }
    commit(TL.updateClip(p, clip_id, { keyframes: c.keyframes }));
    return { clip_id, property, keyframes: c.keyframes[property].map((k) => ({ time: r3(c.start + k.t), value: k.v, ease: k.ease })) };
  },
  punch_in({ start, end, scale, focus_y = 0.3, ease = 'hold', track_id }) {
    const p = P();
    if (!(end > start)) throw new Error('end must be after start');
    const tr = track_id ? TL.trackOf(p, track_id) : p.tracks.find((t) => t.kind === 'video');
    if (!tr) throw new Error('no video track');
    const H = p.settings.height, dy = (scale - 1) * H * (0.5 - focus_y);
    let next = p, n = 0;
    for (const c of p.clips.filter((x) => x.trackId === tr.id && x.start < end && TL.clipEnd(x) > start)) {
      const d = TL.clipDuration(c), a = Math.max(0, start - c.start), b = Math.min(d, end - c.start);
      let k = c;
      const s0 = TL.valueAt(c, 'scale', a), y0 = TL.valueAt(c, 'y', a), s1 = TL.valueAt(c, 'scale', b), y1 = TL.valueAt(c, 'y', b);
      const put = (prop, t, v, e) => { k = TL.setKeyframe(k, prop, t, v, e); };
      if (!c.keyframes?.scale?.length && a > 0) put('scale', 0, c.transform?.scale ?? 1, 'hold');
      if (!c.keyframes?.y?.length && a > 0) put('y', 0, c.transform?.y ?? 0, 'hold');
      if (ease === 'smooth') {
        const r = Math.min(0.4, (b - a) / 3);
        put('scale', a, s0, 'ease'); put('y', a, y0, 'ease');
        put('scale', a + r, s0 * scale, 'hold'); put('y', a + r, y0 + dy, 'hold');
        if (b < d - 1e-3) { put('scale', b - r, s0 * scale, 'ease'); put('y', b - r, y0 + dy, 'ease'); put('scale', b, s1, 'hold'); put('y', b, y1, 'hold'); }
      } else {
        put('scale', a, s0 * scale, 'hold'); put('y', a, y0 + dy, 'hold');
        if (b < d - 1e-3) { put('scale', b, s1, 'hold'); put('y', b, y1, 'hold'); }
      }
      next = TL.updateClip(next, c.id, { keyframes: k.keyframes });
      n++;
    }
    if (!n) throw new Error('no clips on that track between those times');
    commit(next);
    return { zoomed_clips: n, from: start, to: end, scale };
  },
  add_track({ kind, name }) {
    const p = P();
    const n = p.tracks.filter((t) => t.kind === kind).length + 1;
    const track = { id: TL.uid(kind[0]), kind, name: name || `${TL.TRACK_NAME[kind]} ${n}` };
    commit({ ...p, tracks: TL.insertTrack(p.tracks, track) });
    return { track };
  },
  list_library() {
    const p = P();
    return {
      effects: Object.fromEntries(Object.entries(EFFECTS).map(([k, d]) => [k, { name: d.name, group: d.group, default_strength: d.strength ?? 1, params: d.params.map((q) => ({ name: q.k, label: q.label, type: q.type || 'number', min: q.min, max: q.max, default: q.def, options: q.options?.map((o) => o[0]) })) }])),
      filter_presets: FILTERS.map((f) => ({ id: f.id, name: f.name })),
      luts: (p.luts || []).map((l) => ({ id: l.id, name: l.name })),
      transitions: TRANSITIONS.map((x) => ({ id: x.id, name: x.name, default_duration: x.def })),
    };
  },
  add_effect({ type, clip_ids, layer_start, layer_duration, strength, params }) {
    if (!EFFECTS[type]) throw new Error(`unknown effect "${type}"; one of ${Object.keys(EFFECTS).join(', ')}`);
    if (type === 'filter' && params?.preset && !FILTERS.some((f) => f.id === params.preset)) throw new Error(`unknown filter preset "${params.preset}"`);
    if (type === 'lut' && !(P().luts || []).some((l) => l.id === params?.lut)) throw new Error('give params.lut: the id of an imported LUT (see list_library)');
    if (clip_ids) for (const id of clip_ids) need(id);
    const asLayer = layer_start !== undefined;
    if (!asLayer && !clip_ids?.length) throw new Error('give clip_ids, or layer_start for an effect clip');
    const r = addEffect(type, { clipIds: clip_ids, params, strength, asLayer, start: layer_start, duration: layer_duration ?? 3 });
    return r.layer ? { effect_clip: summary(P(), r.layer) } : { clips: r.clips.map((id) => summary(P(), need(id))) };
  },
  edit_effect({ clip_id, effect_id, strength, on, params, remove }) {
    const c = need(clip_id);
    if (!(c.effects || []).some((e) => e.id === effect_id)) throw new Error(`clip ${clip_id} has no effect ${effect_id}`);
    const p = P();
    const next = remove ? removeEffect(p, clip_id, effect_id) : patchEffect(p, clip_id, effect_id, { ...(strength !== undefined ? { strength: Math.max(0, Math.min(2, strength)) } : {}), ...(on !== undefined ? { on } : {}), ...(params ? { params } : {}) });
    commit(next);
    return { clip: summary(next, next.clips.find((x) => x.id === clip_id)) };
  },
  set_transition({ clip_id, type, duration }) {
    need(clip_id);
    const w = setTransition(clip_id, type === 'none' ? null : type, duration);
    return w ? { transition: { type: w.type, from: w.a ? w.a.id : 'nothing', start: r3(w.t0), end: r3(w.t1) } } : { removed: true };
  },
  async remove_silences({ clip_ids, threshold_db = -35, min_silence = 0.5, padding = 0.12 }) {
    clip_ids?.forEach(need);
    if (!clip_ids) editor.set({ selection: null }); // "every clip", whatever happens to be selected
    const f = await findSilences({ clipIds: clip_ids, threshold: Math.max(-80, Math.min(-5, threshold_db)), min: Math.max(0.1, min_silence), pad: Math.max(0, Math.min(1, padding)) });
    if (!f.ranges.length) return { removed: 0, note: 'no pauses found with these settings' };
    cutSilences(f);
    return { removed: f.ranges.length, seconds: r3(f.seconds), new_duration: r3(TL.projectDuration(P())), note: 'clip ids and times after the first cut have changed; read them again before using them' };
  },
  async find_beats({ clip_id }) {
    need(clip_id);
    const r = await findBeats(clip_id);
    return { bpm: r.bpm, beats: r.times.length, times: r.times.slice(0, 400) };
  },
  add_marker({ time, label }) {
    const p = P();
    if (!(time >= 0)) throw new Error('time must be 0 or later');
    commit(TL.toggleMarker(p, time, label || 'Marker'));
    return { marker: { time: r3(TL.snap(time, p.settings.fps)), label } };
  },
  async freeze_frame({ clip_id, time, duration = 2 }) {
    need(clip_id);
    return { added: summary(P(), await freezeFrame(clip_id, time, duration)) };
  },
  duplicate_clip({ clip_id, start }) {
    need(clip_id);
    const c = duplicateClip(clip_id, start);
    return { added: summary(P(), c) };
  },
  seek({ time }) { pause(); seek(time); return { playhead: r3(clock.get().t) }; },
  async get_frame({ time }) {
    pause();
    const image = await snapshot(Math.max(0, Math.min(TL.projectDuration(P()), time)));
    return { image, note: `Frame at ${r3(time)} s (${P().settings.width}x${P().settings.height} canvas, shown at 768 px wide).` };
  },
  async add_captions({ clip_ids, skip_track_ids = [], language, roman, style }) {
    if (!(await speechReady())) throw new Error('the speech engine is not installed; ask the person to open Captions in the library and press Install');
    if (style && !PRESETS.some((x) => x.id === style)) throw new Error(`unknown caption style "${style}"; one of ${PRESETS.map((x) => x.id).join(', ')}`);
    clip_ids?.forEach(need);
    const p = P(), clips = (clip_ids ? soundClips(p).filter((c) => clip_ids.includes(c.id)) : speechClips(p)).filter((c) => !skip_track_ids.includes(c.trackId));
    const r = await captionClips({ clips, language, script: roman ? 'roman' : 'auto', presetId: style });
    return { caption_clip: r.clip.id, words: r.words, note: 'get_transcript has every word with its time' };
  },
  get_transcript({ from = 0, to = Infinity }) {
    const p = P(), all = TL.transcript(p), words = all.filter((w) => w.end > from && w.start < to);
    if (!all.length) return { words: [], note: 'there are no captions yet: add_captions listens to the speech and makes them' };
    // [text, start, end] keeps an hour of speech readable
    return { total: words.length, words: words.slice(0, 1500).map((w) => [w.text, r3(w.start), r3(w.end)]), next_from: words.length > 1500 ? r3(words[1500].start) : undefined,
      fillers: words.filter((w) => w.filler).map((w) => ({ text: w.text, start: r3(w.start), end: r3(w.end) })), long_pauses: TL.wordPauses(words).map((r) => ({ start: r3(r.start), end: r3(r.end) })) };
  },
  cut_time({ ranges }) {
    if (!ranges.length || ranges.some((r) => !(r?.end > r?.start))) throw new Error('each range needs a start before its end');
    const r = cutTimes(ranges);
    return { cuts: r.cuts, seconds_removed: r3(r.seconds), new_duration: r3(TL.projectDuration(P())), note: 'clip ids and times after the first cut have changed; read them again before using them' };
  },
  list_motion_templates: () => ({ templates: MOTION_TEMPLATES.map((t) => ({ id: t.id, name: t.name, about: t.about, default_duration: t.duration, fields: TL.motionFields(t.html) })) }),
  async make_motion({ name, start, duration, template, html, values, track_id }) {
    const r = await makeMotion({ name, start, duration, template, html, values, trackId: track_id });
    return { added: summary(P(), r.clip), page_errors: r.problems?.length ? r.problems : undefined };
  },
  get_motion({ clip_id }) {
    const m = TL.mediaOf(P(), need(clip_id).mediaId);
    if (!m?.motion) throw new Error('that clip is not a motion graphic');
    return { name: m.name, duration: m.motion.duration, fields: TL.motionFields(m.motion.html).map((f) => ({ ...f, value: m.motion.values?.[f.name] ?? f.value })), html: m.motion.html };
  },
  async edit_motion({ clip_id, values, html, duration }) {
    need(clip_id);
    const r = await editMotion(clip_id, { values, html, duration });
    return { updated: summary(P(), r.clip), page_errors: r.problems?.length ? r.problems : undefined };
  },
  async save_version({ name }) { const v = await saveVersion(name); return { saved: v.name }; },
  undo() { return { undone: undo() }; },
};

export const TOOL_LABEL = {
  get_project: 'Read the project', list_clips: 'Looked at the clips', search_text: 'Searched the words', add_text: 'Added text', add_media: 'Added media', update_clip: 'Changed a clip', delete_clips: 'Deleted clips', split_clip: 'Split a clip',
  set_keyframes: 'Set keyframes', punch_in: 'Added a zoom', add_track: 'Added a track', seek: 'Moved the playhead', get_frame: 'Looked at the picture', undo: 'Undid a change', list_library: 'Looked through the effects', add_effect: 'Added an effect', edit_effect: 'Changed an effect',
  set_transition: 'Set a transition', remove_silences: 'Cut out silences', find_beats: 'Marked the beats', add_marker: 'Added a marker', freeze_frame: 'Froze a frame', duplicate_clip: 'Copied a clip', add_captions: 'Captioned the speech', get_transcript: 'Read what is said',
  cut_time: 'Cut the timeline', list_motion_templates: 'Looked at motion graphics', make_motion: 'Made a motion graphic', get_motion: 'Read a motion graphic', edit_motion: 'Changed a motion graphic', save_version: 'Saved a version',
};
const SLOW = new Set(['add_captions', 'make_motion', 'edit_motion', 'remove_silences', 'find_beats', 'freeze_frame']);
const STAY = new Set(['seek', 'get_frame', 'undo', 'find_beats', 'add_marker']);

// What another agent does shows in the conversation too, under its name; one entry per stretch of work.
async function outsideStep(client, step) {
  let p = P(), last = p.chat?.at(-1);
  if (!(last?.by === client && Date.now() - last.at < 180000)) {
    const v = await saveVersion(`Before ${client}`, true).catch(() => null);
    p = P(); last = null;
    quiet({ ...p, chat: [...(p.chat || []), { role: 'assistant', by: client, text: '', steps: [step], from: Date.now(), at: Date.now(), version: v?.id }] });
  } else quiet({ ...p, chat: [...p.chat.slice(0, -1), { ...last, steps: [...last.steps, step], at: Date.now() }] });
}
const steps = () => editor.get().steps || [];

export async function runTool(name, input, client) {
  const fn = Object.hasOwn(TOOLS, name) ? TOOLS[name] : null;
  if (!fn) throw new Error(`unknown tool ${name}`);
  if (!P()) throw new Error('no project is open in Cutline Studio; ask the person to open one');
  const id = TL.uid('s'), label = TOOL_LABEL[name] || name;
  if (client) await outsideStep(client, label);
  const theirs = personChanges(), before = P();
  editor.set({ steps: [...steps(), { id, label, client, running: true }], agentAt: client || 'assistant' });
  const finish = (patch) => editor.set({ steps: steps().map((s) => (s.id === id ? { ...s, running: false, ...patch } : s)), agentAt: null });
  let r;
  try { r = await fn(input || {}); } catch (e) { finish({ failed: true }); throw e; }
  const mine = showChanges(before, { follow: !STAY.has(name) });
  agentSaw();
  finish({ detail: mine.length ? mine[0].text.replace(/^(added|removed) /, '') + (mine.length > 1 ? ` and ${mine.length - 1} more` : '') : undefined });
  const more = {};
  if (theirs.length) more.person_changed = theirs.slice(0, 30);
  // the person can edit while a slow tool works, so the agent is told everything that is different after it
  if (SLOW.has(name) && mine.length) more.now_different = mine.slice(0, 40).map((c) => c.text);
  if (!Object.keys(more).length || !r || typeof r !== 'object') return r;
  return r.image ? { ...r, note: `${r.note} ${JSON.stringify(more)}` } : { ...r, ...more };
}
