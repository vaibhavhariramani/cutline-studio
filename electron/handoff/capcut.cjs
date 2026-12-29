// Writes a Cutline project as a CapCut (desktop) draft, so it opens in CapCut ready to edit:
// clips with their trims, speed, volume, fades, position / scale / rotation / opacity and their
// keyframes, text as CapCut text, music and sound effects. CapCut's own filters and transitions
// are downloaded presets, so colour and effects come across baked into the clips (see bake.cjs)
// and transitions are matched to CapCut transitions you have already used, where there are some.
// Times in a draft are microseconds; positions are fractions of half the canvas, y up; keyframe
// times on media clips are positions in the source file.
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const US = 1e6;
const us = (t) => Math.round(t * US);
// CapCut's ids: an upper-case UUID whose third group is lower case
const uid = () => { const p = crypto.randomUUID().toUpperCase().split('-'); p[2] = p[2].toLowerCase(); return p.join('-'); };
const clipDur = (c) => Math.max(0, (c.out - c.in) / (c.speed || 1));
const EASE = { linear: (u) => u, ease: (u) => u * u * (3 - 2 * u), hold: () => 0 };

const defaultRoot = () => path.join(process.env.LOCALAPPDATA || '', 'CapCut', 'User Data', 'Projects', 'com.lveditor.draft');
const capcutExe = () => path.join(process.env.LOCALAPPDATA || '', 'CapCut', 'Apps', 'CapCut.exe');

// the app version written by this CapCut install, from its newest draft (nothing else is read)
function localVersion(root) {
  try {
    const dirs = fs.readdirSync(root).map((n) => path.join(root, n)).filter((d) => fs.existsSync(path.join(d, 'draft_content.json')));
    dirs.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    for (const d of dirs) {
      const head = fs.readFileSync(path.join(d, 'draft_content.json'), 'utf8').slice(0, 400);
      const v = /"version":(\d+),"new_version":"([^"]+)"/.exec(head);
      if (v) return { version: Number(v[1]), new_version: v[2] };
    }
  } catch { /* no drafts */ }
  return { version: 360000, new_version: '189.0.0' };
}

// transitions this CapCut already has downloaded (from drafts that used them): name -> material
function knownTransitions(root) {
  const out = new Map();
  try {
    for (const n of fs.readdirSync(root)) {
      const f = path.join(root, n, 'draft_content.json');
      if (!fs.existsSync(f)) continue;
      const txt = fs.readFileSync(f, 'utf8');
      const re = /\{"id":"[^"]+","type":"transition"[^{}]*\}/g;
      let m;
      while ((m = re.exec(txt))) {
        try { const t = JSON.parse(m[0]); if (t.path && fs.existsSync(t.path) && !out.has(t.name)) out.set(t.name, t); } catch { /* skip */ }
      }
    }
  } catch { /* none */ }
  return out;
}
const TRANSITION_NAMES = {
  fade: ['Mix', 'Dissolve', 'Fade'], fadeblack: ['Black Fade', 'Fade to Black', 'Dark'], fadewhite: ['White Flash', 'White Flash 2', 'Flash'],
  whipleft: ['Swipe Left', 'Pull Left', 'Left'], whipright: ['Swipe Right', 'Pull Right', 'Right'], slideleft: ['Slide Left', 'Left'], slideright: ['Slide Right', 'Right'],
  slideup: ['Slide Up', 'Up'], slidedown: ['Slide Down', 'Down'], zoomin: ['Pull in', 'Zoom In', 'Zoom'], circleopen: ['Circle'], circleclose: ['Circle'],
};
function pickTransition(known, type) {
  for (const want of TRANSITION_NAMES[type] || []) for (const [name, t] of known) if (name.toLowerCase() === want.toLowerCase()) return t;
  for (const want of TRANSITION_NAMES[type] || []) for (const [name, t] of known) if (name.toLowerCase().includes(want.toLowerCase())) return t;
  return null;
}

// a keyframed property sampled into CapCut's straight-line keyframes (smooth and hold
// easing become extra points)
function kfList(c, prop, base, map, timeOf) {
  const ks = c.keyframes?.[prop];
  if (!ks?.length) return null;
  const pts = [];
  for (let i = 0; i < ks.length; i++) {
    const a = ks[i], b = ks[i + 1];
    pts.push([a.t, a.v]);
    if (!b) break;
    const ease = a.ease || 'linear';
    if (ease === 'hold') pts.push([Math.max(a.t, b.t - 1 / 30), a.v]);
    else if (ease === 'ease') for (const u of [0.25, 0.5, 0.75]) pts.push([a.t + (b.t - a.t) * u, a.v + (b.v - a.v) * EASE.ease(u)]);
  }
  return pts.map(([t, v]) => ({ id: uid(), curveType: 'Line', time_offset: timeOf(t), left_control: { x: 0, y: 0 }, right_control: { x: 0, y: 0 }, values: [map(v)], string_value: '', graphID: '' }));
}

const crop = { upper_left_x: 0, upper_left_y: 0, upper_right_x: 1, upper_right_y: 0, lower_left_x: 0, lower_left_y: 1, lower_right_x: 1, lower_right_y: 1 };
function videoMaterial(f, m) {
  return {
    id: uid(), unique_id: '', type: f.kind === 'image' ? 'photo' : 'video', duration: f.kind === 'image' ? 10800000000 : us(f.duration), path: f.path.replace(/\\/g, '/'), media_path: '', local_id: '',
    has_audio: Boolean(f.hasAudio), reverse_path: '', intensifies_path: '', reverse_intensifies_path: '', intensifies_audio_path: '', cartoon_path: '',
    width: f.width || m?.width || 0, height: f.height || m?.height || 0, category_id: '', category_name: 'local', material_id: '', material_name: path.basename(f.path), material_url: '',
    crop: { ...crop }, crop_ratio: 'free', audio_fade: null, crop_scale: 1, extra_type_option: 0,
    stable: { stable_level: 0, matrix_path: '', time_range: { start: 0, duration: 0 } },
    matting: { flag: 0, path: '', interactiveTime: [], has_use_quick_brush: false, strokes: [], has_use_quick_eraser: false, expansion: 0, feather: 0, reverse: false, custom_matting_id: '', enable_matting_stroke: false },
    source: 0, source_platform: 0, formula_id: '', check_flag: 62978047, picture_from: 'none', team_id: '', local_material_id: crypto.randomUUID(), origin_material_id: '', request_id: '',
    has_sound_separated: false, is_text_edit_overdub: false, is_ai_generate_content: false, aigc_type: 'none', is_copyright: false, freeze: null, smart_motion: null, object_locked: null,
  };
}
function audioMaterial(f) {
  return {
    id: uid(), unique_id: '', type: 'extract_music', name: path.basename(f.path), duration: us(f.duration), path: f.path.replace(/\\/g, '/'), category_name: 'local', wave_points: [],
    music_id: crypto.randomUUID(), app_id: 0, text_id: '', tone_type: '', source_platform: 0, video_id: '', effect_id: '', resource_id: '', third_resource_id: '', category_id: '',
    intensifies_path: '', formula_id: '', check_flag: 1, team_id: '', local_material_id: crypto.randomUUID(), request_id: '', query: '', search_id: '', sound_separate_type: '',
    is_text_edit_overdub: false, is_ugc: false, source_from: '', copyright_limit_type: 'none', music_source: '', is_ai_generate_content: false, aigc_audio_type: 'none',
  };
}
const extras = {
  speed: (s) => ({ id: uid(), type: 'speed', mode: 0, speed: s, curve_speed: null }),
  placeholder: () => ({ id: uid(), type: 'placeholder_info', meta_type: 'none', res_path: '', res_text: '', error_path: '', error_text: '' }),
  canvas: () => ({ id: uid(), type: 'canvas_color', color: '', blur: 0, image: '', album_image: '', image_id: '', image_name: '', source_platform: 0, team_id: '' }),
  channels: () => ({ id: uid(), type: 'none', audio_channel_mapping: 0, is_config_open: false }),
  color: () => ({ id: uid(), is_color_clip: false, is_gradient: false, solid_color: '', gradient_colors: [], gradient_percents: [], gradient_angle: 90, width: 0, height: 0 }),
  vocal: () => ({ id: uid(), type: 'vocal_separation', choice: 0, removed_sounds: [], time_range: null, production_path: '', final_algorithm: '', enter_from: '' }),
  beats: () => ({ id: uid(), type: 'beats', enable_ai_beats: false, gear: 404, gear_count: 0, mode: 404, user_beats: [], user_delete_ai_beats: null, ai_beats: { melody_url: '', melody_path: '', beats_url: '', beats_path: '', melody_percents: [0], beat_speed_infos: [] } }),
  fade: (i, o) => ({ id: uid(), type: 'audio_fade', fade_type: 0, fade_in_duration: us(i), fade_out_duration: us(o) }),
  chroma: (p, res) => ({ id: uid(), type: 'chroma', color: `${p.color || '#00ff00'}ff`, intensity_value: p.amount ?? 0.4, shadow_value: 0, path: res, resource_id: '', should_transfer_color: true, edge_smooth_value: p.smooth ?? 0.2, spill_value: p.spill ?? 0.5, version: 'v2' }),
  anim: () => ({ id: uid(), type: 'sticker_animation', animations: [], multi_language_current: 'none' }),
};
function segment({ materialId, refs, src, tgt, speed = 1, volume = 1, clip, keyframes = [], renderIndex = 0, trackIndex = 0, visual = true }) {
  return {
    id: uid(), source_timerange: src, target_timerange: tgt, render_timerange: { start: 0, duration: 0 }, desc: '', state: 0, speed, is_loop: false, is_tone_modify: false, reverse: false,
    intensifies_audio: false, cartoon: false, volume, last_nonzero_volume: 1, clip: visual ? clip : null, uniform_scale: visual ? { on: true, value: 1 } : null,
    material_id: materialId, extra_material_refs: refs, render_index: renderIndex, keyframe_refs: [], enable_lut: visual, enable_adjust: visual, enable_hsl: false, visible: true, group_id: '',
    enable_color_curves: true, enable_hsl_curves: true, track_render_index: trackIndex, hdr_settings: visual ? { mode: 1, intensity: 1, nits: 1000 } : null, hdr_vivid_settings: null,
    enable_color_wheels: true, track_attribute: 0, is_placeholder: false, template_id: '', enable_smart_color_adjust: false, template_scene: 'default', common_keyframes: keyframes,
    caption_info: null, responsive_layout: { enable: false, target_follow: '', size_layout: 0, horizontal_pos_layout: 0, vertical_pos_layout: 0 }, enable_color_match_adjust: false,
    enable_color_correct_adjust: false, enable_adjust_mask: false, raw_segment_id: '', lyric_keyframes: null, enable_video_mask: true, digital_human_template_group_id: '',
    color_correct_alg_result: '', source: 'segmentsourcenormal', enable_mask_stroke: false, enable_mask_shadow: false, enable_color_adjust_pro: false, segment_color_tag: '',
  };
}
const hex = (h) => { const n = parseInt(String(h || '#ffffff').slice(1, 7).padEnd(6, '0'), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
const hexAlpha = (h) => (String(h || '').length > 7 ? parseInt(String(h).slice(7, 9), 16) / 255 : 1);

// CapCut text: font_size is not pixels; on a canvas whose short side is 1080 px, size 1 is about
// TEXT_PX pixels of text height (measured against CapCut's own rendering)
const TEXT_PX = 6.2;
function textMaterial(style, scale, fontFile) {
  const raw = String(style.content ?? '');
  // *word* is the accent colour: split into styled ranges
  let plain = '', ranges = [], hot = false, start = 0;
  for (const part of raw.split(/(\*)/)) {
    if (part === '*') { if (plain.length > start) ranges.push([start, plain.length, hot]); hot = !hot; start = plain.length; continue; }
    plain += part;
  }
  if (plain.length > start || !ranges.length) ranges.push([start, plain.length, hot]);
  const size = Math.round(((style.size || 64) * scale) / TEXT_PX * 100) / 100;
  const stroke = style.stroke && style.strokeWidth ? { color: hex(style.stroke), alpha: hexAlpha(style.stroke), width: Math.min(0.2, (style.strokeWidth / Math.max(1, style.size)) * 1.6) } : null;
  const font = { path: (fontFile || '').replace(/\\/g, '/'), id: '' };
  const styles = ranges.map(([a, b, h]) => ({
    fill: { content: { render_type: 'solid', solid: { color: hex(h ? style.accent : style.color) } } },
    font, size, range: [a, b], bold: (style.weight || 400) >= 600 && !fontFile,
    ...(stroke ? { strokes: [{ content: { render_type: 'solid', solid: { alpha: stroke.alpha, color: stroke.color } }, width: stroke.width }] } : {}),
  }));
  return {
    id: uid(), name: '', type: 'text', content: JSON.stringify({ text: plain, styles }), base_content: '', global_alpha: 1, layer_weight: 1, letter_spacing: 0, line_spacing: style.lineHeight ? Math.round((style.lineHeight - 1) * 1e4) / 1e4 : 0.02,
    has_shadow: Boolean(style.shadow), shadow_color: style.shadow ? '#000000' : '', shadow_alpha: 0.45, shadow_smoothing: 0.45, shadow_distance: 5, shadow_point: { x: 0.6363961030678928, y: -0.6363961030678928 }, shadow_angle: -45,
    border_alpha: stroke ? stroke.alpha : 1, border_color: stroke ? style.stroke.slice(0, 7) : '', border_width: stroke ? stroke.width : 0.08, border_mode: 0,
    style_name: '', text_color: (style.color || '#ffffff').slice(0, 7), text_alpha: 1, font_name: '', font_title: 'none', font_size: size, font_path: font.path, font_id: '', font_resource_id: '',
    initial_scale: 1, font_url: '', typesetting: 0, alignment: style.align === 'left' ? 0 : style.align === 'right' ? 2 : 1, line_feed: 1, use_effect_default_color: true, is_rich_text: false,
    shape_clip_x: false, shape_clip_y: false, ktv_color: '', text_to_audio_ids: [], bold_width: 0, italic_degree: 0, underline: false, underline_width: 0.05, underline_offset: 0.22, sub_type: 0,
    check_flag: 7, text_size: 30, fonts: [], add_type: 0, operation_type: 0, recognize_type: 0,
    background_color: style.bg ? style.bg.slice(0, 7) : '', background_alpha: style.bg ? hexAlpha(style.bg) : 1, background_style: style.bg ? 1 : 0, background_round_radius: style.bg ? 0.25 : 0,
    background_width: 0.14, background_height: 0.14, background_vertical_offset: 0, background_horizontal_offset: 0, single_char_bg_enable: false,
    line_max_width: Math.max(0.1, Math.min(1, style.maxWidth || 0.82)), oneline_cutoff: false, fixed_width: -1, fixed_height: -1, relevance_segment: [], original_size: [], adjust_params: [],
    words: { start_time: [], end_time: [], text: [] }, current_words: { start_time: [], end_time: [], text: [] }, combo_info: { text_templates: [] }, multi_language_current: 'none',
  };
}

// the draft itself. media: clip id -> { path, kind, duration, width, height, hasAudio, inOffset }
function buildDraft({ project, media, fonts = {}, transitions = new Map(), chromaPath = null, version, name, textScale }) {
  const S = project.settings, W = S.width, H = S.height;
  // timeline ranges on the frame grid, so neighbouring clips meet exactly
  const onGrid = (t) => Math.round((Math.round(t * S.fps) / S.fps) * US);
  const tgtOf = (c) => { const a = onGrid(c.start), b = onGrid(c.start + clipDur(c)); return { start: a, duration: Math.max(1, b - a) }; };
  const mats = { videos: [], audios: [], texts: [], speeds: [], placeholder_infos: [], canvases: [], sound_channel_mappings: [], material_colors: [], vocal_separations: [], beats: [], audio_fades: [], material_animations: [], transitions: [], chromas: [] };
  const add = (k, m) => { mats[k].push(m); return m.id; };
  const notes = new Set();
  const tracks = [];
  const visual = project.tracks.filter((t) => t.kind === 'video' || t.kind === 'text');
  const winByA = new Map();
  if ((project.__windows || []).some((w) => !w.aId)) notes.add("Transitions that bring a clip in from nothing were left out; CapCut's In animations do the same job.");
  for (const w of project.__windows || []) if (w.aId) winByA.set(w.aId, w);
  let total = 0;
  visual.forEach((tr, ti) => {
    if (tr.hidden) { notes.add(`The hidden track "${tr.name}" was left out.`); return; }
    const clips = project.clips.filter((c) => c.trackId === tr.id).sort((a, b) => a.start - b.start);
    if (!clips.length) return;
    const segs = [];
    for (const c of clips) {
      const d = clipDur(c), sp = c.speed || 1;
      total = Math.max(total, c.start + d);
      const tf0 = { x: c.keyframes?.x?.[0]?.v ?? c.transform?.x ?? 0, y: c.keyframes?.y?.[0]?.v ?? c.transform?.y ?? 0, scale: c.keyframes?.scale?.[0]?.v ?? c.transform?.scale ?? 1, rotation: c.keyframes?.rotation?.[0]?.v ?? c.transform?.rotation ?? 0 };
      const clip = { scale: { x: tf0.scale, y: tf0.scale }, rotation: tf0.rotation, transform: { x: tf0.x / (W / 2), y: -tf0.y / (H / 2) }, flip: { vertical: Boolean(c.flip?.v), horizontal: Boolean(c.flip?.h) }, alpha: c.opacity ?? 1 };
      if (c.kind === 'text') {
        const tm = textMaterial(c.text, textScale, fonts[c.id]);
        add('texts', tm);
        const kf = keyframesFor(c, W, H, (t) => us(t), d);
        segs.push(segment({ materialId: tm.id, refs: [add('material_animations', extras.anim())], src: null, tgt: tgtOf(c), clip, keyframes: kf, renderIndex: 14000 + ti, trackIndex: ti }));
        continue;
      }
      const f = media[c.id];
      if (!f) continue;
      const vm = videoMaterial(f);
      add('videos', vm);
      const refs = [add('speeds', extras.speed(sp)), add('placeholder_infos', extras.placeholder()), add('canvases', extras.canvas()), add('sound_channel_mappings', extras.channels()), add('material_colors', extras.color()), add('vocal_separations', extras.vocal())];
      const inn = f.kind === 'image' ? 0 : c.in - (f.inOffset || 0);
      const timeOf = f.kind === 'image' ? (t) => us(t) : (t) => us(inn + t * sp);
      const key = (c.effects || []).find((e) => e.type === 'key' && e.on !== false);
      if (key && chromaPath) refs.push(add('chromas', extras.chroma(key.params || {}, chromaPath)));
      else if (key) notes.add('Green screen was left out: CapCut\'s own files for it were not found. Turn on Chroma key there.');
      const w = winByA.get(c.id);
      if (w) {
        const t = pickTransition(transitions, w.type);
        if (t) refs.push(add('transitions', { ...t, id: uid(), duration: us(w.t1 - w.t0), is_overlap: true }));
        else notes.add(`No CapCut transition like "${w.name}" has been downloaded yet, so that cut is a plain cut: add one in CapCut's Transitions panel.`);
      }
      segs.push(segment({
        materialId: vm.id, refs, src: { start: us(inn), duration: f.kind === 'image' ? tgtOf(c).duration : Math.round(tgtOf(c).duration * sp) }, tgt: tgtOf(c), speed: sp,
        volume: c.volume ?? 1, clip, keyframes: keyframesFor(c, W, H, timeOf, d), renderIndex: ti, trackIndex: ti,
      }));
    }
    if (segs.length) tracks.push({ id: uid(), type: tr.kind === 'text' ? 'text' : 'video', segments: segs, flag: tr.kind === 'video' && !tracks.some((t) => t.type === 'video') ? 0 : tr.kind === 'video' ? 2 : 0, attribute: 0, name: '', is_default_name: true });
  });
  for (const tr of project.tracks.filter((t) => t.kind === 'audio')) {
    const segs = [];
    for (const c of project.clips.filter((x) => x.trackId === tr.id).sort((a, b) => a.start - b.start)) {
      const f = media[c.id];
      if (!f) continue;
      const d = clipDur(c), sp = c.speed || 1;
      total = Math.max(total, c.start + d);
      const am = audioMaterial(f);
      add('audios', am);
      const refs = [add('speeds', extras.speed(sp)), add('placeholder_infos', extras.placeholder()), add('beats', extras.beats()), add('sound_channel_mappings', extras.channels()), add('vocal_separations', extras.vocal())];
      if (c.fadeIn > 0 || c.fadeOut > 0) refs.push(add('audio_fades', extras.fade(c.fadeIn || 0, c.fadeOut || 0)));
      segs.push(segment({ materialId: am.id, refs, src: { start: us(c.in), duration: Math.round(tgtOf(c).duration * sp) }, tgt: tgtOf(c), speed: sp, volume: tr.muted ? 0 : c.volume ?? 1, visual: false }));
    }
    if (segs.length) tracks.push({ id: uid(), type: 'audio', segments: segs, flag: 0, attribute: 0, name: '', is_default_name: true });
  }
  // CapCut lists video tracks first, then text, then audio
  const rank = { video: 0, text: 1, audio: 2 };
  tracks.sort((a, b) => rank[a.type] - rank[b.type]);
  const allMats = {
    flowers: [], videos: [], tail_leaders: [], audios: [], images: [], texts: [], effects: [], stickers: [], canvases: [], transitions: [], audio_effects: [], audio_fades: [], beats: [],
    material_animations: [], placeholders: [], placeholder_infos: [], speeds: [], common_mask: [], chromas: [], text_templates: [], realtime_denoises: [], audio_pannings: [],
    audio_pitch_shifts: [], video_trackings: [], hsl: [], drafts: [], color_curves: [], hsl_curves: [], primary_color_wheels: [], log_color_wheels: [], video_effects: [],
    ai_text_effects: [], ai_generate_holders: [], audio_balances: [], handwrites: [], manual_deformations: [], manual_beautys: [], plugin_effects: [], sound_channel_mappings: [],
    green_screens: [], shapes: [], material_colors: [], digital_humans: [], digital_human_model_dressing: [], smart_crops: [], ai_translates: [], audio_track_indexes: [], loudnesses: [],
    vocal_beautifys: [], vocal_separations: [], smart_relights: [], time_marks: [], multi_language_refs: [], video_shadows: [], video_strokes: [], video_radius: [],
    ...mats,
  };
  const platform = { os: 'windows', os_version: '', app_id: 359289, app_version: '', app_source: 'cc', device_id: '', hard_disk_id: '', mac_address: '' };
  const draft = {
    id: uid(), version: version.version, new_version: version.new_version, name: '', duration: us(total), create_time: 0, update_time: 0, fps: S.fps, is_drop_frame_timecode: false, color_space: 0,
    config: {
      video_mute: false, record_audio_last_index: 1, extract_audio_last_index: 1, original_sound_last_index: 1, subtitle_recognition_id: '', subtitle_taskinfo: [], lyrics_recognition_id: '',
      lyrics_taskinfo: [], subtitle_sync: true, lyrics_sync: true, voice_change_sync: false, sticker_max_index: 1, adjust_max_index: 1, material_save_mode: 0, export_range: null,
      maintrack_adsorb: false, combination_max_index: 1, attachment_info: [], zoom_info_params: null, system_font_list: [], multi_language_mode: 'none', multi_language_main: 'none',
      multi_language_current: 'none', multi_language_list: [], subtitle_keywords_config: null, use_float_render: false, hdr_vivid: false,
    },
    canvas_config: { ratio: 'original', width: W, height: H, background: null }, tracks, group_container: null, materials: allMats,
    keyframes: { videos: [], audios: [], texts: [], stickers: [], filters: [], adjusts: [], handwrites: [], effects: [] }, keyframe_graph_list: [],
    platform, last_modified_platform: platform, mutable_config: null, cover: null, retouch_cover: null, extra_info: null, relationships: [], mixed_track_mode_on: false,
    render_index_track_mode_on: true, free_render_index_mode_on: false, static_cover_image_path: '', source: 'default', time_marks: null, path: '', lyrics_effects: [],
    uneven_animation_template_info: null, draft_type: 'video', smart_ads_info: null, function_assistant_info: null,
  };
  return { draft, duration: total, notes: [...notes], materials: mats };
}

// position, scale, rotation and opacity keyframes (plus video fades, as opacity keyframes)
function keyframesFor(c, W, H, timeOf, d) {
  const out = [];
  const put = (type, list) => { if (list?.length) out.push({ id: uid(), material_id: '', property_type: type, keyframe_list: list }); };
  put('KFTypePositionX', kfList(c, 'x', 0, (v) => v / (W / 2), timeOf));
  put('KFTypePositionY', kfList(c, 'y', 0, (v) => -v / (H / 2), timeOf));
  put('KFTypeScaleX', kfList(c, 'scale', 1, (v) => v, timeOf));
  put('KFTypeRotation', kfList(c, 'rotation', 0, (v) => v, timeOf));
  // opacity: its keyframes, times the fades
  if (c.keyframes?.opacity?.length || c.fadeIn > 0 || c.fadeOut > 0) {
    const ts = new Set([0, d]);
    for (const k of c.keyframes?.opacity || []) ts.add(k.t);
    if (c.fadeIn > 0) ts.add(Math.min(d, c.fadeIn));
    if (c.fadeOut > 0) ts.add(Math.max(0, d - c.fadeOut));
    const at = (t) => {
      let v = c.opacity ?? 1;
      const ks = c.keyframes?.opacity;
      if (ks?.length) {
        if (t <= ks[0].t) v = ks[0].v; else if (t >= ks[ks.length - 1].t) v = ks[ks.length - 1].v;
        else for (let i = 0; i < ks.length - 1; i++) if (t >= ks[i].t && t < ks[i + 1].t) { const u = (t - ks[i].t) / (ks[i + 1].t - ks[i].t); v = ks[i].v + (ks[i + 1].v - ks[i].v) * (EASE[ks[i].ease || 'linear'] || EASE.linear)(u); }
      }
      if (c.fadeIn > 0 && t < c.fadeIn) v *= t / c.fadeIn;
      if (c.fadeOut > 0 && t > d - c.fadeOut) v *= Math.max(0, (d - t) / c.fadeOut);
      return v;
    };
    put('KFTypeAlpha', [...ts].sort((a, b) => a - b).map((t) => ({ id: uid(), curveType: 'Line', time_offset: timeOf(t), left_control: { x: 0, y: 0 }, right_control: { x: 0, y: 0 }, values: [at(t)], string_value: '', graphID: '' })));
  }
  return out;
}

// write the draft folder and list it in CapCut's project index
function writeDraft({ root = defaultRoot(), name, draft, duration, coverFile, mediaFiles }) {
  if (!fs.existsSync(root)) throw new Error(`CapCut's projects folder was not found (${root}). Open CapCut once, then try again.`);
  let folderName = name.replace(/[<>:"/\\|?*]+/g, ' ').trim() || 'Cutline project';
  let dir = path.join(root, folderName);
  for (let i = 2; fs.existsSync(dir); i++) dir = path.join(root, `${folderName} ${i}`);
  folderName = path.basename(dir);
  fs.mkdirSync(dir, { recursive: true });
  const fwd = (p) => p.replace(/\\/g, '/');
  draft.name = '';
  fs.writeFileSync(path.join(dir, 'draft_content.json'), JSON.stringify(draft));
  if (coverFile && fs.existsSync(coverFile)) fs.copyFileSync(coverFile, path.join(dir, 'draft_cover.jpg'));
  const now = Date.now(), nowUs = now * 1000;
  const id = draft.id;
  const meta = {
    cloud_draft_cover: false, cloud_draft_sync: false, cloud_package_completed_time: '', draft_cloud_capcut_purchase_info: '', draft_cloud_last_action_download: false,
    draft_cloud_package_type: '', draft_cloud_purchase_info: '', draft_cloud_template_id: '', draft_cloud_tutorial_info: '', draft_cloud_videocut_purchase_info: '',
    draft_cover: 'draft_cover.jpg', draft_deeplink_url: '', draft_enterprise_info: { draft_enterprise_extra: '', draft_enterprise_id: '', draft_enterprise_name: '', enterprise_material: [] },
    draft_fold_path: fwd(dir), draft_id: id, draft_is_ai_shorts: false, draft_is_invisible: false, draft_is_cloud_temp_draft: false,
    draft_materials: [
      { type: 0, value: mediaFiles.map((f) => ({ create_time: Math.floor(now / 1000), duration: us(f.duration || 0), extra_info: path.basename(f.path), file_Path: fwd(f.path), height: f.height || 0, id: crypto.randomUUID(), import_time: Math.floor(now / 1000), import_time_ms: nowUs, item_source: 1, md5: '', metetype: f.kind === 'audio' ? 'music' : f.kind === 'image' ? 'photo' : 'video', roughcut_time_range: { duration: us(f.duration || 0), start: 0 }, sub_time_range: { duration: -1, start: -1 }, type: 0, width: f.width || 0 })) },
      { type: 1, value: [] }, { type: 2, value: [] }, { type: 3, value: [] }, { type: 6, value: [] }, { type: 7, value: [] }, { type: 8, value: [] },
    ],
    draft_materials_copied_info: [], draft_name: folderName, draft_new_version: '', draft_removable_storage_device: '', draft_root_path: fwd(root), draft_segment_extra_info: [],
    draft_timeline_materials_size_: 0, draft_type: '', tm_draft_cloud_completed: '', tm_draft_cloud_modified: 0, tm_draft_create: nowUs, tm_draft_modified: nowUs, tm_draft_removed: 0, tm_duration: us(duration),
  };
  fs.writeFileSync(path.join(dir, 'draft_meta_info.json'), JSON.stringify(meta));
  // CapCut's list of projects (a backup of it is kept next to it, once)
  const rootFile = path.join(root, 'root_meta_info.json');
  let index = { all_draft_store: [], draft_ids: 0, root_path: fwd(root) };
  if (fs.existsSync(rootFile)) {
    index = JSON.parse(fs.readFileSync(rootFile, 'utf8'));
    const bak = rootFile + '.before-cutline';
    if (!fs.existsSync(bak)) fs.copyFileSync(rootFile, bak);
  }
  index.all_draft_store = index.all_draft_store || [];
  index.all_draft_store.unshift({
    cloud_draft_cover: false, cloud_draft_sync: false, draft_cloud_last_action_download: false, draft_cloud_purchase_info: '', draft_cloud_template_id: '', draft_cloud_tutorial_info: '',
    draft_cloud_videocut_purchase_info: '', draft_cover: `${fwd(dir)}\\draft_cover.jpg`, draft_fold_path: fwd(dir), draft_id: id, draft_is_ai_shorts: false, draft_is_cloud_temp_draft: false,
    draft_is_invisible: false, draft_is_web_article_video: false, draft_json_file: `${fwd(dir)}\\draft_content.json`, draft_name: folderName, draft_new_version: '', draft_root_path: fwd(root),
    draft_timeline_materials_size: 0, draft_type: '', streaming_edit_draft_ready: true, tm_draft_cloud_completed: '', tm_draft_cloud_entry_id: -1, tm_draft_cloud_modified: 0,
    tm_draft_cloud_parent_entry_id: -1, tm_draft_cloud_space_id: -1, tm_draft_cloud_user_id: -1, tm_draft_create: nowUs, tm_draft_modified: nowUs, tm_draft_removed: 0, tm_duration: us(duration),
  });
  index.draft_ids = (Number(index.draft_ids) || 0) + 1;
  fs.writeFileSync(rootFile, JSON.stringify(index));
  return { dir, name: folderName };
}

// the folder of CapCut's own green screen shader, in the newest version on this computer
function chromaPath(apps = path.join(process.env.LOCALAPPDATA || '', 'CapCut', 'Apps')) {
  let list = [];
  try { list = fs.readdirSync(apps).filter((d) => /^\d/.test(d)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true })); } catch { return null; }
  const hit = list.map((v) => path.join(apps, v, 'Resources', 'Chroma2')).find((p) => fs.existsSync(p));
  return hit ? hit.replace(/\\/g, '/') : null;
}

module.exports = { chromaPath, buildDraft, writeDraft, defaultRoot, capcutExe, localVersion, knownTransitions };
