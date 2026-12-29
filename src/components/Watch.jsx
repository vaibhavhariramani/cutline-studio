// A project's picture on the home page, with a button that plays it right there. The first time, a small video of the
// project is made (drawn by the same code as an export) and kept; after that it plays at once until the project changes.
import { useEffect, useRef, useState } from 'react';
import * as TL from '@cutline/engine';
import { textBitmaps, exportLuts, exportPlan } from '../actions.js';
import { captionLayers } from '../lib/captions.js';
import Icon from './Icon.jsx';

const api = window.cutline;
const clean = (e) => String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const SHORT = 540; // the short side of the small video: sharp on a card, fine on a full screen
// captions take the first tenth, the sound a little more, the picture the rest
const partOf = ({ stage, fraction }) => (/^Rendering/.test(stage) ? 0.15 + 0.84 * fraction : /^Joining/.test(stage) ? 0.99 : /^Mixing/.test(stage) ? 0.1 + 0.05 * fraction : 0.15);
let stopLast = () => {}; // one at a time

async function watchable(path, onStage, live) {
  const r = await api.watch.open(path);
  if (r.file || !live()) return r;
  const project = TL.migrate(r.project), { width: W, height: H, fps } = project.settings;
  if (!(TL.projectDuration(project) > 0)) throw new Error('This project is empty.');
  const k = Math.min(1, SHORT / Math.min(W, H)), width = Math.round((W * k) / 2) * 2, height = Math.round((H * k) / 2) * 2, opts = { width, height, fps: Math.min(30, fps) };
  const captions = project.tracks.some((x) => x.kind === 'caption') ? await captionLayers(project, { ...opts, onProgress: (f) => onStage(f * 0.1) }) : null;
  const job = { projectPath: path, project, texts: await textBitmaps(project), luts: await exportLuts(project), plan: exportPlan(project), captions: captions?.layers.length ? captions : null, opts };
  return live() ? api.watch.make(job) : { cancelled: true };
}

export default function Watch({ path, picture, label, onOpen, name, ratio, auto }) {
  const [state, setState] = useState(null); // null, { busy }, { file, missing } or { error }
  const run = useRef(0), stop = useRef(null);
  stop.current ??= () => { if (run.current && run.current > 0) { run.current = -Math.abs(run.current); api.watch.cancel(); } setState(null); };
  useEffect(() => api.on('watch:progress', (p) => { if (p.path === path) setState((s) => (s?.busy !== undefined ? { busy: Math.max(s.busy, partOf(p)) } : s)); }), [path]);
  useEffect(() => () => stop.current(), [path]);

  async function play() {
    if (stopLast !== stop.current) stopLast();
    stopLast = stop.current;
    const mine = run.current = Math.abs(run.current) + 1, live = () => run.current === mine;
    setState({ busy: 0 });
    try {
      const r = await watchable(path, (f) => live() && setState({ busy: f }), live);
      if (live()) setState(r.file ? r : null);
    } catch (e) { if (live()) setState({ error: /ffmpeg failed/.test(e.message) ? 'This project could not be played. Open it to see its clips.' : clean(e), detail: clean(e) }); }
  }
  useEffect(() => { if (auto) play(); }, [auto, path]);

  return (
    <div className="watch" style={{ aspectRatio: ratio || '9 / 16' }}>
      {state?.file ? (
        <>
          <video src={api.media.url(state.file)} poster={picture || undefined} controls autoPlay playsInline aria-label={`${name}, playing`} />
          <button className="watch-x" title="Stop" aria-label="Stop" onClick={() => stop.current()}><Icon name="close" size={14} /></button>
          {state.missing > 0 && <span className="watch-note">{state.missing} missing file{state.missing > 1 ? 's' : ''} left out</span>}
        </>
      ) : (
        <>
          <button className="watch-open" onClick={onOpen} disabled={!onOpen} aria-label={`Open ${name}`}>{picture ? <img src={picture} alt="" loading="lazy" /> : <span>{label}</span>}</button>
          {state?.error && <span className="watch-note" role="alert" title={state.detail}>{state.error}</span>}
          {state?.busy !== undefined
            ? <button className="watch-play busy" style={{ '--p': `${Math.round(state.busy * 100)}%` }} title="Getting it ready to play. Click to stop" aria-label={`Getting ${name} ready, ${Math.round(state.busy * 100)}%. Stop`} onClick={() => stop.current()}><span>{Math.round(state.busy * 100)}%</span></button>
            : path && <button className="watch-play" title="Play" aria-label={`Play ${name}`} onClick={play}><Icon name="play" size={20} /></button>}
        </>
      )}
    </div>
  );
}
