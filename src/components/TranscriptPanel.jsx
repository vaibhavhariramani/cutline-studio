// Editing by the words: every word that is said, in order. Click one to go there, drag over some and press Delete
// to cut that part of the video, or take out the fillers and the long pauses in one go.
import { useEffect, useMemo, useRef, useState } from 'react';
import { editor, clock, toast } from '../store.js';
import * as TL from '@cutline/engine';
import { cutTimes } from '../actions.js';
import { pointAt, refTo } from '../live.js';
import { pause, seek } from '../playback.js';
import { errText, short } from '../lib/format.js';
import Icon from './Icon.jsx';

export default function TranscriptPanel() {
  const project = editor.use((s) => s.project);
  const words = useMemo(() => TL.transcript(project), [project.clips, project.tracks]);
  const [min, setMin] = useState(0.6);
  const [sel, setSel] = useState(null); // [from, to] as positions in the list
  const drag = useRef(null), body = useRef(null);
  const pauses = useMemo(() => TL.wordPauses(words, { min }), [words, min]);
  const fillers = words.filter((w) => w.filler);
  const now = clock.use((s) => { let lo = 0, hi = words.length; while (lo < hi) { const m = (lo + hi) >> 1; if (words[m].start <= s.t + 0.02) lo = m + 1; else hi = m; } return lo - 1; });
  useEffect(() => { setSel(null); }, [words]);
  useEffect(() => { if (clock.get().playing) body.current?.querySelector('.said.now')?.scrollIntoView({ block: 'nearest' }); }, [now]);
  useEffect(() => { const up = () => { drag.current = null; }; window.addEventListener('pointerup', up); return () => window.removeEventListener('pointerup', up); }, []);

  const [a, b] = sel ? [Math.min(...sel), Math.max(...sel)] : [-1, -2];
  const picked = words.slice(Math.max(0, a), b + 1);
  const cut = (ranges, what) => { try { const r = cutTimes(ranges); toast(`${what}: ${r.seconds.toFixed(1)} s shorter. Ctrl+Z brings it back.`); } catch (e) { toast(errText(e), 'error'); } };
  const cutPicked = () => cut(TL.wordRanges(words, picked.map((w) => w.key)), `${picked.length} word${picked.length === 1 ? '' : 's'} cut`);
  const onKey = (e) => {
    if ((e.key === 'Delete' || e.key === 'Backspace') && picked.length) { e.preventDefault(); e.stopPropagation(); cutPicked(); }
    else if (e.key === 'Escape') setSel(null);
    else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault(); e.stopPropagation();
      const at = Math.max(0, Math.min(words.length - 1, (sel ? sel[1] : now) + (e.key === 'ArrowRight' ? 1 : -1)));
      setSel([e.shiftKey && sel ? sel[0] : at, at]); pause(); seek(words[at].start + 0.02);
    }
  };
  if (!words.length) return (
    <div className="lib-body empty-pane"><Icon name="transcript" size={26} /><b>No words yet</b><p>Caption the speech first. Then every word appears here, and deleting a word cuts the video.</p>
      <button className="primary" onClick={() => editor.set({ libTab: 'captions' })}>Make captions</button></div>
  );
  // a new paragraph after a clear pause, so an hour of speech can be read
  const paras = [];
  words.forEach((w, i) => { if (!i || w.start - words[i - 1].end > 0.9 || paras.at(-1).length > 60) paras.push([]); paras.at(-1).push(i); });
  return (
    <div className="lib-body transcript">
      <div className="tr-tools">
        <div className="tr-row"><span>Pauses over</span><select aria-label="Pause length" value={min} onChange={(e) => setMin(Number(e.target.value))}>{[0.4, 0.6, 0.8, 1, 1.5, 2].map((v) => <option key={v} value={v}>{v} s</option>)}</select><span className="grow" /><button disabled={!pauses.length} onClick={() => cut(pauses, `${pauses.length} pauses cut`)}>Cut {pauses.length}</button></div>
        <div className="tr-row"><span>Filler sounds (um, uh)</span><span className="grow" /><button disabled={!fillers.length} onClick={() => cut(TL.wordRanges(words, fillers.map((w) => w.key)), `${fillers.length} fillers cut`)}>Cut {fillers.length}</button></div>
      </div>
      <div className="tr-words" ref={body} tabIndex={0} role="textbox" aria-multiline aria-readonly aria-label="Transcript: select words and press Delete to cut them" onKeyDown={onKey}>
        {paras.map((list) => (
          <p key={words[list[0]].key}>
            <button className="tr-time" tabIndex={-1} onClick={() => { pause(); seek(words[list[0]].start); }}>{short(words[list[0]].start)}</button>
            {list.map((i) => {
              const w = words[i];
              return <span key={w.key} className={`said${i === now ? ' now' : ''}${i >= a && i <= b ? ' sel' : ''}${w.filler ? ' filler' : ''}`}
                onPointerDown={(e) => { if (e.button) return; const from = e.shiftKey && sel ? sel[0] : i; drag.current = from; setSel([from, i]); pause(); seek(w.start + 0.02); }}
                onPointerEnter={() => { if (drag.current !== null) setSel([drag.current, i]); }}>{w.text} </span>;
            })}
          </p>
        ))}
      </div>
      {picked.length > 0 && <div className="tr-bar"><span className="grow">{picked.length} word{picked.length === 1 ? '' : 's'}</span><button onClick={() => pointAt(refTo.words(picked))}><Icon name="sparkle" size={14} /> Ask</button><button className="primary" onClick={cutPicked}><Icon name="cut" size={14} /> Cut</button></div>}
    </div>
  );
}
