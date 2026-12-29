import { describe, expect, it } from 'vitest';
import * as TL from '../src';
const { keyOf, keyAlpha, newEffect } = TL as any;

const clip = (o: Partial<TL.Clip> & { id: string; trackId: string; start: number; in: number; out: number }): TL.Clip => ({
  kind: 'video', speed: 1, volume: 1, opacity: 1, transform: { x: 0, y: 0, scale: 1, rotation: 0 }, keyframes: {}, fadeIn: 0, fadeOut: 0, ...o,
});
const proj = (clips: TL.Clip[]): TL.Project => ({ ...TL.newProject({ name: 't' }), clips });

describe('timeline model', () => {
  it('computes durations with speed', () => {
    const c = clip({ id: 'a', trackId: 'v_main', start: 1, in: 2, out: 6, speed: 2 });
    expect(TL.clipDuration(c)).toBe(2);
    expect(TL.clipEnd(c)).toBe(3);
    expect(TL.sourceTimeAt(c, 2)).toBe(4);
  });

  it('interpolates keyframes with every easing and holds outside them', () => {
    let c = clip({ id: 'a', trackId: 'v_main', start: 0, in: 0, out: 10 });
    c = TL.setKeyframe(c, 'scale', 0, 1, 'linear');
    c = TL.setKeyframe(c, 'scale', 2, 2, 'ease');
    c = TL.setKeyframe(c, 'scale', 4, 3, 'hold');
    c = TL.setKeyframe(c, 'scale', 6, 5);
    expect(TL.valueAt(c, 'scale', -1)).toBe(1);
    expect(TL.valueAt(c, 'scale', 1)).toBeCloseTo(1.5);
    expect(TL.valueAt(c, 'scale', 3)).toBeCloseTo(2.5); // smoothstep(0.5) = 0.5
    expect(TL.valueAt(c, 'scale', 5)).toBe(3); // hold
    expect(TL.valueAt(c, 'scale', 9)).toBe(5);
  });

  it('applies fades to opacity', () => {
    const c = clip({ id: 'a', trackId: 'v_main', start: 0, in: 0, out: 4, fadeIn: 1, fadeOut: 1 });
    expect(TL.transformAt(c, 0.5).opacity).toBeCloseTo(0.5);
    expect(TL.transformAt(c, 2).opacity).toBe(1);
    expect(TL.transformAt(c, 3.5).opacity).toBeCloseTo(0.5);
  });

  it('splits a clip keeping keyframe values continuous at the cut', () => {
    let c = clip({ id: 'a', trackId: 'v_main', start: 0, in: 0, out: 4 });
    c = TL.setKeyframe(TL.setKeyframe(c, 'x', 0, 0), 'x', 4, 100);
    const p = TL.splitClip(proj([c]), 'a', 1);
    expect(p.clips).toHaveLength(2);
    const [a, b] = p.clips as [TL.Clip, TL.Clip];
    expect(a.out).toBe(1);
    expect(b.in).toBe(1);
    expect(b.start).toBe(1);
    expect(TL.valueAt(a, 'x', 1)).toBeCloseTo(25);
    expect(TL.valueAt(b, 'x', 0)).toBeCloseTo(25);
    expect(TL.valueAt(b, 'x', 3)).toBeCloseTo(100);
  });

  it('refuses to split at the very edge of a clip', () => {
    const p = proj([clip({ id: 'a', trackId: 'v_main', start: 0, in: 0, out: 4 })]);
    expect(TL.splitClip(p, 'a', 0.01)).toBe(p);
  });

  it('ripple delete closes the gap on that track only', () => {
    const p = proj([
      clip({ id: 'a', trackId: 'v_main', start: 0, in: 0, out: 2 }),
      clip({ id: 'b', trackId: 'v_main', start: 2, in: 0, out: 3 }),
      clip({ id: 'c', trackId: 'v_main', start: 5, in: 0, out: 1 }),
      clip({ id: 'm', trackId: 'a_1', kind: 'audio', start: 4, in: 0, out: 2 }),
    ]);
    const q = TL.rippleDelete(p, ['b']);
    expect(q.clips.map((c) => [c.id, c.start])).toEqual([['a', 0], ['c', 2], ['m', 4]]);
  });

  it('ripple delete leaves locked tracks alone', () => {
    const p = proj([clip({ id: 'a', trackId: 'v_main', start: 0, in: 0, out: 2 }), clip({ id: 'b', trackId: 'v_main', start: 2, in: 0, out: 2 })]);
    const locked = { ...p, tracks: p.tracks.map((t) => (t.id === 'v_main' ? { ...t, locked: true } : t)) };
    expect(TL.rippleDelete(locked, ['a']).clips.find((c) => c.id === 'b')!.start).toBe(2);
  });

  it('puts new tracks in the right place: effects above video, captions with visual tracks, audio last', () => {
    let p = TL.newProject();
    const e = TL.freeTrack(p, 'effect', 0, 1); p = e.project;
    const c = TL.freeTrack(p, 'caption', 0, 1); p = c.project;
    expect(p.tracks.map((t) => t.kind)).toEqual(['video', 'effect', 'text', 'caption', 'audio']);
  });

  it('builds transition windows centred on a cut', () => {
    const p = proj([
      clip({ id: 'a', trackId: 'v_main', start: 0, in: 0, out: 2 }),
      clip({ id: 'b', trackId: 'v_main', start: 2, in: 0, out: 2, transition: { type: 'fade', duration: 0.5 } }),
    ]);
    const [w] = TL.transitionWindows(p);
    expect(w!.a!.id).toBe('a');
    expect(w!.t0).toBeCloseTo(1.733, 2);
    expect(w!.t1).toBeCloseTo(2.267, 2);
  });
});

describe('project format migration', () => {
  it('opens a version 1 file and upgrades it without losing anything', () => {
    const v1 = { version: 1, name: 'old', settings: { width: 1080, height: 1920, fps: 30, background: '#000' }, media: [{ id: 'm', path: 'C:/x.mp4' }], tracks: [{ id: 'v', kind: 'video', name: 'V' }], clips: [{ id: 'c', trackId: 'v', custom: 42 }], chat: [{ role: 'user' }] };
    const p = TL.migrate(v1);
    expect(p.version).toBe(TL.VERSION);
    expect((p.clips[0] as any).custom).toBe(42);
    expect(p.chat).toHaveLength(1);
    expect(p.view).toEqual({ pxPerSec: 60, playhead: 0 });
  });
  it('treats a file with no version as version 1', () => {
    expect(TL.migrate({ settings: {}, media: [], tracks: [], clips: [] }).version).toBe(TL.VERSION);
  });
  it('refuses files from a newer app instead of corrupting them', () => {
    expect(() => TL.migrate({ version: 99, settings: {}, media: [], tracks: [], clips: [] })).toThrow(TL.NewerProjectError);
  });
  it('rejects things that are not projects', () => {
    expect(() => TL.migrate(null)).toThrow();
    expect(() => TL.migrate({ version: 2 })).toThrow(/missing/);
  });
});

describe('caption clips', () => {
  const words = [
    { id: 'w1', text: 'So', start: 10, end: 10.3 },
    { id: 'w2', text: 'this', start: 10.3, end: 10.6 },
    { id: 'w3', text: 'changed', start: 10.6, end: 11 },
    { id: 'w4', text: 'everything', start: 11, end: 11.6 },
  ];

  it('maps transcribed words through a trimmed, sped-up clip onto the timeline', () => {
    const v = clip({ id: 'v', trackId: 'v_main', start: 5, in: 10.25, out: 11.25, speed: 2 });
    const tl = TL.wordsOnTimeline(words, v);
    expect(tl.map((w) => w.text)).toEqual(['So', 'this', 'changed', 'everything']);
    expect(tl[0]!.start).toBeCloseTo(5); // clipped to the in point
    expect(tl[1]!.start).toBeCloseTo(5 + 0.05 / 2);
    expect(tl[3]!.end).toBeCloseTo(5 + 1 / 2); // clipped to the out point
  });

  it('adds a caption clip on a caption track with clip-local word times', () => {
    const { project, clip: c } = TL.addCaptionClip(TL.newProject(), words, { presetId: 'karaoke' });
    expect(project.tracks.some((t) => t.kind === 'caption' && t.id === c.trackId)).toBe(true);
    expect(c.kind).toBe('caption');
    expect(c.start).toBeCloseTo(9.9);
    expect(c.caption!.words[0]!.start).toBeCloseTo(0.1);
    expect(c.caption!.style.id).toBe('karaoke');
    expect(TL.captionWordsOnTimeline(c)[0]!.start).toBeCloseTo(10);
  });

  it('edits words and switches presets through the captioner engine, keeping edits', () => {
    let { project, clip: c } = TL.addCaptionClip(TL.newProject(), words);
    const id = c.caption!.words[3]!.id;
    project = TL.editCaption(project, c.id, (cp) => ({ ...cp, transcript: { ...cp.transcript, words: cp.transcript.words.map((w) => (w.id === id ? { ...w, text: 'EVERYTHING!' } : w)) } }));
    project = TL.setCaptionPreset(project, c.id, 'story-glow');
    const after = project.clips.find((x) => x.id === c.id)!;
    expect(after.caption!.style.id).toBe('story-glow');
    expect(after.caption!.words[3]!.text).toBe('EVERYTHING!');
    expect(TL.captionGroups(after).length).toBeGreaterThan(0);
  });

  it('refuses an empty caption', () => {
    expect(() => TL.addCaptionClip(TL.newProject(), [])).toThrow();
  });

  it('never puts a transition on a caption clip', () => {
    const { clip: c, project } = TL.addCaptionClip(TL.newProject(), words);
    expect(TL.transitionWindow(project, { ...c, transition: { type: 'fade', duration: 1 } })).toBeNull();
  });
});

describe('green screen', () => {
  const key = (params: any) => keyOf([newEffect('key', { params })])!;
  it('removes the screen in light and shade, and keeps skin, white, black and grey', () => {
    for (const amount of [0.2, 0.4, 1]) {
      const k = key({ color: '#10ff09', amount });
      expect(keyAlpha(k, [0.06, 1, 0.04])).toBe(0);
      for (const c of [[0.8, 0.6, 0.5], [0.45, 0.3, 0.22], [1, 1, 1], [0, 0, 0], [0.5, 0.5, 0.5]]) expect(keyAlpha(k, c)).toBe(1);
    }
    expect(keyAlpha(key({ color: '#10ff09', amount: 0.6 }), [0.1, 0.75, 0.1])).toBe(0);
  });
  it('removes black by brightness, and does nothing when it is off', () => {
    const k = key({ color: '#000000', amount: 0.2 });
    expect(k.mode).toBe('rgb');
    expect(keyAlpha(k, [0.03, 0.03, 0.03])).toBe(0);
    expect(keyAlpha(k, [0.6, 0.5, 0.4])).toBe(1);
    expect(keyOf([newEffect('key', { on: false })])).toBe(null);
    expect(keyOf([newEffect('blur')])).toBe(null);
  });
});
