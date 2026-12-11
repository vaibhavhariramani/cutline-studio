import { useMemo, useRef, useState } from "react";
import { moveBoundary, setWordTiming } from "@captioner/core";
import { fmtTime, settled, useEditor } from "../store";

/**
 * Timeline: caption segments on top, word blocks below. Click to seek, drag the playhead to scrub,
 * drag a word's left/right edge to retime it, drag its body to slide it. Ctrl+wheel zooms.
 */
export function Timeline() {
  const project = useEditor((s) => s.project)!;
  const meta = useEditor((s) => s.meta)!;
  const groups = useEditor((s) => s.groups);
  const time = useEditor((s) => s.time);
  const selected = useEditor((s) => s.selectedWordId);
  const [zoom, setZoom] = useState(120); // px per second
  const scroller = useRef<HTMLDivElement>(null);
  const duration = meta.media.duration;
  const width = Math.max(600, duration * zoom + 80);
  const words = project.transcript.words;
  const ticks = useMemo(() => {
    const step = zoom > 200 ? 0.5 : zoom > 60 ? 1 : zoom > 25 ? 5 : 10;
    const out: number[] = [];
    for (let t = 0; t <= duration; t += step) out.push(t);
    return out;
  }, [zoom, duration]);

  const tAt = (clientX: number) => {
    const r = scroller.current!.getBoundingClientRect();
    return Math.max(0, Math.min(duration, (clientX - r.left + scroller.current!.scrollLeft - 8) / zoom));
  };

  const startScrub = (e: React.PointerEvent) => {
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    useEditor.getState().seek(tAt(e.clientX));
    const move = (ev: PointerEvent) => useEditor.getState().seek(tAt(ev.clientX));
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };

  const dragWord = (e: React.PointerEvent, id: string, mode: "start" | "end" | "move") => {
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const w0 = words.find((w) => w.id === id)!;
    const x0 = e.clientX;
    const key = `drag-${id}-${mode}-${Date.now()}`;
    useEditor.getState().select(id);
    const move = (ev: PointerEvent) => {
      const dt = (ev.clientX - x0) / zoom;
      const { edit } = useEditor.getState();
      if (mode === "start") edit((p) => moveBoundary(p, id, w0.start + dt), key);
      else if (mode === "end") edit((p) => setWordTiming(p, id, w0.start, w0.end + dt), key);
      else edit((p) => setWordTiming(p, id, w0.start + dt, w0.end + dt), key);
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-3 border-b border-white/5 px-3 py-1 text-[11px] text-ink-400">
        <span>Timeline</span>
        <span className="text-ink-600">drag word edges to retime · drag playhead to scrub</span>
        <span className="ml-auto">Zoom</span>
        <input type="range" min={15} max={600} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} className="w-32" aria-label="Timeline zoom" />
      </div>
      <div
        ref={scroller}
        className="relative min-h-0 flex-1 overflow-x-auto overflow-y-hidden"
        onWheel={(e) => {
          if (e.ctrlKey) {
            e.preventDefault();
            setZoom((z) => Math.max(15, Math.min(600, z * (e.deltaY < 0 ? 1.15 : 0.87))));
          }
        }}
      >
        <div className="relative h-full" style={{ width }}>
          {/* ruler */}
          <div className="absolute inset-x-0 top-0 h-5 cursor-pointer border-b border-white/5" onPointerDown={startScrub}>
            {ticks.map((t) => (
              <div key={t} className="absolute top-0 h-full border-l border-white/10 pl-1 font-mono text-[9px] text-ink-400" style={{ left: 8 + t * zoom }}>
                {fmtTime(t).replace(/\.\d+$/, "")}
              </div>
            ))}
          </div>
          {/* caption segments */}
          <div className="absolute inset-x-0 top-6 h-6" onPointerDown={startScrub}>
            {groups.map((g, i) => (
              <div
                key={g.id}
                className={`absolute top-0 h-full truncate rounded-sm px-1 text-[10px] leading-6 ${i % 2 ? "bg-sky-500/25" : "bg-violet-500/25"} ring-1 ring-white/10`}
                style={{ left: 8 + g.start * zoom, width: Math.max(2, (g.end - g.start) * zoom) }}
                title={`Caption ${i + 1}`}
              >
                {i + 1}
              </div>
            ))}
          </div>
          {/* words */}
          <div className="absolute inset-x-0 top-14 h-9">
            {words.map((w) => {
              const left = 8 + w.start * zoom;
              const wpx = Math.max(3, (w.end - w.start) * zoom);
              return (
                <div
                  key={w.id}
                  onPointerDown={(e) => dragWord(e, w.id, "move")}
                  onClick={(e) => {
                    e.stopPropagation();
                    useEditor.getState().seek(settled(w));
                  }}
                  className={`absolute top-0 flex h-full cursor-grab items-center overflow-hidden rounded-sm text-[11px] ${w.id === selected ? "bg-accent text-black" : w.emphasis ? "bg-pink-500/40" : "bg-white/10 hover:bg-white/15"}`}
                  style={{ left, width: wpx }}
                  title={`${w.text} ${fmtTime(w.start)}–${fmtTime(w.end)}`}
                >
                  <span className="pointer-events-none truncate px-1.5">{w.text}</span>
                  <span className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize hover:bg-white/40" onPointerDown={(e) => dragWord(e, w.id, "start")} />
                  <span className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize hover:bg-white/40" onPointerDown={(e) => dragWord(e, w.id, "end")} />
                </div>
              );
            })}
          </div>
          {/* playhead */}
          <div className="pointer-events-none absolute top-0 bottom-0 w-px bg-accent" style={{ left: 8 + time * zoom }}>
            <div className="absolute -left-1 top-0 h-2 w-2 rotate-45 bg-accent" />
          </div>
        </div>
      </div>
    </div>
  );
}
