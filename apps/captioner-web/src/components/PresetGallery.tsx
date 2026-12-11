import { useEffect, useRef } from "react";
import { CaptionRenderer, PRESETS, groupWords, groupingFromStyle, getPreset, type CaptionStyle, type Ctx2D, type Word } from "@captioner/core";
import { useEditor } from "../store";

const SAMPLE = "Honestly this changed everything for me".split(" ");
const SAMPLE_HI = "सच में इसने सब कुछ बदल दिया".split(" ");

function sampleWords(hindi: boolean): Word[] {
  return (hindi ? SAMPLE_HI : SAMPLE).map((text, i) => ({ id: `s${i}`, text, start: 0.3 + i * 0.32, end: 0.3 + i * 0.32 + 0.3, emphasis: i === 3 }));
}

/** Live animated thumbnail: the real renderer playing a looping sample, not a static image. */
function PresetThumb({ style, hindi }: { style: CaptionStyle; hindi: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current!;
    const frame = { width: 360, height: 640 };
    const dpr = window.devicePixelRatio || 1;
    cv.width = 108 * dpr;
    cv.height = 192 * dpr;
    const ctx = cv.getContext("2d") as Ctx2D;
    const words = sampleWords(hindi);
    const r = new CaptionRenderer({ words, groups: groupWords(words, groupingFromStyle(style)), style });
    const loop = words[words.length - 1]!.end + 0.8;
    const t0 = performance.now();
    let raf = 0;
    let visible = true;
    const io = new IntersectionObserver(([e]) => (visible = !!e?.isIntersecting));
    io.observe(cv);
    const tick = () => {
      if (visible) {
        const t = ((performance.now() - t0) / 1000) % loop;
        const k = cv.width / frame.width;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, cv.width, cv.height);
        ctx.setTransform(k, 0, 0, k, 0, 0);
        r.draw(ctx, t, frame);
      }
      raf = requestAnimationFrame(tick);
    };
    document.fonts.ready.then(() => (raf = requestAnimationFrame(tick)));
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
    };
  }, [style, hindi]);
  return <canvas ref={ref} className="h-[192px] w-[108px]" />;
}

export function PresetGallery() {
  const current = useEditor((s) => s.project?.style.id);
  const script = useEditor((s) => s.project?.transcript.script);
  const hindi = script === "devanagari" || script === "mixed";
  const choose = (id: string) => {
    const preset = getPreset(id);
    useEditor.getState().setStyle((s) => ({ ...preset, layout: { ...preset.layout, y: s.id === id ? s.layout.y : preset.layout.y } }));
  };
  return (
    <div className="grid grid-cols-2 gap-2">
      {PRESETS.map((p) => (
        <button
          key={p.id}
          onClick={() => choose(p.id)}
          className={`group overflow-hidden rounded-md text-left ring-1 transition ${current?.replace(/-custom$/, "") === p.id ? "ring-2 ring-accent" : "ring-white/5 hover:ring-white/20"}`}
          title={p.description}
        >
          <div className="flex justify-center bg-gradient-to-b from-[#2b3440] to-[#1a1f27]">
            <PresetThumb style={p} hindi={hindi} />
          </div>
          <div className="bg-ink-800 px-2 py-1.5">
            <div className="text-xs font-semibold">{p.name}</div>
          </div>
        </button>
      ))}
    </div>
  );
}
