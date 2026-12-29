// Two small stores: the editor state (project, undo history, selection) and the playback clock,
// kept apart so the playhead can move sixty times a second without re-rendering the whole editor.
import { useSyncExternalStore } from 'react';

function createStore(initial) {
  let state = initial;
  const subs = new Set();
  const get = () => state;
  const set = (patch) => {
    const next = typeof patch === 'function' ? patch(state) : { ...state, ...patch };
    if (next === state) return;
    state = next;
    for (const fn of subs) fn(state);
  };
  const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };
  const use = (sel = (s) => s) => useSyncExternalStore(subscribe, () => sel(state));
  return { get, set, subscribe, use };
}

export const editor = createStore({
  project: null, path: null, past: [], future: [], selection: null, dirty: false,
  modal: null, busy: null, proxyQueue: null, toast: null, chatBusy: false,
  refs: [], steps: [], flash: null, stretch: null, ask: null, // see live.js and ChatPanel.jsx
  libOpen: true, inspOpen: true, chatOpen: true, snap: true,
});
export const clock = createStore({ t: 0, playing: false });

const LIMIT = 150;
// a change the person can undo
export function commit(project, { select } = {}) {
  const s = editor.get();
  if (!s.project || project === s.project) return;
  editor.set({ project, past: [...s.past.slice(-LIMIT + 1), s.project], future: [], dirty: true, ...(select !== undefined ? { selection: select } : {}) });
}
// a live change during a drag; finish it with commitFrom(snapshot)
export function preview(project) { editor.set({ project }); }
export function commitFrom(before) {
  const s = editor.get();
  if (!before || before === s.project) return;
  editor.set({ past: [...s.past.slice(-LIMIT + 1), before], future: [], dirty: true });
}
// a change that is not part of the edit (proxies arriving, chat history, view)
export function quiet(project) { editor.set({ project, dirty: true }); }

export function undo() {
  const s = editor.get();
  if (!s.past.length) return false;
  editor.set({ project: s.past[s.past.length - 1], past: s.past.slice(0, -1), future: [s.project, ...s.future], dirty: true });
  return true;
}
export function redo() {
  const s = editor.get();
  if (!s.future.length) return false;
  editor.set({ project: s.future[0], future: s.future.slice(1), past: [...s.past, s.project], dirty: true });
  return true;
}

export function toast(text, kind = 'info') {
  editor.set({ toast: { text, kind, at: Date.now() } });
  setTimeout(() => { if (editor.get().toast?.text === text) editor.set({ toast: null }); }, kind === 'error' ? 7000 : 3500);
}
