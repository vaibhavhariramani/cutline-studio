// The Captions library: set up the speech engine, generate word-timed captions from clips on the timeline,
// and pick a caption style. Transcription runs on this computer (whisper.cpp or faster-whisper); nothing is
// uploaded. Every change is an ordinary, undoable edit.
import { useEffect, useRef, useState } from 'react';
import { editor, commit, toast } from '../store.js';
import * as TL from '@cutline/engine';
import { CaptionRenderer, PRESETS, groupWords, groupingFromStyle } from '@captioner/core';
import { captionClips, soundClips, speechClips } from '../actions.js';
import { seek } from '../playback.js';

const api = window.cutline;

const LANGS = [['auto', 'Detect automatically'], ['en', 'English'], ['hi', 'Hindi / Hinglish'], ['mr', 'Marathi'], ['bn', 'Bengali'], ['ur', 'Urdu'], ['ta', 'Tamil'], ['te', 'Telugu'], ['gu', 'Gujarati'], ['pa', 'Punjabi']];
const SCRIPTS = [['auto', 'As spoken'], ['roman', 'Roman (Hinglish)'], ['native', 'Native script']];

export function useCaptionProgress() {
  const [prog, setProg] = useState(null);
  useEffect(() => api.on('captions:progress', setProg), []);
  return [prog, setProg];
}

function EngineBox({ engines, refresh }) {
  const [model, setModel] = useState('small');
  const [busy, setBusy] = useState(false);
  const [prog] = useCaptionProgress();
  const ready = engines && ((engines.whisperCpp.bin && engines.whisperCpp.models.length) || engines.fasterWhisper.ready);
  if (!engines) return <p className="dim small">Checking the speech engine…</p>;
  const install = async () => {
    setBusy(true);
    try { await api.captions.install({ model }); toast('Speech engine installed'); await refresh(); } catch (e) { toast(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error'); } finally { setBusy(false); }
  };
  const cpp = engines.whisperCpp;
  return (
    <div className={`cap-engine${ready ? ' ok' : ''}`}>
      <div className="cap-engine-row">
        <b>Speech engine</b>
        <span className="grow" />
        {ready ? <span className="pill ok">Ready</span> : <span className="pill warn">Not installed</span>}
      </div>
      <p className="dim small">
        {cpp.bin && cpp.models.length ? `whisper.cpp with ${cpp.models.join(', ')}` : ''}
        {cpp.bin && cpp.models.length && engines.fasterWhisper.ready ? ' · ' : ''}
        {engines.fasterWhisper.ready ? 'faster-whisper (GPU) found' : ''}
        {!ready && 'Captions are made on this computer. Install the free whisper.cpp engine and a model once (needs internet once, then works offline).'}
      </p>
      {(!cpp.bin || !cpp.models.length || !ready) && (
        <div className="cap-install">
          <select value={model} onChange={(e) => setModel(e.target.value)} disabled={busy}>
            {cpp.available.map((m) => <option key={m.id} value={m.id}>{m.id} · {m.size} · {m.note}</option>)}
          </select>
          <button className="primary" disabled={busy} onClick={install}>{busy ? 'Installing…' : cpp.bin ? 'Download model' : 'Install whisper.cpp'}</button>
          {busy && <button onClick={() => api.captions.cancel()}>Cancel</button>}
          {busy && prog && <div className="small dim">{prog.message} {prog.fraction != null && `${Math.round(prog.fraction * 100)}%`}</div>}
        </div>
      )}
    </div>
  );
}

// a looping, animated sample of a preset, drawn by the real caption engine
function PresetThumb({ style }) {
  const ref = useRef(null);
  useEffect(() => {
    const cv = ref.current, ctx = cv.getContext('2d');
    const frame = { width: 360, height: 640 };
    cv.width = 90 * 2; cv.height = 160 * 2;
    const words = 'Honestly this changed everything for me'.split(' ').map((t, i) => ({ id: `s${i}`, text: t, start: 0.3 + i * 0.32, end: 0.3 + i * 0.32 + 0.3, emphasis: i === 3 ? true : undefined }));
    const r = new CaptionRenderer({ words, groups: groupWords(words, groupingFromStyle(style)), style });
    const loop = words[words.length - 1].end + 0.8, t0 = performance.now();
    let raf = 0, visible = true;
    const io = new IntersectionObserver(([e]) => (visible = !!e?.isIntersecting));
    io.observe(cv);
    const tick = () => {
      if (visible) { const k = cv.width / frame.width; ctx.setTransform(k, 0, 0, k, 0, 0); r.draw(ctx, ((performance.now() - t0) / 1000) % loop, frame); }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); io.disconnect(); };
  }, [style]);
  return <canvas ref={ref} className="cap-thumb" />;
}

export function PresetGrid({ value, onPick }) {
  return (
    <div className="cap-presets">
      {PRESETS.map((p) => (
        <button key={p.id} className={`cap-preset${value === p.id ? ' on' : ''}`} onClick={() => onPick(p.id)} title={p.description}>
          <PresetThumb style={p} />
          <span>{p.name}</span>
        </button>
      ))}
    </div>
  );
}

export default function CaptionsPanel() {
  const project = editor.use((s) => s.project);
  const selection = editor.use((s) => s.selection);
  const [engines, setEngines] = useState(null);
  const [lang, setLang] = useState('auto');
  const [script, setScript] = useState('auto');
  const [preset, setPreset] = useState(TL.DEFAULT_CAPTION_PRESET);
  const [emojis, setEmojis] = useState(false);
  const [busy, setBusy] = useState(false);
  const [prog] = useCaptionProgress();
  const refresh = async () => setEngines(await api.captions.engines());
  useEffect(() => { refresh(); }, []);

  const sel = project.clips.find((c) => c.id === selection);
  const selCaption = sel?.kind === 'caption' ? sel : null;
  const fromSelected = sel && soundClips(project, sel.id).length > 0;
  const targets = fromSelected ? soundClips(project, sel.id) : speechClips(project);
  const ready = engines && ((engines.whisperCpp.bin && engines.whisperCpp.models.length) || engines.fasterWhisper.ready);
  const captionClips = project.clips.filter((c) => c.kind === 'caption').sort((a, b) => a.start - b.start);

  async function generate() {
    if (!targets.length) { toast('Put a video or audio clip with sound on the timeline first.', 'error'); return; }
    setBusy(true);
    try {
      const r = await captionClips({ clips: targets, language: lang === 'auto' ? null : lang, script, presetId: preset, emojis, onClip: (i, n) => n > 1 && toast(`Captioned ${i} of ${n} clips`) });
      editor.set({ inspOpen: true });
      toast(`${r.words} words captioned. Edit them in the Inspector, or cut the video by them in Transcript.`);
    } catch (e) {
      toast(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error');
    } finally { setBusy(false); }
  }

  const pick = (id) => {
    setPreset(id);
    if (selCaption) commit(TL.setCaptionPreset(project, selCaption.id, id));
  };

  return (
    <div className="lib-body cap-panel">
      <EngineBox engines={engines} refresh={refresh} />
      <h5 className="lib-h">Auto captions</h5>
      <label className="cap-field">Spoken language<select value={lang} onChange={(e) => setLang(e.target.value)}>{LANGS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
      <label className="cap-field" title="Which script the words are written in. Captions are never translated.">Writing system<select value={script} onChange={(e) => setScript(e.target.value)}>{SCRIPTS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
      <label className="cap-check"><input type="checkbox" checked={emojis} onChange={(e) => setEmojis(e.target.checked)} /> Add matching emojis</label>
      <button className="primary wide" disabled={!ready || busy || !targets.length} onClick={generate}>
        {busy ? 'Transcribing…' : fromSelected ? 'Caption the selected clip' : `Caption ${targets.length} clip${targets.length === 1 ? '' : 's'} with speech`}
      </button>
      {busy && prog && (
        <div className="cap-prog"><div className="bar"><i style={{ width: `${Math.round((prog.fraction ?? 0) * 100)}%` }} /></div><span className="small dim">{prog.message}</span><button className="tiny" onClick={() => api.captions.cancel()}>Cancel</button></div>
      )}
      {!targets.length && <p className="dim small">No clips with sound on the timeline yet.</p>}

      <h5 className="lib-h">Styles {selCaption ? <span className="dim small">· applies to the selected captions</span> : <span className="dim small">· for new captions</span>}</h5>
      <PresetGrid value={selCaption?.caption?.style?.id?.replace(/-custom$/, '') ?? preset} onPick={pick} />

      {captionClips.length > 0 && <>
        <h5 className="lib-h">Captions in this project</h5>
        {captionClips.map((c) => (
          <button key={c.id} className={`cap-item${c.id === selection ? ' on' : ''}`} onClick={() => { editor.set({ selection: c.id, inspOpen: true }); seek(c.start); }}>
            <b>{c.caption.style.name}</b>
            <span className="dim small">{c.caption.words.length} words · {c.caption.provider || 'manual'}</span>
          </button>
        ))}
      </>}
    </div>
  );
}
