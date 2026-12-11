import { useEffect, useMemo, useRef, useState } from "react";
import {
  applyAutoEmojis, clearEmojis, convertScript, deleteWord, setEmoji, mergeGroupWithPrevious, mergeWordWithNext, resetToAutoGrouping, retextWords, setWordText,
  setWordTiming, splitGroupAt, splitWord, toggleEmphasis, type Word,
} from "@captioner/core";
import { fmtTime, settled, useEditor } from "../store";
import { Btn, Row, Section } from "./controls";

/** Searchable, editable transcript. Click a word to seek; double-click to edit; edit a whole caption line in place. */
export function TranscriptPanel() {
  const project = useEditor((s) => s.project)!;
  const groups = useEditor((s) => s.groups);
  const heroes = useEditor((s) => s.heroes);
  const selected = useEditor((s) => s.selectedWordId);
  const hasEmojis = project.transcript.words.some((w) => w.emoji);
  const time = useEditor((s) => s.time);
  const [query, setQuery] = useState("");
  const [editingGroup, setEditingGroup] = useState<string | null>(null);
  const words = useMemo(() => new Map(project.transcript.words.map((w) => [w.id, w])), [project.transcript.words]);
  const activeRef = useRef<HTMLDivElement>(null);
  const activeGroup = groups.findIndex((g) => time >= g.start && time < g.end + 0.2);
  const playing = useEditor((s) => s.playing);
  const hasDevanagari = project.transcript.words.some((w) => /[ऀ-ॿ]/.test(w.text));
  const hasRomanised = project.transcript.words.some((w) => w.originalText && /[ऀ-ॿ]/.test(w.originalText) && !/[ऀ-ॿ]/.test(w.text));

  useEffect(() => {
    if (playing) activeRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [activeGroup, playing]);

  const q = query.trim().toLowerCase();
  const { edit, seek, select } = useEditor.getState();
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-white/5 p-2">
        <input
          className="min-w-0 flex-1 rounded border border-white/10 bg-ink-800 px-2 py-1 text-xs placeholder:text-ink-400"
          placeholder="Search transcript…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Btn small title={hasEmojis ? "Remove all emojis" : "Add matching emojis (one per caption at most)"} onClick={() => edit(hasEmojis ? clearEmojis : applyAutoEmojis)}>
          {hasEmojis ? "No emojis" : "+ Emojis"}
        </Btn>
        {project.grouping.mode === "manual" && (
          <Btn small title="Discard manual caption breaks and regroup automatically" onClick={() => edit(resetToAutoGrouping)}>
            Auto-group
          </Btn>
        )}
      </div>
      {(hasDevanagari || hasRomanised) && (
        <div className="flex items-center gap-2 border-b border-white/5 px-2 py-1.5 text-[11px] text-ink-300">
          <span>Script:</span>
          <Btn small disabled={!hasDevanagari} title="Transliterate Devanagari to Roman Hinglish (no translation)" onClick={() => edit((p) => ({ ...p, transcript: convertScript(p.transcript, "roman") }))}>
            Roman Hinglish
          </Btn>
          <Btn small disabled={!hasRomanised} title="Restore the original Devanagari" onClick={() => edit((p) => ({ ...p, transcript: convertScript(p.transcript, "original") }))}>
            देवनागरी
          </Btn>
        </div>
      )}
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
        {groups.map((g, gi) => {
          const ws = g.wordIds.map((id) => words.get(id)).filter((w): w is Word => !!w);
          const text = ws.map((w) => w.text).join(" ");
          if (q && !text.toLowerCase().includes(q)) return null;
          const isActive = gi === activeGroup;
          return (
            <div
              key={g.id}
              ref={isActive ? activeRef : undefined}
              className={`group rounded px-2 py-1.5 ${isActive ? "bg-white/[0.06]" : "hover:bg-white/[0.03]"}`}
            >
              <div className="mb-0.5 flex items-center gap-2 text-[10px] text-ink-400">
                <button className="font-mono hover:text-white" onClick={() => seek(g.start)}>{fmtTime(g.start)}</button>
                <span className="ml-auto hidden gap-1 group-hover:flex">
                  {gi > 0 && <button className="hover:text-white" title="Merge with previous caption" onClick={() => edit((p) => mergeGroupWithPrevious(p, g.id))}>merge ↑</button>}
                  <button className="hover:text-white" title="Edit this caption's text" onClick={() => setEditingGroup(g.id)}>edit</button>
                </span>
              </div>
              {editingGroup === g.id ? (
                <textarea
                  autoFocus
                  defaultValue={text}
                  className="w-full rounded border border-accent/50 bg-ink-800 p-1 text-sm"
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (v && v !== text) edit((p) => retextWords(p, g.wordIds, v));
                    setEditingGroup(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) (e.target as HTMLTextAreaElement).blur();
                    if (e.key === "Escape") setEditingGroup(null);
                    e.stopPropagation();
                  }}
                />
              ) : (
                <div className="flex flex-wrap gap-x-1 text-[13px] leading-relaxed">
                  {ws.map((w) => {
                    const now = time >= w.start && time < w.end;
                    const hit = q && w.text.toLowerCase().includes(q);
                    return (
                      <span
                        key={w.id}
                        onClick={() => {
                          select(w.id);
                          seek(settled(w));
                        }}
                        onDoubleClick={() => setEditingGroup(g.id)}
                        className={`cursor-pointer rounded px-0.5 ${w.id === selected ? "bg-accent text-black" : now ? "text-accent" : ""} ${heroes.has(w.id) && w.id !== selected ? "underline decoration-pink-400 decoration-2 underline-offset-4" : ""} ${hit ? "outline outline-1 outline-yellow-400/70" : ""} ${w.confidence != null && w.confidence < 0.5 && w.id !== selected ? "text-orange-300" : ""}`}
                        title={`${fmtTime(w.start)}–${fmtTime(w.end)}${w.confidence != null ? ` · confidence ${(w.confidence * 100).toFixed(0)}%` : ""}${w.originalText && w.originalText !== w.text ? ` · originally "${w.originalText}"` : ""}`}
                      >
                        {w.text}
                        {w.emoji && <span className="ml-0.5">{w.emoji}</span>}
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <WordInspector />
    </div>
  );
}

function WordInspector() {
  const id = useEditor((s) => s.selectedWordId);
  const word = useEditor((s) => s.project?.transcript.words.find((w) => w.id === id));
  const groups = useEditor((s) => s.groups);
  const isHero = useEditor((s) => (id ? s.heroes.has(id) : false));
  const [text, setText] = useState("");
  useEffect(() => setText(word?.text ?? ""), [word?.id, word?.text]);
  if (!word) return <div className="border-t border-white/5 p-3 text-[11px] text-ink-400">Select a word to edit its text, timing and emphasis. Low-confidence words are shown in orange.</div>;
  const { edit, select } = useEditor.getState();
  const isGroupStart = groups.some((g) => g.wordIds[0] === word.id);
  return (
    <div className="border-t border-white/5">
      <Section title="Selected word">
        <Row label="Text">
          <input
            className="min-w-0 flex-1 rounded border border-white/10 bg-ink-800 px-2 py-1 text-sm"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onBlur={() => text.trim() && text !== word.text && edit((p) => setWordText(p, word.id, text.trim()))}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            }}
          />
        </Row>
        <Row label="Emoji">
          <input
            className="w-16 rounded border border-white/10 bg-ink-800 px-2 py-1 text-center text-sm"
            placeholder="none"
            value={word.emoji ?? ""}
            onChange={(e) => edit((p) => setEmoji(p, word.id, e.target.value.trim() || undefined), `emoji-${word.id}`)}
            onKeyDown={(e) => e.stopPropagation()}
            aria-label="Emoji after this word"
          />
        </Row>
        <Row label="Start / end">
          <TimeInput value={word.start} onChange={(v) => edit((p) => setWordTiming(p, word.id, v, word.end))} />
          <TimeInput value={word.end} onChange={(v) => edit((p) => setWordTiming(p, word.id, word.start, v))} />
        </Row>
        <div className="flex flex-wrap gap-1.5 pt-1">
          <Btn small onClick={() => edit((p) => toggleEmphasis(p, word.id))} title="Keyword: hero styling or emphasis colour (E). Auto-picked keywords can be switched off here.">{isHero ? "★ Keyword" : "☆ Make keyword"}</Btn>
          <Btn small disabled={isGroupStart} onClick={() => edit((p) => splitGroupAt(p, word.id))} title="Start a new caption at this word (S)">Split caption here</Btn>
          <Btn small disabled={word.text.length < 2} onClick={() => edit((p) => splitWord(p, word.id, Math.ceil(word.text.length / 2)))}>Split word</Btn>
          <Btn small onClick={() => edit((p) => mergeWordWithNext(p, word.id))}>Join next</Btn>
          <Btn small onClick={() => { edit((p) => deleteWord(p, word.id)); select(null); }} title="Delete word (Del)">Delete</Btn>
        </div>
      </Section>
    </div>
  );
}

function TimeInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <input
      type="number"
      step={0.01}
      min={0}
      className="w-20 rounded border border-white/10 bg-ink-800 px-1.5 py-1 font-mono text-xs"
      value={value.toFixed(2)}
      onChange={(e) => Number.isFinite(Number(e.target.value)) && onChange(Number(e.target.value))}
      onKeyDown={(e) => e.stopPropagation()}
    />
  );
}
