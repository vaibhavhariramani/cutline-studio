// Working on one timeline together: what an agent just changed lights up and the playhead goes there, and what the
// person changed since the agent last looked is told to the agent.
import * as TL from '@cutline/engine';
import { editor, clock } from './store.js';
import { seek } from './playback.js';

let seen = null; // the project as the agent last knew it
let timer = 0;

export function personChanges() {
  const { project, path } = editor.get();
  if (!seen || seen.path !== path || seen.project === project) return [];
  return TL.describeChanges(seen.project, project).map((c) => (c.what === 'removed' ? c.text : `${c.text} [${c.id}]`));
}
export const agentSaw = () => { const { project, path } = editor.get(); seen = { project, path }; };

export function showChanges(before, { follow = true } = {}) {
  const after = editor.get().project, list = TL.describeChanges(before, after);
  if (!list.length) return list;
  const here = list.filter((c) => c.what !== 'removed');
  editor.set({ flash: { ids: here.map((c) => c.id), at: Date.now() } });
  clearTimeout(timer);
  timer = setTimeout(() => editor.set({ flash: null }), 1800);
  const { t, playing } = clock.get(), at = here[0] || list[0];
  // go to the change, unless it is on screen already or the person is watching
  if (follow && !playing && !here.some((c) => c.start <= t && c.end > t)) seek(Math.min(at.start + Math.min(0.5, Math.max(0, at.end - at.start) / 2), Math.max(0, TL.projectDuration(after) - 0.05)));
  return list;
}

// ── pointing at things: what the next message to the assistant is about ──
const r = (x) => Math.round(x * 100) / 100;
export function pointAt(ref) {
  const refs = editor.get().refs || [];
  if (!refs.some((x) => x.text === ref.text)) editor.set({ refs: [...refs, { id: TL.uid('ref'), ...ref }] });
  editor.set({ chatOpen: true, askAt: Date.now() });
}
export const unpoint = (id) => editor.set({ refs: (editor.get().refs || []).filter((x) => x.id !== id) });
export const refTo = {
  clip(p, c) {
    const name = (c.kind === 'text' ? c.text.content.replace(/\*/g, '') : c.kind === 'caption' ? 'Captions' : c.label || TL.mediaOf(p, c.mediaId)?.name || c.kind).replace(/\s+/g, ' ').slice(0, 40);
    return { type: c.kind, label: name, text: `clip ${c.id} (${c.kind} "${name}"), ${r(c.start)} to ${r(TL.clipEnd(c))} s on track ${c.trackId}` };
  },
  media: (m) => ({ type: 'file', label: m.name, text: `file ${m.id} (${m.kind} "${m.name}"${m.duration && m.kind !== 'image' ? `, ${r(m.duration)} s` : ''})` }),
  track: (t) => ({ type: 'track', label: t.name, text: `track ${t.id} (${t.kind} "${t.name}")` }),
  moment: (t) => ({ type: 'moment', label: `at ${r(t)} s`, text: `the moment ${r(t)} s` }),
  stretch: (a, b) => ({ type: 'stretch', label: `${r(a)} to ${r(b)} s`, text: `the stretch from ${r(a)} to ${r(b)} s` }),
  area: (t, a, on) => ({ type: 'area', label: `spot at ${r(t)} s`, text: `the part of the picture at ${r(t)} s from ${Math.round(a.x * 100)}% to ${Math.round((a.x + a.w) * 100)}% across and ${Math.round(a.y * 100)}% to ${Math.round((a.y + a.h) * 100)}% down${on ? `, where clip ${on} is` : ''}` }),
  words: (list) => { const s = list.map((w) => w.text).join(' '); return { type: 'words', label: `"${s.length > 32 ? `${s.slice(0, 32)}…` : s}"`, text: `the words "${s.slice(0, 300)}" said from ${r(list[0].start)} to ${r(list.at(-1).end)} s` }; },
};
export const withRefs = (text, refs) => (refs?.length ? `${text}\n\nPointing at:\n${refs.map((x) => `- ${x.text}`).join('\n')}` : text);
