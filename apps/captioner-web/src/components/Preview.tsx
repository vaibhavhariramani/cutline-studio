import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CaptionRenderer, type Ctx2D } from "@captioner/core";
import { authed } from "../api";
import { fmtTime, projectFrame, useEditor } from "../store";

/**
 * Video + caption canvas. Captions are drawn from video.currentTime on every animation frame, in the export
 * frame's coordinate space (scaled to the display), so seek/pause/replay are exact and match the MP4.
 */
export function Preview() {
  const meta = useEditor((s) => s.meta)!;
  const project = useEditor((s) => s.project);
  const groups = useEditor((s) => s.groups);
  const seekTo = useEditor((s) => s.seekTo);
  const showSafe = useEditor((s) => s.showSafeArea);
  const playing = useEditor((s) => s.playing);
  const time = useEditor((s) => s.time);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [fontsReady, setFontsReady] = useState(false);
  const frame = projectFrame(project, meta);
  const renderer = useMemo(() => new CaptionRenderer({ words: [], groups: [], style: project?.style ?? ({} as never) }), []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    document.fonts.ready.then(() => setFontsReady(true));
  }, []);

  useEffect(() => {
    if (project) renderer.set({ words: project.transcript.words, groups, style: project.style });
  }, [project, groups, renderer, fontsReady]);

  // fit the frame's aspect ratio inside the available space
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      const s = Math.min(r.width / frame.width, r.height / frame.height);
      setBox({ w: Math.floor(frame.width * s), h: Math.floor(frame.height * s) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [frame.width, frame.height]);

  // draw loop
  useEffect(() => {
    const cv = canvasRef.current;
    const v = videoRef.current;
    if (!cv || !v || !project) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.max(1, Math.round(box.w * dpr));
    cv.height = Math.max(1, Math.round(box.h * dpr));
    const ctx = cv.getContext("2d") as Ctx2D;
    let raf = 0;
    let lastT = -1;
    let lastKey = "";
    const draw = () => {
      const t = v.currentTime;
      const k = cv.width / frame.width;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.setTransform(k, 0, 0, k, 0, 0);
      lastKey = renderer.draw(ctx, t, frame);
      if (Math.abs(t - lastT) > 0.03) {
        lastT = t;
        useEditor.getState().setTime(t);
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    void lastKey;
    return () => cancelAnimationFrame(raf);
  }, [box.w, box.h, frame.width, frame.height, renderer, project]);

  useEffect(() => {
    const v = videoRef.current;
    if (v && seekTo) v.currentTime = Math.min(seekTo.t, v.duration || seekTo.t);
  }, [seekTo]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (playing && v.paused) v.play().catch(() => useEditor.getState().setPlaying(false));
    if (!playing && !v.paused) v.pause();
  }, [playing]);

  // drag the caption block vertically to reposition it
  const drag = useRef<{ y0: number; start: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (!project) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { y0: e.clientY, start: project.style.layout.y };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.current || !box.h) return;
    const dy = (e.clientY - drag.current.y0) / box.h;
    const y = Math.min(0.95, Math.max(0.05, drag.current.start + dy));
    useEditor.getState().setStyle((s) => ({ ...s, layout: { ...s.layout, y: Math.round(y * 1000) / 1000 } }), "drag-y");
  };
  const onPointerUp = () => (drag.current = null);

  const safe = project?.style.layout.safe;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={wrapRef} className="relative flex min-h-0 flex-1 items-center justify-center p-4">
        <div className="relative overflow-hidden rounded-md bg-black shadow-2xl ring-1 ring-white/5" style={{ width: box.w, height: box.h }}>
          <video
            ref={videoRef}
            src={authed(`/api/projects/${meta.id}/media`)}
            className="absolute inset-0 h-full w-full object-cover"
            playsInline
            preload="auto"
            onPlay={() => useEditor.getState().setPlaying(true)}
            onPause={() => useEditor.getState().setPlaying(false)}
            onClick={() => useEditor.getState().setPlaying(!useEditor.getState().playing)}
          />
          <canvas
            ref={canvasRef}
            className="absolute inset-0 h-full w-full cursor-ns-resize"
            title="Drag to move captions vertically · click to play/pause"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={(e) => {
              if (drag.current && Math.abs(e.clientY - drag.current.y0) < 3) useEditor.getState().setPlaying(!useEditor.getState().playing);
              onPointerUp();
            }}
          />
          {showSafe && safe && (
            <div
              className="pointer-events-none absolute border border-dashed border-accent/60"
              style={{ left: `${safe.left * 100}%`, right: `${safe.right * 100}%`, top: `${safe.top * 100}%`, bottom: `${safe.bottom * 100}%` }}
            >
              <span className="absolute -top-4 left-0 text-[10px] text-accent/80">caption safe area</span>
            </div>
          )}
        </div>
      </div>
      <Transport time={time} duration={meta.media.duration} />
    </div>
  );
}

function Transport({ time, duration }: { time: number; duration: number }) {
  const playing = useEditor((s) => s.playing);
  const { seek, setPlaying, toggleSafeArea } = useEditor.getState();
  return (
    <div className="flex items-center gap-3 border-t border-white/5 px-4 py-2">
      <button className="rounded px-2 py-1 hover:bg-white/5" title="Back 2s (J)" onClick={() => seek(time - 2)}>⏪</button>
      <button className="w-16 rounded bg-white/10 px-3 py-1 font-medium hover:bg-white/15" title="Play/Pause (Space)" onClick={() => setPlaying(!playing)}>
        {playing ? "Pause" : "Play"}
      </button>
      <button className="rounded px-2 py-1 hover:bg-white/5" title="Forward 2s (L)" onClick={() => seek(time + 2)}>⏩</button>
      <span className="font-mono text-xs tabular-nums text-ink-300">
        {fmtTime(time)} / {fmtTime(duration)}
      </span>
      <input type="range" className="flex-1" min={0} max={duration} step={0.01} value={time} onChange={(e) => seek(Number(e.target.value))} aria-label="Seek" />
      <button className="rounded px-2 py-1 text-xs text-ink-300 hover:bg-white/5" onClick={toggleSafeArea} title="Toggle safe-area guide (G)">
        Safe area
      </button>
    </div>
  );
}
