// Inspector for a caption clip: the words (click to jump, double-click to edit), keywords and emojis, where
// captions break, the style, and subtitle files. All edits go through the caption engine and are undoable.
import { useEffect, useMemo, useState } from 'react';
import { editor, clock, commit, toast } from '../store.js';
import * as TL from '@cutline/engine';
import {
  getGroups, shownHeroes, setWordText, toggleEmphasis, splitGroupAt, mergeGroupWithPrevious, deleteWord, setEmoji,
  applyAutoEmojis, clearEmojis, convertScript, resetToAutoGrouping, toSRT, toVTT, toASS, stack,
} from '@captioner/core';
import { seek } from '../playback.js';
import { PresetGrid } from './CaptionsPanel.jsx';

const api = window.cutline;
const FONTS = ['Inter', 'Montserrat', 'Poppins', 'Anton', 'Playfair Display', 'Instrument Serif', 'Noto Sans Devanagari'];
const firstFamily = (s) => String(s || '').split(',')[0].replace(/"/g, '').trim();

export default function CaptionInspector({ clip: c }) {
  const project = editor.use((s) => s.project);
  const t = clock.use((s) => s.t);
  const [wordId, setWordId] = useState(null);
  const [editing, setEditing] = useState(null);
  const [showStyles, setShowStyles] = useState(false);
  const cd = c.caption;
  const cp = useMemo(() => TL.asCaptionProject(c, project), [c, project]);
  const groups = useMemo(() => getGroups(cp), [cp]);
  const heroes = useMemo(() => shownHeroes(cp), [cp]);
  const byId = useMemo(() => new Map(cd.words.map((w) => [w.id, w])), [cd.words]);
  const local = t - c.start;
  useEffect(() => { if (wordId && !byId.has(wordId)) setWordId(null); }, [byId, wordId]);

  const edit = (fn) => commit(TL.editCaption(project, c.id, fn));
  const setStyle = (fn) => edit((p) => {
    const s = structuredClone(p.style);
    fn(s);
    return { ...p, style: { ...s, id: s.id.endsWith('-custom') ? s.id : `${s.id}-custom`, name: s.name.endsWith('(custom)') ? s.name : `${s.name} (custom)` } };
  });
  const sel = wordId ? byId.get(wordId) : null;
  const hasDeva = cd.words.some((w) => /[ऀ-ॿ]/.test(w.text));
  const hasRoman = cd.words.some((w) => w.originalText && /[ऀ-ॿ]/.test(w.originalText) && !/[ऀ-ॿ]/.test(w.text));

  async function saveSubs(ext) {
    const sp = TL.subtitleProject(c, project);
    const text = ext === 'srt' ? toSRT(sp) : ext === 'vtt' ? toVTT(sp) : toASS(sp, { width: project.settings.width, height: project.settings.height });
    const f = await api.captions.saveSubtitles(project.name, ext, text);
    if (f) toast(`Saved ${f.split(/[\\/]/).pop()}`);
  }

  const st = cd.style;
  return (
    <div className="inspector cap-inspector">
      <h4>Captions <span className="dim small">· {cd.words.length} words · {cd.language}</span></h4>

      <div className="cap-style-head">
        <span>Style: <b>{st.name}</b></span>
        <button className="tiny" onClick={() => setShowStyles((v) => !v)}>{showStyles ? 'Hide styles' : 'Change'}</button>
      </div>
      {showStyles && <PresetGrid value={st.id.replace(/-custom$/, '')} onPick={(id) => commit(TL.setCaptionPreset(project, c.id, id))} />}

      <div className="cap-words" onKeyDown={(e) => e.stopPropagation()}>
        {groups.map((g, gi) => (
          <div key={g.id} className={`cap-line${local >= g.start && local < g.end + 0.2 ? ' now' : ''}`}>
            <span className="cap-time" onClick={() => seek(c.start + g.start)}>{(c.start + g.start).toFixed(1)}s</span>
            {gi > 0 && <button className="tiny ghost" title="Join with the caption before" onClick={() => edit((p) => mergeGroupWithPrevious(p, g.id))}>↑</button>}
            {g.wordIds.map((id) => {
              const w = byId.get(id);
              if (!w) return null;
              if (editing === id) {
                return <input key={id} autoFocus className="cap-word-input" defaultValue={w.text}
                  onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== w.text) edit((p) => setWordText(p, id, v)); setEditing(null); }}
                  onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setEditing(null); }} />;
              }
              const on = local >= w.start && local < w.end;
              return (
                <span key={id} className={`cap-word${id === wordId ? ' sel' : ''}${on ? ' on' : ''}${heroes.has(id) ? ' hero' : ''}${w.confidence != null && w.confidence < 0.5 ? ' low' : ''}`}
                  title={`${(c.start + w.start).toFixed(2)}s${w.confidence != null ? ` · ${Math.round(w.confidence * 100)}% sure` : ''}`}
                  onClick={() => { setWordId(id); seek(c.start + w.start + Math.min(0.25, (w.end - w.start) * 0.6)); }}
                  onDoubleClick={() => setEditing(id)}>
                  {w.text}{w.emoji ? ` ${w.emoji}` : ''}
                </span>
              );
            })}
          </div>
        ))}
      </div>
      <p className="dim small">Click a word to jump to it, double-click to fix it. Orange words are ones the engine was unsure of.</p>

      {sel && (
        <div className="cap-word-tools">
          <b>“{sel.text}”</b>
          <button onClick={() => edit((p) => toggleEmphasis(p, sel.id))} title="Keywords get the style's highlight (big, glowing or coloured)">{heroes.has(sel.id) ? '★ Keyword' : '☆ Make keyword'}</button>
          <button onClick={() => edit((p) => splitGroupAt(p, sel.id))} disabled={groups.some((g) => g.wordIds[0] === sel.id)}>Start new caption here</button>
          <label className="cap-emoji">Emoji <input value={sel.emoji || ''} placeholder="none" onChange={(e) => edit((p) => setEmoji(p, sel.id, e.target.value.trim() || undefined))} onKeyDown={(e) => e.stopPropagation()} /></label>
          <button onClick={() => { edit((p) => deleteWord(p, sel.id)); setWordId(null); }}>Delete word</button>
        </div>
      )}

      <div className="cap-row">
        <button onClick={() => edit(cd.words.some((w) => w.emoji) ? clearEmojis : applyAutoEmojis)}>{cd.words.some((w) => w.emoji) ? 'Remove emojis' : 'Add emojis'}</button>
        {cd.grouping.mode === 'manual' && <button onClick={() => edit(resetToAutoGrouping)}>Regroup automatically</button>}
        {(hasDeva || hasRoman) && <button onClick={() => edit((p) => ({ ...p, transcript: convertScript(p.transcript, hasDeva ? 'roman' : 'original') }))}>{hasDeva ? 'Write in Roman (Hinglish)' : 'Back to Devanagari'}</button>}
      </div>

      <h5>Look</h5>
      <label>Font<select value={firstFamily(st.font.family)} onChange={(e) => setStyle((s) => { s.font.family = stack(e.target.value); })}>{FONTS.map((f) => <option key={f}>{f}</option>)}</select></label>
      <label>Size<input type="range" min="0.015" max="0.14" step="0.001" value={st.font.size} onChange={(e) => setStyle((s) => { s.font.size = Number(e.target.value); })} /></label>
      <label>Height on screen<input type="range" min="0.05" max="0.95" step="0.005" value={st.layout.y} onChange={(e) => setStyle((s) => { s.layout.y = Number(e.target.value); })} /></label>
      <label>Words per caption<input type="range" min="1" max="12" step="1" value={st.layout.maxWords} onChange={(e) => setStyle((s) => { s.layout.maxWords = Number(e.target.value); })} /> <span className="small">{st.layout.maxWords}</span></label>
      <label>Text colour<input type="color" value={st.colors.text.slice(0, 7)} onChange={(e) => setStyle((s) => { s.colors.text = e.target.value; })} /></label>
      <label>Highlight<input type="color" value={st.colors.active.slice(0, 7)} onChange={(e) => setStyle((s) => { s.colors.active = e.target.value; })} /></label>
      {st.hero && <label>Keyword colour<input type="color" value={(st.hero.colors[0] || '#ffffff').slice(0, 7)} onChange={(e) => setStyle((s) => { s.hero.colors = [e.target.value, ...s.hero.colors.slice(1)]; })} /></label>}
      <label>Outline<input type="range" min="0" max="0.25" step="0.01" value={st.stroke.width} onChange={(e) => setStyle((s) => { s.stroke.width = Number(e.target.value); })} /></label>

      <h5>Subtitle files</h5>
      <div className="cap-row">
        <button onClick={() => saveSubs('srt')}>SRT</button>
        <button onClick={() => saveSubs('vtt')}>WebVTT</button>
        <button onClick={() => saveSubs('ass')} title="Styled, with word highlighting (for players and DaVinci Resolve)">ASS</button>
      </div>
    </div>
  );
}
