import { describe, expect, it } from 'vitest';
import { addCaptionClip, clipEnd, cutSpeech, describeChanges, fillMotion, motionFields, newProject, projectDuration, transcript, updateClip, voiceTracks, wordPauses, wordRanges, type Clip, type Project } from '../src';

const clip = (id: string, trackId: string, kind: Clip['kind'], start: number, out: number, o: Partial<Clip> = {}): Clip => ({ id, trackId, kind, start, in: 0, out, speed: 1, volume: 1, opacity: 1, transform: { x: 0, y: 0, scale: 1, rotation: 0 }, keyframes: {}, fadeIn: 0, fadeOut: 0, ...o });
const say: Array<[string, number, number]> = [['So', 0.2, 0.5], ['um', 0.6, 0.9], ['we', 1, 1.2], ['drove', 1.2, 1.6], ['west.', 4, 4.5]];
function talk(): Project {
  const p = newProject();
  p.media = [{ id: 'cam', path: '/cam.mp4', name: 'cam.mp4', kind: 'video', duration: 6, hasAudio: false }, { id: 'mic', path: '/mic.wav', name: 'mic.wav', kind: 'audio', duration: 6, hasAudio: true }, { id: 'song', path: '/s.mp3', name: 's.mp3', kind: 'audio', duration: 60, hasAudio: true }];
  p.tracks.push({ id: 'a_2', kind: 'audio', name: 'Music' });
  p.clips = [clip('v', 'v_main', 'video', 0, 6, { mediaId: 'cam' }), clip('m', 'a_1', 'audio', 0, 6, { mediaId: 'mic' }), clip('s', 'a_2', 'audio', 0, 6, { mediaId: 'song' })];
  return addCaptionClip(p, say.map(([text, start, end], i) => ({ id: `w${i}`, text, start, end })), { sourceMediaId: 'mic' }).project;
}

describe('editing by transcript', () => {
  it('lists the words with timeline times and spots filler sounds', () => {
    const w = transcript(talk());
    expect(w.map((x) => x.text)).toEqual(['So', 'um', 'we', 'drove', 'west.']);
    expect(w[4]!.start).toBeCloseTo(4, 2);
    expect(w.filter((x) => x.filler).map((x) => x.text)).toEqual(['um']);
  });
  it('cuts words from the picture, the voice and the captions, and leaves the music whole', () => {
    const p = talk(), w = transcript(p);
    expect(voiceTracks(p)).toEqual(['a_1']);
    const ranges = wordRanges(w, [w[1]!.key]);
    expect(ranges).toHaveLength(1);
    expect(ranges[0]!.start).toBeGreaterThanOrEqual(0.5);
    expect(ranges[0]!.end).toBeLessThanOrEqual(1);
    const n = cutSpeech(p, ranges);
    expect(transcript(n).map((x) => x.text)).toEqual(['So', 'we', 'drove', 'west.']);
    expect(n.clips.filter((c) => c.trackId === 'v_main')).toHaveLength(2);
    expect(n.clips.filter((c) => c.trackId === 'a_1')).toHaveLength(2);
    expect(n.clips.filter((c) => c.trackId === 'a_2')).toHaveLength(1);
    expect(projectDuration(n)).toBeCloseTo(6 - (ranges[0]!.end - ranges[0]!.start), 1);
  });
  it('joins neighbouring words into one cut and finds long pauses', () => {
    const w = transcript(talk());
    expect(wordRanges(w, [w[2]!.key, w[3]!.key])).toHaveLength(1);
    const [gap, ...rest] = wordPauses(w, { min: 1, pad: 0.1 });
    expect(rest).toEqual([]);
    expect(gap!.start).toBeCloseTo(1.7, 2);
    expect(gap!.end).toBeCloseTo(3.9, 2);
  });
});

describe('what changed', () => {
  it('describes moves, additions and removals, and stays silent when nothing did', () => {
    const p = talk();
    expect(describeChanges(p, { ...p, name: 'x' })).toEqual([]);
    const moved = updateClip(p, 's', { start: 2, volume: 0.5 });
    expect(describeChanges(p, moved)).toMatchObject([{ id: 's', what: 'changed', text: expect.stringContaining('starts at 2 s (was 0)') }]);
    const n = { ...p, clips: [...p.clips.filter((c) => c.id !== 'v'), clip('new', 'v_main', 'video', 7, 1, { label: 'B-roll' })] };
    expect(describeChanges(p, n).map((c) => c.what)).toEqual(['removed', 'added']);
    expect(clipEnd(n.clips.at(-1)!)).toBe(8);
  });
});

describe('motion graphics', () => {
  const html = '<script type="application/json" id="fields">[{"name":"title","value":"Hi"},{"name":"ink","type":"color","value":"#fff"},{"name":"n","type":"number","value":3}]</script><style>h1{color:{{ink}};width:{{n}}px}</style><h1>{{title}}</h1>';
  it('fills in the fields and drops the list', () => {
    expect(motionFields(html).map((f) => [f.name, f.type, f.label])).toEqual([['title', 'text', 'title'], ['ink', 'color', 'ink'], ['n', 'number', 'n']]);
    expect(fillMotion(html, { title: 'Go\nwest' })).toBe('<style>h1{color:#fff;width:3px}</style><h1>Go<br>west</h1>');
  });
  it('never lets a value become markup', () => {
    const out = fillMotion(html, { title: '<img src=x onerror=1>', ink: 'red;}</style><script>', n: 'x' });
    expect(out).not.toMatch(/<img|<script/);
    expect(out).toContain('color:#fff;width:3px');
  });
  it('explains a page with mistakes', () => {
    expect(() => fillMotion('<b>{{nope}}</b>')).toThrow(/nope/);
    expect(() => motionFields('<script id="fields">[oops]</script>')).toThrow(/valid JSON/);
  });
});
