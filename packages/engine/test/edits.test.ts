// The bigger edits: cutting time out, copies, freeze frames, speed changes and markers.
import { describe, expect, it } from 'vitest';
import * as TL from '../src/index';
import type { Clip, Media, Project } from '../src/index';

const base = { speed: 1, volume: 1, opacity: 1, transform: { x: 0, y: 0, scale: 1, rotation: 0 }, keyframes: {}, fadeIn: 0, fadeOut: 0 };
const word = (text: string, start: number, end: number) => ({ id: text, text, start, end });
const media = (id: string, kind: Media['kind'], duration = 20) => ({ id, name: id, path: `/${id}`, kind, duration, width: 1920, height: 1080, hasAudio: kind !== 'image' }) as Media;
function project(clips: Clip[]): Project {
  const p = TL.newProject({ name: 'x', fps: 30 });
  return { ...p, media: [media('v', 'video'), media('a', 'audio')], tracks: [{ id: 'V', kind: 'video', name: 'V' }, { id: 'V2', kind: 'video', name: 'V2' }, { id: 'C', kind: 'caption', name: 'C' }, { id: 'A', kind: 'audio', name: 'A' }], clips };
}
const video = (o: Partial<Clip> = {}) => ({ ...base, id: 'v1', trackId: 'V', kind: 'video', mediaId: 'v', start: 0, in: 0, out: 10, ...o }) as Clip;
const caption = (o: Partial<Clip> = {}) => ({ ...base, id: 'cap', trackId: 'C', kind: 'caption', start: 0, in: 0, out: 10, caption: { words: [word('one', 0, 1), word('two', 4, 5), word('three', 8, 9)] }, ...o }) as unknown as Clip;
const words = (c: Clip) => c.caption!.words.map((w) => [w.text, TL.r3(w.start), TL.r3(w.end)]);

describe('cutting time out', () => {
  it('joins ranges and maps moments', () => {
    const r = TL.mergeRanges([{ start: 5, end: 6 }, { start: 1, end: 2 }, { start: 1.5, end: 3 }, { start: 4, end: 4 }]);
    expect(r).toEqual([{ start: 1, end: 3 }, { start: 5, end: 6 }]);
    expect([0.5, 2, 4, 7].map((t) => TL.timeAfterCuts(r, t))).toEqual([0.5, 1, 2, 4]);
  });
  it('splits video, re-times captions, only moves music, and keeps markers in step', () => {
    const p = { ...project([video(), caption(), video({ id: 'song', trackId: 'A', kind: 'audio', mediaId: 'a', start: 0, out: 20 }), video({ id: 'ding', trackId: 'A', kind: 'audio', mediaId: 'a', start: 20, out: 1 })]), markers: [{ id: 'm1', t: 2 }, { id: 'm2', t: 9 }] };
    const n = TL.cutRanges(p, [{ start: 1.5, end: 3.5 }, { start: 6, end: 7 }]);
    const v = n.clips.filter((c) => c.trackId === 'V').sort((a, b) => a.start - b.start);
    expect(v.map((c) => [c.start, TL.r3(c.in), TL.r3(c.out)])).toEqual([[0, 0, 1.5], [1.5, 3.5, 6], [4, 7, 10]]);
    expect(words(n.clips.find((c) => c.kind === 'caption')!)).toEqual([['one', 0, 1], ['two', 2, 3], ['three', 5, 6]]);
    const song = n.clips.find((c) => c.id === 'song')!, ding = n.clips.find((c) => c.id === 'ding')!;
    expect(ding.start).toBe(17);
    expect([song.start, song.in, TL.r3(song.out)]).toEqual([0, 0, 17]); // one piece, ends where the next sound starts
    expect(n.markers!.map((m) => [m.id, m.t])).toEqual([['m2', 6]]);
  });
  it('leaves locked tracks alone and cuts a voice track when asked', () => {
    const p = project([video({ trackId: 'A', kind: 'audio', mediaId: 'a' }), video({ id: 'l', trackId: 'V2' })]);
    p.tracks[1]!.locked = true;
    const n = TL.cutRanges(p, [{ start: 2, end: 3 }], { cutTracks: ['A'] });
    expect(n.clips.filter((c) => c.trackId === 'A')).toHaveLength(2);
    expect(n.clips.find((c) => c.id === 'l')).toEqual(p.clips[1]);
  });
  it('turns silence in the file into timeline cuts, with padding and speed', () => {
    const c = video({ start: 5, in: 2, out: 12, speed: 2 });
    const r = TL.silenceRanges(c, [{ start: 0, end: 3 }, { start: 6, end: 8 }, { start: 9, end: 9.2 }], { pad: 0.1, min: 0.4, fps: 30 });
    expect(r.map((x) => [TL.r3(x.start), TL.r3(x.end)])).toEqual([[5, 5.4], [7.1, 7.9]]);
  });
});

describe('splitting', () => {
  it('keeps each caption word on its own side and re-times the second half', () => {
    const [a, b] = TL.splitClip(project([caption()]), 'cap', 4.4).clips as [Clip, Clip];
    expect(words(a)).toEqual([['one', 0, 1]]);
    expect(words(b)).toEqual([['two', 0, 0.6], ['three', 3.6, 4.6]]);
  });
  it('keeps a held value held', () => {
    const c = video({ keyframes: { scale: [{ t: 0, v: 1, ease: 'hold' }, { t: 4, v: 2, ease: 'linear' }] } });
    const b = TL.splitClip(project([c]), 'v1', 2).clips[1]!;
    expect(TL.valueAt(b, 'scale', 1)).toBe(1);
    expect(TL.valueAt(b, 'scale', 2)).toBe(2);
  });
});

describe('copies, freeze frames, speed, markers', () => {
  it('pastes on the same track when there is room, otherwise on another', () => {
    const p = project([video({ transition: { type: 'fade', duration: 1 } })]);
    const after = TL.pasteClip(p, p.clips[0]!, 10), over = TL.pasteClip(p, p.clips[0]!, 5);
    expect(after.clip).toMatchObject({ trackId: 'V', start: 10 });
    expect(after.clip.transition).toBeUndefined();
    expect(over.clip.trackId).toBe('V2');
  });
  it('holds a frame and moves everything after it, captions included', () => {
    const p = project([video({ flip: { h: true }, transform: { x: 5, y: 0, scale: 1, rotation: 0 } }), caption()]);
    const r = TL.freezeAt(p, 'v1', 4, media('still', 'image'), 2);
    const v = r.project.clips.filter((c) => c.trackId === 'V').sort((a, b) => a.start - b.start);
    expect(v.map((c) => [c.start, TL.r3(TL.clipEnd(c)), c.mediaId])).toEqual([[0, 4, 'v'], [4, 6, 'still'], [6, 12, 'v']]);
    expect(r.clip).toMatchObject({ flip: { h: true }, transform: { x: 5 } });
    const caps = r.project.clips.filter((c) => c.kind === 'caption').sort((a, b) => a.start - b.start);
    expect(caps.map((c) => [c.start, words(c).map((w) => w[0])])).toEqual([[0, ['one']], [6, ['two', 'three']]]);
  });
  it('makes room when a clip gets slower, and does not close gaps when it gets faster', () => {
    const p = project([video({ out: 4 }), video({ id: 'v2', start: 5, out: 2 }), video({ id: 'v3', start: 7, out: 2 })]);
    const slow = TL.setSpeed(p, 'v1', 0.5);
    expect(slow.clips.map((c) => c.start)).toEqual([0, 8, 10]);
    expect(TL.setSpeed(p, 'v1', 2).clips.map((c) => c.start)).toEqual([0, 5, 7]);
  });
  it('toggles markers and replaces the beats of one clip', () => {
    let p = TL.toggleMarker(project([video({ start: 2, in: 1 })]), 3, 'chorus');
    expect(TL.toggleMarker(p, 3).markers).toEqual([]);
    p = TL.setBeatMarkers(p, p.clips[0]!, [0.5, 1, 2, 30]);
    p = TL.setBeatMarkers(p, p.clips[0]!, [1, 2]);
    expect(p.markers!.map((m) => [m.t, m.kind ?? m.label])).toEqual([[2, 'beat'], [3, 'chorus'], [3, 'beat']]);
  });
});
