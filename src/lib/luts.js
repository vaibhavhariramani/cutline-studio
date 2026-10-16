// User LUT files (.cube), read once through the main process and kept in memory.
import { parseCube, buildLut, colourKey, lutIdsOf } from '../shared/effects.js';

const api = window.cutline;
const data = {}; // lut id -> { size, data }
const loading = new Map();
const subs = new Set();
export const onLutLoaded = (fn) => { subs.add(fn); return () => subs.delete(fn); };

export function ensureLuts(project, ids) {
  for (const id of ids) {
    if (data[id] || loading.has(id)) continue;
    const L = project.luts?.find((l) => l.id === id);
    if (!L) continue;
    loading.set(id, api.luts.read(L.path).then((text) => { data[id] = parseCube(text); subs.forEach((f) => f()); })
      .catch((e) => console.warn(`LUT ${L.name}: ${e.message}`)));
  }
}
export const lutData = () => data;
export async function loadLut(project, id) {
  ensureLuts(project, [id]);
  await loading.get(id);
  return data[id];
}

// a table at least as fine as the LUT files it uses (33 to 65 points per side)
const gridFor = (ids) => Math.min(65, Math.max(33, ...ids.map((id) => data[id]?.size || 0)));

// the key and builder of a clip's colour LUT (the key changes once its LUT files have loaded)
export function lutSpec(project, effects) {
  const key = colourKey(effects);
  if (key === '[]') return null;
  const ids = lutIdsOf(effects);
  if (ids.length) ensureLuts(project, ids);
  return { key: `${key}|${ids.map((id) => (data[id] ? 1 : 0)).join('')}`, build: () => buildLut(effects, data, gridFor(ids)) };
}
// for the exporter: the same table as text, or null
export async function lutTable(project, effects) {
  const ids = lutIdsOf(effects);
  for (const id of ids) await loadLut(project, id);
  return buildLut(effects, data, gridFor(ids));
}
