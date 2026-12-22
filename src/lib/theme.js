// Light or dark interface: a choice kept on this computer. Without one the editor is dark, as it always was.
const KEY = 'cutline-theme';
const system = window.matchMedia('(prefers-color-scheme: light)');
export const getTheme = () => { try { return localStorage.getItem(KEY) || 'dark'; } catch { return 'dark'; } };
const paint = () => { const t = getTheme(); document.documentElement.dataset.theme = t === 'system' ? (system.matches ? 'light' : 'dark') : t; };
export function setTheme(t) { try { localStorage.setItem(KEY, t); } catch { /* the choice lasts until the window closes */ } paint(); }
export function applyTheme() { paint(); system.addEventListener('change', paint); return () => system.removeEventListener('change', paint); }
