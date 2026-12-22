// Listening to files, still frames, and the exported picture: real ffmpeg on small generated files.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { ffmpeg } = require('../tools.cjs');
const analyze = require('../analyze.cjs');
const { exportProject, opacityFilter } = require('../export.cjs');

let dir: string;
const f = (n: string) => path.join(dir, n);
const ff = (...args: string[]) => { const r = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); };
// the colour of one pixel of a video at a time
function pixel(file: string, t: number, x: number, y: number) {
  const r = spawnSync(ffmpeg, ['-loglevel', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `crop=2:2:${x}:${y},format=rgb24`, '-f', 'rawvideo', '-']);
  return [...r.stdout.subarray(0, 3)];
}
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cutline-media-'));
  // a tone from 1 to 2 s and 3.5 to 5 s, silence between
  ff('-f', 'lavfi', '-i', "aevalsrc='0.5*sin(2*PI*440*t)*(between(t,1,2)+between(t,3.5,5))':d=6:s=44100", f('talk.wav'));
  // clicks at 125 bpm
  ff('-f', 'lavfi', '-i', "aevalsrc='0.8*sin(2*PI*90*t)*exp(-30*mod(t,0.48))':d=16:s=44100", f('song.wav'));
  // red on the left, blue on the right
  ff('-f', 'lavfi', '-i', 'color=red:s=160x180:r=30:d=4', '-f', 'lavfi', '-i', 'color=blue:s=160x180:r=30:d=4', '-filter_complex', 'hstack', '-pix_fmt', 'yuv444p', '-c:v', 'libx264', '-qp', '1', f('halves.mp4'));
}, 60000);
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('listening', () => {
  it('finds silences in file time, also at the edges of the part listened to', async () => {
    const near = (a: Array<{ start: number; end: number }>) => a.map((r) => [Math.round(r.start * 10) / 10, Math.round(r.end * 10) / 10]);
    expect(near(await analyze.silences(f('talk.wav'), { from: 0, to: 6 }))).toEqual([[0, 1], [2, 3.5], [5, 6]]);
    expect(near(await analyze.silences(f('talk.wav'), { from: 1.5, to: 3 }))).toEqual([[2, 3]]);
  });
  it('finds the tempo and the beats, and none in silence', async () => {
    const { bpm, beats } = await analyze.beats(f('song.wav'));
    expect(bpm).toBeGreaterThan(123);
    expect(bpm).toBeLessThan(127);
    expect(beats.length).toBeGreaterThan(28);
    for (const b of beats.slice(2, -2)) { const off = b % 0.48; expect(Math.min(off, 0.48 - off)).toBeLessThan(0.05); }
    expect(analyze.findBeats(new Float32Array(11025 * 5)).beats).toEqual([]);
  });
  it('saves a still, also for the very last frame', async () => {
    await analyze.still(f('halves.mp4'), 4, f('still.png'));
    expect(fs.statSync(f('still.png')).size).toBeGreaterThan(100);
  });
});

describe('export', () => {
  const base = { speed: 1, volume: 1, opacity: 1, transform: { x: 0, y: 0, scale: 1, rotation: 0 }, keyframes: {}, fadeIn: 0, fadeOut: 0 };
  const go = async (clip: object, name: string) => {
    const project = {
      name, settings: { width: 320, height: 180, fps: 30, background: '#000000' }, luts: [],
      media: [{ id: 'm', kind: 'video', path: f('halves.mp4'), name: 'halves', duration: 4, width: 320, height: 180, hasAudio: false }],
      tracks: [{ id: 'v', kind: 'video', name: 'V' }], clips: [{ ...base, id: 'c', trackId: 'v', kind: 'video', mediaId: 'm', start: 0, in: 0, out: 3, ...clip }],
    };
    await exportProject({ project, projectPath: f(`${name}.cutline`), texts: {}, luts: { tables: {}, of: {} }, plan: { windows: [], fx: {} }, out: f(`${name}.mp4`), opts: { width: 320, height: 180, quality: 'high' } });
    return f(`${name}.mp4`);
  };
  it('mirrors a clip', async () => {
    const out = await go({ flip: { h: true } }, 'flip');
    expect(pixel(out, 1, 40, 90)[2]).toBeGreaterThan(200); // blue is now on the left
    expect(pixel(out, 1, 280, 90)[0]).toBeGreaterThan(200);
  });
  it('follows opacity keyframes, linear and held', async () => {
    const out = await go({ start: 0.5, keyframes: { opacity: [{ t: 0, v: 0, ease: 'linear' }, { t: 1, v: 1, ease: 'hold' }, { t: 2, v: 0.25, ease: 'linear' }] } }, 'opacity');
    const red = (t: number) => pixel(out, t, 40, 90)[0];
    expect(red(0.55)).toBeLessThan(40);
    expect(Math.abs(red(1) - 127)).toBeLessThan(16);
    expect(red(2)).toBeGreaterThan(235);
    expect(Math.abs(red(3) - 64)).toBeLessThan(14);
  });
  it('carries fades across the ten-second pieces a long export is made in', async () => {
    const out = await go({ start: 7.5, speed: 1, out: 4, fadeIn: 1, fadeOut: 3 }, 'fade'); // the fade-out runs from 8.5 to 11.5 s
    const red = (t: number) => pixel(out, t, 40, 90)[0];
    expect(red(8.45)).toBeGreaterThan(225);
    expect(Math.abs(red(10) - 127)).toBeLessThan(18);
    expect(Math.abs(red(10.75) - 64)).toBeLessThan(14);
  });
  it('uses no filter for an opaque clip and a constant one without keyframes', () => {
    expect(opacityFilter({ opacity: 1 }, 0, 0, 1, 30)).toBe('');
    expect(opacityFilter({ opacity: 0.5 }, 0, 0, 1, 30)).toBe('colorchannelmixer=aa=0.5000');
  });
});
