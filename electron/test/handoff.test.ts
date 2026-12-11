// "Send to CapCut / DaVinci Resolve": the CapCut draft and the FCPXML timeline.
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { buildDraft, writeDraft } = require('../handoff/capcut.cjs');
const { buildFcpxml } = require('../handoff/fcpxml.cjs');

const base = { speed: 1, volume: 1, opacity: 1, transform: { x: 0, y: 0, scale: 1, rotation: 0 }, keyframes: {}, fadeIn: 0, fadeOut: 0 };
// a vertical reel: three back-to-back clips at awkward times (one sped up, one keyframed),
// a transition between the first two, a title with an accent word, music and two sound effects
function project() {
  return {
    name: 'reel', settings: { width: 1080, height: 1920, fps: 30, background: '#000000', textRef: 'short' },
    media: [], luts: [],
    tracks: [{ id: 'v', kind: 'video', name: 'Main' }, { id: 't', kind: 'text', name: 'Titles' }, { id: 'a', kind: 'audio', name: 'Music' }, { id: 's', kind: 'audio', name: 'SFX' }],
    clips: [
      { ...base, id: 'c1', trackId: 'v', kind: 'video', mediaId: 'm1', start: 0, in: 10, out: 12.4337, label: 'one' },
      { ...base, id: 'c2', trackId: 'v', kind: 'video', mediaId: 'm1', start: 2.4337, in: 20, out: 23, speed: 1.5, label: 'two', transition: { type: 'fade', duration: 0.4 } },
      { ...base, id: 'c3', trackId: 'v', kind: 'video', mediaId: 'm1', start: 4.4337, in: 30, out: 32, label: 'three', transform: { x: 108, y: -192, scale: 1.2, rotation: 10 },
        keyframes: { scale: [{ t: 0, v: 1.2, ease: 'linear' }, { t: 1, v: 1.5, ease: 'hold' }, { t: 1.5, v: 1, ease: 'linear' }] } },
      { ...base, id: 'x1', trackId: 't', kind: 'text', start: 0.5, in: 0, out: 3, label: 'title', text: { content: 'Hot *laps*', size: 44, color: '#ffffff', accent: '#ff0000', weight: 700, stroke: '#000000', strokeWidth: 3, align: 'center', maxWidth: 0.9 } },
      { ...base, id: 'a1', trackId: 'a', kind: 'audio', mediaId: 'm2', start: 0, in: 4.3133, out: 10.7, volume: 0.5, fadeOut: 1.3 },
      { ...base, id: 's1', trackId: 's', kind: 'audio', mediaId: 'm3', start: 1.1666667, in: 0, out: 0.5 },
      { ...base, id: 's2', trackId: 's', kind: 'audio', mediaId: 'm3', start: 1.6666, in: 0, out: 0.5 },
    ],
  };
}
const media = {
  c1: { path: 'C:/m/a.mp4', kind: 'video', duration: 60, width: 2160, height: 3840, hasAudio: true, fps: 30, inOffset: 0 },
  c2: { path: 'C:/m/a.mp4', kind: 'video', duration: 60, width: 2160, height: 3840, hasAudio: true, fps: 30, inOffset: 0 },
  c3: { path: 'C:/m/baked three.mp4', kind: 'video', duration: 4, width: 2160, height: 3840, hasAudio: true, fps: 30, inOffset: 29 },
  a1: { path: 'C:/m/song.mp3', kind: 'audio', duration: 170, hasAudio: true, inOffset: 0 },
  s1: { path: 'C:/m/whoosh.wav', kind: 'audio', duration: 0.9, hasAudio: true, inOffset: 0 },
  s2: { path: 'C:/m/whoosh.wav', kind: 'audio', duration: 0.9, hasAudio: true, inOffset: 0 },
};
const windows = [{ trackId: 'v', aId: 'c1', bId: 'c2', t0: 2.2333, t1: 2.6333, type: 'fade', name: 'Cross dissolve' }];

describe('CapCut draft', () => {
  const { draft } = buildDraft({ project: { ...project(), __windows: windows }, media, version: { version: 360000, new_version: '189.0.0' }, name: 'reel', textScale: 1 });
  const mats = new Map();
  for (const [kind, list] of Object.entries(draft.materials) as [string, any[]][]) for (const m of list) mats.set(m.id, [kind, m]);

  it('gives every record its own id and resolves every reference', () => {
    const ids = Object.values(draft.materials).flat().map((m: any) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of draft.tracks) for (const s of t.segments) {
      expect(mats.has(s.material_id)).toBe(true);
      for (const r of s.extra_material_refs) expect(mats.has(r)).toBe(true);
    }
  });

  it('lays clips on whole frames, so neighbours meet without overlapping', () => {
    for (const t of draft.tracks) {
      let end = 0;
      for (const s of t.segments) {
        expect(s.target_timerange.start).toBeGreaterThanOrEqual(end);
        expect(Math.round((s.target_timerange.start / 1e6) * 30 * 1000) % 1000).toBe(0);
        end = s.target_timerange.start + s.target_timerange.duration;
      }
    }
    const v = draft.tracks.find((t: any) => t.type === 'video');
    expect(v.segments[1].target_timerange.start).toBe(v.segments[0].target_timerange.start + v.segments[0].target_timerange.duration);
  });

  it('keeps speed, source range and baked-file offsets', () => {
    const [one, two, three] = draft.tracks.find((t: any) => t.type === 'video').segments;
    expect(one.source_timerange.start).toBe(10e6);
    expect(two.speed).toBe(1.5);
    expect(two.source_timerange.duration).toBeCloseTo(two.target_timerange.duration * 1.5, -1);
    expect(three.source_timerange.start).toBe(1e6); // 30 s in a baked file that starts at 29 s
  });

  it('writes positions as fractions of half the canvas with y up, and keyframes in source time', () => {
    const three = draft.tracks.find((t: any) => t.type === 'video').segments[2];
    expect(three.clip.transform.x).toBeCloseTo(108 / 540);
    expect(three.clip.transform.y).toBeCloseTo(192 / 960);
    expect(three.clip.rotation).toBe(10);
    const scale = three.common_keyframes.find((k: any) => k.property_type === 'KFTypeScaleX');
    expect(scale.keyframe_list[0].time_offset).toBe(1e6); // clip start = source 30 s = 1 s into the baked file
    // the hold becomes a flat line up to a frame before the next key
    const v = scale.keyframe_list.map((k: any) => k.values[0]);
    expect(v.slice(0, 4)).toEqual([1.2, 1.5, 1.5, 1]);
  });

  it('turns *accent* words into a second text style and keeps the outline', () => {
    const text = draft.materials.texts[0];
    const content = JSON.parse(text.content);
    expect(content.text).toBe('Hot laps');
    expect(content.styles.map((s: any) => s.range)).toEqual([[0, 4], [4, 8]]);
    expect(content.styles[1].fill.content.solid.color).toEqual([1, 0, 0]);
    expect(content.styles[0].strokes).toHaveLength(1);
  });

  it('carries audio fades and volume', () => {
    const music = draft.tracks.filter((t: any) => t.type === 'audio')[0].segments[0];
    expect(music.volume).toBe(0.5);
    const fade = music.extra_material_refs.map((r: string) => mats.get(r)).find(([k]: any) => k === 'audio_fades');
    expect(fade[1].fade_out_duration).toBe(1.3e6);
  });

  it('writes a draft folder and lists it in CapCut\'s index, keeping a backup of the index', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'capcut-'));
    fs.writeFileSync(path.join(root, 'root_meta_info.json'), JSON.stringify({ all_draft_store: [{ draft_name: 'old' }], draft_ids: 7, root_path: root }));
    const a = writeDraft({ root, name: 'reel (Cutline)', draft, duration: 6.4, mediaFiles: Object.values(media) });
    const b = writeDraft({ root, name: 'reel (Cutline)', draft, duration: 6.4, mediaFiles: Object.values(media) });
    expect(path.basename(a.dir)).toBe('reel (Cutline)');
    expect(path.basename(b.dir)).toBe('reel (Cutline) 2');
    for (const d of [a.dir, b.dir]) for (const f of ['draft_content.json', 'draft_meta_info.json']) expect(fs.existsSync(path.join(d, f))).toBe(true);
    const idx = JSON.parse(fs.readFileSync(path.join(root, 'root_meta_info.json'), 'utf8'));
    expect(idx.all_draft_store.map((d: any) => d.draft_name)).toEqual(['reel (Cutline) 2', 'reel (Cutline)', 'old']);
    expect(idx.draft_ids).toBe(9);
    expect(JSON.parse(fs.readFileSync(path.join(root, 'root_meta_info.json.before-cutline'), 'utf8')).all_draft_store).toHaveLength(1);
    fs.rmSync(root, { recursive: true, force: true });
  });
});

describe('FCPXML for DaVinci Resolve', () => {
  const { xml, notes } = buildFcpxml({ project: project(), media, textPictures: { x1: 'C:/m/title.png' }, windows, name: 'reel' });
  const sec = (v: string) => { const m = /^(\d+)(?:\/(\d+))?s$/.exec(v); return m ? Number(m[1]) / Number(m[2] || 1) : NaN; };
  const attrs = (s: string) => Object.fromEntries([...s.matchAll(/(\w[\w-]*)="([^"]*)"/g)].map((m) => [m[1], m[2]]));

  it('puts every track on its own lane, audio below', () => {
    const lanes = [...xml.matchAll(/<spine lane="(-?\d+)"[^>]*name="([^"]*)"/g)].map((m) => [m[1], m[2]]);
    expect(lanes).toEqual([['1', 'Main'], ['2', 'Titles'], ['-1', 'Music'], ['-2', 'SFX']]);
  });

  it('keeps each storyline contiguous in whole frames, even with awkward start times', () => {
    for (const [, body] of xml.matchAll(/<spine lane="-?\d+"[^>]*>([\s\S]*?)<\/spine>/g)) {
      let cursor = 0;
      for (const m of body.matchAll(/<(gap|asset-clip|video) ([^>]*?)\/?>/g)) {
        const a = attrs(m[2]);
        expect(sec(a.offset)).toBeCloseTo(cursor, 6);
        expect(Math.round(sec(a.duration) * 30 * 1e6) % 1e6).toBe(0);
        cursor = sec(a.offset) + sec(a.duration);
      }
    }
  });

  it('writes position in percent of frame height (y up), counter-clockwise rotation, keyframes and speed', () => {
    const three = /<asset-clip [^>]*name="three"[^>]*>([\s\S]*?)<\/asset-clip>/.exec(xml)![1];
    expect(three).toContain('position="5.6250 10.0000"');
    expect(three).toContain('rotation="-10.0000"');
    expect(three).toContain('<param name="scale"><keyframeAnimation>');
    expect(xml).toMatch(/<asset-clip [^>]*name="two"[^>]*><timeMap>/);
  });

  it('writes the transition as a cross dissolve, and volume in dB with fades', () => {
    expect(xml).toMatch(/<transition name="Cross Dissolve" offset="67\/30s" duration="12\/30s">/);
    expect(xml).toContain('<adjust-volume amount="-6.02dB"><param name="amount"><fadeOut');
    expect(notes).toEqual([]);
  });

  it('is well-formed: every opened element is closed', () => {
    const stack: string[] = [];
    for (const m of xml.matchAll(/<(\/?)([\w-]+)[^>]*?(\/?)>/g)) {
      if (m[2] === 'xml' || m[0].startsWith('<!')) continue;
      if (m[3]) continue;
      if (m[1]) expect(stack.pop()).toBe(m[2]); else stack.push(m[2]);
    }
    expect(stack).toEqual([]);
  });
});
