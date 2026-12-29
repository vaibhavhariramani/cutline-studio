// Motion graphics: titles, name cards, counters and more, each a small web page drawn to a transparent clip.
// The library shows them moving; the Inspector changes their words, colours and code.
import { useEffect, useRef, useState } from 'react';
import { editor, toast } from '../store.js';
import * as TL from '@cutline/engine';
import { makeMotion, editMotion } from '../actions.js';
import { MOTION_TEMPLATES } from '../lib/motionTemplates.js';
import { errText, short } from '../lib/format.js';
import Icon from './Icon.jsx';

const api = window.cutline;
export function useMotionProgress(on) {
  const [f, setF] = useState(null);
  useEffect(() => { if (!on) { setF(null); return; } return api.on('motion:progress', (p) => setF(p.fraction)); }, [on]);
  return f;
}
// the page itself, playing in a sandboxed frame of its own (public/motion-preview.html): it cannot reach the editor
export function MotionPreview({ html, values, width, height, duration }) {
  const ref = useRef(null), [ready, setReady] = useState(0), [near, setNear] = useState(false);
  const key = JSON.stringify(values);
  useEffect(() => { const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) setNear(true); }); io.observe(ref.current); return () => io.disconnect(); }, []);
  const frame = useRef(null);
  useEffect(() => { const on = (e) => { if (e.data === 'motion-preview-ready' && e.source === frame.current?.contentWindow) setReady((n) => n + 1); }; window.addEventListener('message', on); return () => window.removeEventListener('message', on); }, []);
  useEffect(() => {
    if (!ready) return;
    let dead = false;
    (async () => {
      let page;
      try { page = TL.fillMotion(html, values); } catch { return; } // half-typed code: the last good picture goes
      const fonts = await api.motion.fonts(html).catch(() => '');
      if (dead) return;
      const head = `<style>${fonts}html,body{margin:0;width:100vw;height:100vh;overflow:hidden}</style>`;
      const loop = `<script>(()=>{const d=${(Number(duration) || 3) + 0.8}*1000,s=new Set(),t0=performance.now();setInterval(()=>{const t=(performance.now()-t0)%d;for(const a of document.getAnimations())s.add(a);for(const a of s){try{a.pause();a.currentTime=t}catch{}}try{window.frame&&window.frame(t/1000)}catch{}},40)})()</script>`;
      frame.current?.contentWindow?.postMessage({ html: `<!doctype html>${head}${page.replace(/<!doctype[^>]*>/i, '')}${loop}` }, '*');
    })();
    return () => { dead = true; };
  }, [ready]);
  // a change needs a fresh frame; typing waits for a pause
  const [run, setRun] = useState(0), first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } const id = setTimeout(() => setRun((n) => n + 1), 350); return () => clearTimeout(id); }, [html, key, duration]);
  return <div className="motion-view" ref={ref} style={{ aspectRatio: `${width}/${height}` }}>{near && <iframe key={run} ref={frame} title="Preview" sandbox="allow-scripts" src="./motion-preview.html" tabIndex={-1} />}</div>;
}

export default function MotionPanel() {
  const s = editor.use((x) => x.project.settings);
  const [busy, setBusy] = useState(null);
  const f = useMotionProgress(busy);
  const add = async (t) => {
    if (busy) return;
    setBusy(t.id);
    try { await makeMotion({ template: t.id, name: t.name }); editor.set({ inspOpen: true }); toast(`${t.name} added at the playhead. Change its words in the Inspector.`); } catch (e) { toast(errText(e), 'error'); }
    setBusy(null);
  };
  return (
    <div className="lib-body motion-list">
      <p className="dim small">Animated graphics with a clear background. Pick one, or ask the assistant to make any other.</p>
      {MOTION_TEMPLATES.map((t) => (
        <button key={t.id} className="motion-card" disabled={Boolean(busy)} onClick={() => add(t)}>
          <MotionPreview html={t.html} width={s.width} height={s.height > s.width ? s.width : s.height} duration={t.duration} />
          <span><b>{t.name}</b><small>{busy === t.id ? `Drawing ${Math.round((f || 0) * 100)}%` : `${t.about} · ${short(t.duration)}`}</small></span>
        </button>
      ))}
    </div>
  );
}

export function MotionFields({ clip, media }) {
  const motion = media.motion, first = () => ({ values: { ...motion.values }, html: motion.html, duration: motion.duration });
  const [draft, setDraft] = useState(first);
  const [code, setCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const f = useMotionProgress(busy);
  useEffect(() => { setDraft(first()); }, [media.id]);
  let fields = [], wrong = null;
  try { fields = TL.motionFields(draft.html); TL.fillMotion(draft.html, draft.values); } catch (e) { wrong = e.message; }
  const same = draft.html === motion.html && draft.duration === motion.duration && fields.every((x) => (draft.values[x.name] ?? x.value) === (motion.values?.[x.name] ?? x.value));
  const set = (k, v) => setDraft((d) => ({ ...d, values: { ...d.values, [k]: v } }));
  const apply = async () => {
    setBusy(true);
    try { const r = await editMotion(clip.id, draft); if (r.problems?.length) toast(`Drawn, but the page reported: ${r.problems[0]}`, 'error'); } catch (e) { toast(errText(e), 'error'); }
    setBusy(false);
  };
  return (
    <section className="motion-fields" onKeyDown={(e) => e.stopPropagation()}>
      <h4>Motion graphic</h4>
      <MotionPreview html={draft.html} values={draft.values} width={motion.width} height={motion.height} duration={draft.duration} />
      {fields.map((x) => {
        const v = draft.values[x.name] ?? x.value;
        return (
          <label key={x.name} className={x.type === 'text' ? 'tall' : ''}><span>{x.label}</span>
            {x.type === 'color' ? <input type="color" value={v} onChange={(e) => set(x.name, e.target.value)} /> : x.type === 'number' ? <input type="number" min={x.min} max={x.max} step={x.step ?? 'any'} value={v} onChange={(e) => set(x.name, e.target.value === '' ? '' : Number(e.target.value))} />
              : x.type === 'choice' ? <select value={v} onChange={(e) => set(x.name, e.target.value)}>{(x.options || []).map((o) => <option key={o}>{o}</option>)}</select> : <textarea rows={String(v).includes('\n') ? 3 : 1} value={v} onChange={(e) => set(x.name, e.target.value)} />}
          </label>
        );
      })}
      <label><span>Length</span><input type="number" min="0.2" max="60" step="0.1" value={draft.duration} onChange={(e) => setDraft((d) => ({ ...d, duration: Number(e.target.value) }))} /></label>
      <button className="link" aria-expanded={code} onClick={() => setCode(!code)}><Icon name={code ? 'chevron' : 'right'} size={13} /> Page code (HTML and CSS)</button>
      {code && <textarea className="code" rows={14} spellCheck={false} aria-label="Page code" value={draft.html} onChange={(e) => setDraft((d) => ({ ...d, html: e.target.value }))} />}
      {wrong && <p className="error-text small">{wrong}</p>}
      <div className="row-btns"><button className="primary" disabled={same || busy || Boolean(wrong) || !(draft.duration > 0)} onClick={apply}>{busy ? `Drawing ${Math.round((f || 0) * 100)}%` : 'Update on the timeline'}</button>{!same && !busy && <button onClick={() => setDraft(first())}>Reset</button>}</div>
    </section>
  );
}
