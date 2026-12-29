// Light or dark interface: a choice kept on this computer. Without one the editor is dark, as it always was.
const KEY = 'cutline-theme';
const system = window.matchMedia('(prefers-color-scheme: light)');
export const getTheme = () => { try { return localStorage.getItem(KEY) || 'dark'; } catch { return 'dark'; } };
const paint = () => { const t = getTheme(); const on = t === 'system' ? (system.matches ? 'light' : 'dark') : t; document.documentElement.dataset.theme = on; window.cutline?.titlebar?.(on === 'light' ? { color: '#eeeeee', symbolColor: '#1c1c1c' } : { color: '#202020', symbolColor: '#f0f0f0' }); };
export function setTheme(t) { try { localStorage.setItem(KEY, t); } catch { /* the choice lasts until the window closes */ } paint(); }
export function applyTheme() { paint(); system.addEventListener('change', paint); return () => system.removeEventListener('change', paint); }
