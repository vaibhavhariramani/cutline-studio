// Project file upgrades. Every file written by an older Cutline opens in this one: `migrate` brings it to
// VERSION step by step and never drops data it does not understand.
import { VERSION, type Project } from './timeline';

type Step = (p: any) => any;

const STEPS: Record<number, Step> = {
  // 1 → 2: caption tracks and clips exist, and media may carry a path relative to the project file.
  // Nothing in a version 1 file changes meaning, so the upgrade only fills defaults.
  1: (p) => ({
    ...p,
    version: 2,
    tracks: (p.tracks || []).map((t: any) => ({ ...t })),
    media: (p.media || []).map((m: any) => ({ ...m })),
    chat: p.chat || [],
    agentMessages: p.agentMessages || [],
    view: p.view || { pxPerSec: 60, playhead: 0 },
  }),
};

export class NewerProjectError extends Error {
  constructor(public fileVersion: number) {
    super(`This project was saved by a newer Cutline Studio (format ${fileVersion}). Update the app to open it.`);
  }
}

export function migrate(input: unknown): Project {
  if (!input || typeof input !== 'object') throw new Error('Not a Cutline project');
  let p: any = input;
  let v = Number(p.version ?? 1);
  if (!Number.isFinite(v) || v < 1) v = 1;
  if (v > VERSION) throw new NewerProjectError(v);
  while (v < VERSION) {
    const step = STEPS[v];
    if (!step) throw new Error(`No upgrade from project format ${v}`);
    p = step(p);
    v = p.version;
  }
  if (!Array.isArray(p.tracks) || !Array.isArray(p.clips) || !Array.isArray(p.media) || !p.settings) throw new Error('Not a Cutline project: missing tracks, clips, media or settings');
  return p as Project;
}
