// A damaged sound file must not stop an export: what can be read is used, the rest is left out with a note.
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { exportProject } = require('../export.cjs');
const { ffmpeg } = require('../tools.cjs');

describe('damaged sound', () => {
  it('is mended or left out, in a full export and in a quick one', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cutline-sound-')), f = (n: string) => path.join(dir, n);
    try {
      spawnSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=440:d=3', '-c:a', 'libmp3lame', '-b:a', '128k', f('ok.mp3')]);
      const ok = fs.readFileSync(f('ok.mp3'));
      fs.writeFileSync(f('hurt.mp3'), Buffer.concat([ok.subarray(0, 20000), Buffer.from([255, 251, 146, 100]), Buffer.alloc(3000), ok.subarray(20000)]));
      fs.writeFileSync(f('gone.mp3'), Buffer.alloc(9000, 7));
      const clip = (id: string, start: number) => ({ id, trackId: 'a', kind: 'audio', mediaId: id, start, in: 0, out: 2, speed: 1, volume: 1, keyframes: {} });
      const project = {
        settings: { width: 64, height: 64, fps: 10, background: '#000000' }, tracks: [{ id: 'a', kind: 'audio' }],
        media: ['hurt', 'gone'].map((id) => ({ id, path: f(`${id}.mp3`), kind: 'audio', duration: 3, hasAudio: true })), clips: [clip('hurt', 0), clip('gone', 2)]
      };
      for (const draft of [false, true]) {
        const r = await exportProject({ project, textImages: {}, out: f('out.mp4'), opts: { draft } });
        expect(r.warnings).toEqual(['The sound of "gone.mp3" could not be read and was left out.']);
        const loud = (at: number) => Number(/mean_volume: (\S+)/.exec(spawnSync(ffmpeg, ['-ss', String(at), '-t', '0.4', '-i', f('out.mp4'), '-vn', '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr)![1]);
        expect(loud(1.5)).toBeGreaterThan(-40); // after the damaged part
        expect(loud(3)).toBeLessThan(-80);
      }
      expect(fs.readdirSync(dir).filter((x) => x.startsWith('.cutline-export-'))).toEqual([]);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }, 60000);
});
