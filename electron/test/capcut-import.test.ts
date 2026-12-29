// CapCut drafts opened as Cutline projects.
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { convertDraft, importDrafts, listDrafts } = require('../import-capcut.cjs');
const { buildDraft } = require('../handoff/capcut.cjs');
const { probe, ffmpeg } = require('../tools.cjs');

const S = 1e6;
const seg = (id: string, start: number, dur: number, more: any = {}) => ({ material_id: id, extra_material_refs: [], target_timerange: { start: start * S, duration: dur * S }, source_timerange: { start: 0, duration: dur * S }, speed: 1, volume: 1, visible: true, clip: { scale: { x: 1, y: 1 }, rotation: 0, transform: { x: 0, y: 0 }, flip: {}, alpha: 1 }, common_keyframes: [], ...more });
const vid = (id: string, more: any = {}) => ({ id, type: 'video', path: `/m/${id}.mp4`, duration: 60 * S, width: 1920, height: 1080, has_audio: true, material_name: id, ...more });
const draft = (tracks: any[], materials: any, size = [1080, 1920]) => ({ id: 'D', fps: 30, canvas_config: { width: size[0], height: size[1] }, tracks, materials });
const clipsOf = (r: any, kind: string) => r.project.clips.filter((c: any) => c.kind === kind);

describe('a clip recorded upright on a phone', () => {
  it('has the size it is shown at', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'rot-')), a = path.join(d, 'a.mp4'), b = path.join(d, 'b.mp4');
    execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=64x36:r=10:d=0.5', a]);
    execFileSync(ffmpeg, ['-v', 'error', '-display_rotation', '90', '-i', a, '-c', 'copy', b]);
    expect(probe(a)).toMatchObject({ width: 64, height: 36 });
    expect(probe(b)).toMatchObject({ width: 36, height: 64 });
    // a photo: the same, with the turn in its EXIF part
    const c = path.join(d, 'c.jpg'), t = path.join(d, 't.jpg');
    execFileSync(ffmpeg, ['-v', 'error', '-i', a, '-frames:v', '1', c]);
    const j = fs.readFileSync(c), exif = Buffer.from('ffe10022457869660000' + '4d4d002a00000008' + '0001' + '0112000300000001' + '00060000' + '00000000', 'hex');
    fs.writeFileSync(t, Buffer.concat([j.subarray(0, 2), exif, j.subarray(2)]));
    expect(probe(c)).toMatchObject({ kind: 'image', width: 64, height: 36 });
    expect(probe(t)).toMatchObject({ kind: 'image', width: 36, height: 64 });
    fs.rmSync(d, { recursive: true, force: true });
  });
});

describe('a CapCut draft as a project', () => {
  it('brings back what "Send to CapCut" wrote', () => {
    const base = { speed: 1, volume: 1, opacity: 1, transform: { x: 0, y: 0, scale: 1, rotation: 0 }, keyframes: {}, fadeIn: 0, fadeOut: 0 };
    const project = {
      name: 'x', settings: { width: 1080, height: 1920, fps: 30, textRef: 'short' }, media: [],
      tracks: [{ id: 'v', kind: 'video', name: 'V' }, { id: 't', kind: 'text', name: 'T' }, { id: 'a', kind: 'audio', name: 'A' }],
      clips: [
        { ...base, id: 'c1', trackId: 'v', kind: 'video', start: 0, in: 10, out: 13, speed: 1.5, transform: { x: 108, y: -192, scale: 1.2, rotation: 10 }, keyframes: { scale: [{ t: 0.5, v: 1.2 }, { t: 1.5, v: 1.5 }] } },
        { ...base, id: 'x1', trackId: 't', kind: 'text', start: 0.5, in: 0, out: 3, text: { content: 'Hot *laps*', size: 62, color: '#FFFFFF', accent: '#FF0000', weight: 700, stroke: '#000000', strokeWidth: 3, align: 'center', maxWidth: 0.9 } },
        { ...base, id: 'a1', trackId: 'a', kind: 'audio', start: 0, in: 4, out: 10, volume: 0.5, fadeOut: 1.5 },
      ],
    };
    const f = { path: '/m/a.mp4', kind: 'video', duration: 60, width: 2160, height: 3840, hasAudio: true, inOffset: 0 };
    const { draft: d } = buildDraft({ project, media: { c1: f, a1: { path: '/m/s.mp3', kind: 'audio', duration: 170, inOffset: 0 } }, version: { version: 1, new_version: '1' }, textScale: 1 });
    const r = convertDraft(d);
    const [v] = clipsOf(r, 'video'), [t] = clipsOf(r, 'text'), [a] = clipsOf(r, 'audio');
    expect(v).toMatchObject({ start: 0, in: 10, out: 13, speed: 1.5, transform: { x: 108, y: -192, scale: 1.2, rotation: 10 } });
    expect(v.keyframes.scale.map((k: any) => [k.t, k.v])).toEqual([[0, 1.2], [0.5, 1.2], [1.5, 1.5], [2, 1.5]]);
    expect(t.text).toMatchObject({ content: 'Hot *laps*', size: 62, color: '#FFFFFF', accent: '#FF0000', stroke: '#000000', strokeWidth: 3, maxWidth: 0.9, lineHeight: 1.02 });
    expect(a).toMatchObject({ in: 4, out: 10, volume: 0.5, fadeOut: 1.5 });
  });

  it('puts a transition on the clip after the cut, and says it is a stand-in', () => {
    const r = convertDraft(draft([{ type: 'video', segments: [seg('a', 0, 2, { extra_material_refs: ['T'] }), seg('b', 2, 2)] }], { videos: [vid('a'), vid('b')], transitions: [{ id: 'T', name: 'White Flash', duration: 0.4 * S }] }));
    const [a, b] = clipsOf(r, 'video');
    expect(a.transition).toBeUndefined();
    expect(b.transition).toEqual({ type: 'fadewhite', duration: 0.4 });
    expect(r.notes.join()).toContain('White Flash');
  });

  it('keeps a cropped picture the size and place CapCut shows it', () => {
    // the right half of a landscape video, fitted to the canvas: 960x1080 shown 1080 wide, so 1.125 a pixel
    const crop = { upper_left_x: 0.5, upper_left_y: 0, upper_right_x: 1, upper_right_y: 0, lower_left_x: 0.5, lower_left_y: 1, lower_right_x: 1, lower_right_y: 1 };
    const [c] = clipsOf(convertDraft(draft([{ type: 'video', segments: [seg('a', 0, 2)] }], { videos: [vid('a', { crop })] })), 'video');
    expect(c.transform.scale).toBeCloseTo(2, 3); // the whole picture is twice as wide as the canvas
    expect(c.transform.x).toBeCloseTo(-540, 1); // and moved left so its right half fills it
  });

  it('opens compound clips, one inside another, at the right time, place and size', () => {
    const inner2 = draft([{ type: 'video', segments: [seg('a', 0, 10, { source_timerange: { start: 5 * S, duration: 10 * S } })] }], { videos: [vid('a')] }, [1920, 1080]);
    const inner1 = draft([{ type: 'video', segments: [seg('n2', 1, 6, { extra_material_refs: ['d2'], clip: { scale: { x: 0.5, y: 0.5 }, rotation: 0, transform: { x: 0.5, y: 0 }, flip: {}, alpha: 1 } })] }], { videos: [vid('n2', { path: '' })] }, [1920, 1080]);
    // CapCut lists every compound clip's contents in the outermost draft
    const r = convertDraft(draft([{ type: 'video', segments: [seg('n1', 3, 2, { extra_material_refs: ['d1'], source_timerange: { start: 2 * S, duration: 4 * S }, speed: 2 })] }], { videos: [vid('n1', { path: '' })], drafts: [{ id: 'd1', draft: inner1 }, { id: 'd2', draft: inner2 }] }, [1920, 1080]));
    const [c, ...rest] = clipsOf(r, 'video');
    expect(rest).toEqual([]);
    expect(c).toMatchObject({ start: 3, in: 6, out: 10, speed: 2, transform: { x: 480, y: 0, scale: 0.5 } });
  });

  it('brings green screen across, and back to CapCut the same', () => {
    const chroma = { id: 'k', type: 'chroma', color: '#10ff09ff', intensity_value: 0.65, edge_smooth_value: 0, spill_value: 0 };
    const { project, notes } = convertDraft(draft([{ type: 'video', segments: [seg('a', 0, 2, { extra_material_refs: ['k'] })] }], { videos: [vid('a')], chromas: [chroma] }), { name: 'x', resolve: (p: string) => p });
    expect(project.clips[0].effects).toMatchObject([{ type: 'key', params: { color: '#10ff09', amount: 0.7, smooth: 0.2, spill: 0 } }]);
    expect(notes.join()).not.toContain('chroma');
    const media = Object.fromEntries(project.clips.map((c: any) => [c.id, { ...project.media[0], inOffset: 0 }]));
    const back = buildDraft({ project, media, version: { version: 1, new_version: '1' }, name: 'x', textScale: 1, chromaPath: 'C:/x/Chroma2' });
    expect(back.materials.chromas).toMatchObject([{ color: '#10ff09ff', intensity_value: 0.7, path: 'C:/x/Chroma2' }]);
    expect(back.draft.tracks[0].segments[0].extra_material_refs).toContain(back.materials.chromas[0].id);
  });
  it('reads muted tracks, mirrored clips and colour', () => {
    const r = convertDraft(draft([{ type: 'video', attribute: 1, segments: [seg('a', 0, 2, { extra_material_refs: ['e'], clip: { scale: { x: 1, y: 1 }, transform: { x: 0, y: 0 }, flip: { horizontal: true }, alpha: 0.5 } })] }], { videos: [vid('a')], effects: [{ id: 'e', type: 'saturation', value: 0.3 }] }));
    expect(r.project.tracks[0].muted).toBe(true);
    expect(clipsOf(r, 'video')[0]).toMatchObject({ flip: { h: true }, opacity: 0.5, effects: [{ type: 'adjust', params: { saturation: 0.3 } }] });
  });
});

describe('importing again', () => {
  let dir = '';
  afterEach(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });
  it('skips what is unchanged, updates what changed, and never writes over your own edits', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-'));
    const root = path.join(dir, 'drafts'), out = path.join(dir, 'out'), file = path.join(root, 'trip', 'draft_content.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const write = (n: number, at: number) => { fs.writeFileSync(file, JSON.stringify(draft([{ type: 'video', segments: Array.from({ length: n }, (_, i) => seg('a', i, 1)) }], { videos: [vid('a')] }))); fs.utimesSync(file, at, at); };
    write(1, 1000);
    expect(await importDrafts({ root, out, places: [] })).toMatchObject({ imported: 1 });
    const made = listDrafts({ root, out })[0].timelines[0].file;
    const clips = () => JSON.parse(fs.readFileSync(made, 'utf8')).clips.length;
    expect(await importDrafts({ root, out, places: [] })).toMatchObject({ imported: 0, unchanged: 1 });
    write(2, 2000);
    expect(listDrafts({ root, out })[0].timelines[0].state).toBe('changed');
    expect(await importDrafts({ root, out, places: [] })).toMatchObject({ updated: 1 });
    expect(clips()).toBe(2);
    const man = path.join(out, 'capcut-import.json'), old = JSON.parse(fs.readFileSync(man, 'utf8'));
    delete old['trip|main'].mark; fs.writeFileSync(man, JSON.stringify(old)); // imported before marks were kept
    await importDrafts({ root, out, places: [] });
    write(3, 3000);
    const later = Date.now() / 1000 + 60, saved = JSON.parse(fs.readFileSync(made, 'utf8'));
    fs.writeFileSync(made, JSON.stringify({ ...saved, view: { pxPerSec: 9 } })); fs.utimesSync(made, later, later); // only opened in Cutline
    expect(await importDrafts({ root, out, places: [] })).toMatchObject({ updated: 1, kept: [] });
    expect(clips()).toBe(3);
    write(2, 4000);
    fs.writeFileSync(made, JSON.stringify({ ...saved, clips: saved.clips.slice(0, 1) })); fs.utimesSync(made, later, later); // edited in Cutline
    expect(await importDrafts({ root, out, places: [] })).toMatchObject({ updated: 0, kept: ['trip'] });
    expect(clips()).toBe(1);
  });
  it('finds footage that was sorted into other folders, but only the same recording', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-'));
    const root = path.join(dir, 'drafts'), out = path.join(dir, 'out'), file = path.join(root, 'trip', 'draft_content.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const make = (where: string, seconds: number) => { const f = path.join(dir, 'media', where, 'IMG_1.mp4'); fs.mkdirSync(path.dirname(f), { recursive: true }); execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', `color=s=64x36:r=10:d=${seconds}`, f]); return f; };
    make('2023/rome/phone', 3); // same names, another recording
    const right = make('2024/paris/phone', 2);
    fs.writeFileSync(file, JSON.stringify(draft([{ type: 'video', segments: [seg('a', 0, 1)] }], { videos: [{ ...vid('a'), path: 'Q:/old/rome/phone/IMG_1.mp4', duration: 2e6 }] })));
    expect(await importDrafts({ root, out, places: [path.join(dir, 'media/2023')] })).toMatchObject({ imported: 1, relinked: 0 });
    expect(listDrafts({ root, out })[0].timelines[0].missing).toBe(1);
    expect(await importDrafts({ root, out, places: [path.join(dir, 'media/2024')] })).toMatchObject({ unchanged: 1, relinked: 1 });
    const t = listDrafts({ root, out })[0].timelines[0];
    expect(t.missing).toBe(0);
    expect(JSON.parse(fs.readFileSync(t.file, 'utf8')).media[0].path).toBe(right);
  });
});
