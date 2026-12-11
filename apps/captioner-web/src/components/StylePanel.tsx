import { stack, type AnimSpec, type AspectRatio, type CaptionStyle } from "@captioner/core";
import { useEditor } from "../store";
import { Color, Row, Section, Select, Slider } from "./controls";

const FONTS: Array<[string, string]> = [
  ["Inter", "Inter"],
  ["Montserrat", "Montserrat"],
  ["Poppins", "Poppins"],
  ["Anton", "Anton (condensed)"],
  ["Playfair Display", "Playfair Display (serif)"],
  ["Noto Sans Devanagari", "Noto Sans Devanagari"],
  ["Instrument Serif", "Instrument Serif"],
];
const ANIMS: Array<[AnimSpec["type"], string]> = [
  ["none", "None"],
  ["fade", "Fade"],
  ["pop", "Pop"],
  ["spring", "Spring"],
  ["bounce", "Bounce"],
  ["slide-up", "Slide up"],
  ["zoom", "Zoom"],
];
const EASING_FOR: Record<AnimSpec["type"], AnimSpec["easing"]> = { none: "linear", fade: "easeOut", pop: "backOut", spring: "spring", bounce: "bounceOut", "slide-up": "easeOut", zoom: "easeOut" };

const firstFamily = (s: string) => s.split(",")[0]!.replace(/"/g, "").trim();
const pct = (v: number) => `${Math.round(v * 100)}%`;

export function StylePanel() {
  const style = useEditor((s) => s.project?.style);
  const aspect = useEditor((s) => s.project?.aspect);
  if (!style) return null;
  /** set a nested value; consecutive drags on the same control collapse into one undo step */
  const up = (key: string, fn: (s: CaptionStyle) => void) =>
    useEditor.getState().setStyle((s) => {
      fn(s);
      return { ...s, id: s.id.endsWith("-custom") ? s.id : `${s.id}-custom`, name: s.name.endsWith("(custom)") ? s.name : `${s.name} (custom)` };
    }, key);
  const anim = (k: "entrance" | "word" | "exit", type: AnimSpec["type"]) =>
    up(`anim-${k}`, (s) => {
      const a = s.motion[k];
      s.motion[k] = { ...a, type, easing: EASING_FOR[type], scale: type === "pop" || type === "spring" || type === "bounce" || type === "zoom" ? (a.scale === 1 ? 0.6 : a.scale) : 1, opacity: type === "none" ? 1 : 0, offsetY: type === "slide-up" || type === "bounce" ? 0.5 : a.offsetY };
    });

  return (
    <div>
      <Section title="Frame">
        <Row label="Aspect">
          <Select<AspectRatio>
            value={aspect ?? "9:16"}
            options={[["9:16", "9:16 Reels / Shorts"], ["4:5", "4:5 Feed"], ["1:1", "1:1 Square"], ["16:9", "16:9 YouTube"], ["original", "Original"]]}
            onChange={(v) => useEditor.getState().edit((p) => ({ ...p, aspect: v }))}
          />
        </Row>
      </Section>
      <Section title="Typography">
        <Row label="Font">
          <Select value={firstFamily(style.font.family)} options={FONTS} onChange={(v) => up("font", (s) => (s.font.family = stack(v)))} />
        </Row>
        <Row label="Weight">
          <Slider value={style.font.weight} min={400} max={900} step={100} onChange={(v) => up("weight", (s) => (s.font.weight = v))} />
        </Row>
        <Row label="Size">
          <Slider value={style.font.size} min={0.02} max={0.14} step={0.002} fmt={(v) => (v * 100).toFixed(1)} onChange={(v) => up("size", (s) => (s.font.size = v))} />
        </Row>
        <Row label="Line height">
          <Slider value={style.font.lineHeight} min={0.9} max={1.8} step={0.05} onChange={(v) => up("lh", (s) => (s.font.lineHeight = v))} />
        </Row>
        <Row label="Case">
          <Select value={style.font.caseMode} options={[["as-is", "As typed"], ["upper", "UPPERCASE"], ["lower", "lowercase"], ["sentence", "Sentence case"]]} onChange={(v) => up("case", (s) => (s.font.caseMode = v))} />
        </Row>
      </Section>
      <Section title="Colour">
        <Row label="Text"><Color value={style.colors.text} onChange={(v) => up("c-text", (s) => (s.colors.text = v))} /></Row>
        <Row label="Highlight"><Color value={style.colors.active} onChange={(v) => up("c-active", (s) => (s.colors.active = v))} /></Row>
        <Row label="Emphasis"><Color value={style.colors.emphasis} onChange={(v) => up("c-emph", (s) => (s.colors.emphasis = v))} /></Row>
      </Section>
      <Section title="Stroke · Shadow · Glow">
        <Row label="Stroke"><Slider value={style.stroke.width} min={0} max={0.25} step={0.01} onChange={(v) => up("stroke", (s) => (s.stroke.width = v))} /></Row>
        <Row label="Stroke colour"><Color value={style.colors.stroke} onChange={(v) => up("c-stroke", (s) => (s.colors.stroke = v))} /></Row>
        <Row label="Shadow"><Slider value={style.shadow.opacity} min={0} max={1} step={0.05} fmt={pct} onChange={(v) => up("sh-o", (s) => (s.shadow.opacity = v))} /></Row>
        <Row label="Shadow blur"><Slider value={style.shadow.blur} min={0} max={0.6} step={0.02} onChange={(v) => up("sh-b", (s) => (s.shadow.blur = v))} /></Row>
        <Row label="Shadow Y"><Slider value={style.shadow.offsetY} min={-0.2} max={0.3} step={0.01} onChange={(v) => up("sh-y", (s) => (s.shadow.offsetY = v))} /></Row>
        <Row label="Glow"><Slider value={style.glow.strength} min={0} max={3} step={1} onChange={(v) => up("glow", (s) => { s.glow.strength = v; if (v > 0 && !s.glow.blur) s.glow.blur = 0.5; })} /></Row>
        <Row label="Glow colour"><Color value={style.colors.glow} onChange={(v) => up("c-glow", (s) => (s.colors.glow = v))} /></Row>
      </Section>
      <Section title="Background">
        <Row label="Mode">
          <Select value={style.background.mode} options={[["none", "None"], ["phrase", "Phrase box"], ["word", "Pill per word"], ["active-word", "Pill on active word"]]} onChange={(v) => up("bg-mode", (s) => (s.background.mode = v))} />
        </Row>
        {style.background.mode !== "none" && (
          <>
            <Row label="Colour"><Color value={style.colors.background} onChange={(v) => up("c-bg", (s) => (s.colors.background = v))} /></Row>
            <Row label="Opacity"><Slider value={style.background.opacity} min={0} max={1} step={0.05} fmt={pct} onChange={(v) => up("bg-o", (s) => (s.background.opacity = v))} /></Row>
            <Row label="Radius"><Slider value={style.background.radius} min={0} max={0.5} step={0.02} onChange={(v) => up("bg-r", (s) => (s.background.radius = v))} /></Row>
            <Row label="Padding"><Slider value={style.background.padX} min={0} max={0.8} step={0.02} onChange={(v) => up("bg-p", (s) => (s.background.padX = v))} /></Row>
          </>
        )}
      </Section>
      <Section title="Layout">
        <Row label="Words / caption" hint="Maximum words grouped into one caption">
          <Slider value={style.layout.maxWords} min={1} max={14} step={1} onChange={(v) => up("maxw", (s) => (s.layout.maxWords = v))} />
        </Row>
        <Row label="Chars / line"><Slider value={style.layout.maxCharsPerLine} min={6} max={42} step={1} onChange={(v) => up("maxc", (s) => (s.layout.maxCharsPerLine = v))} /></Row>
        <Row label="Max lines"><Slider value={style.layout.maxLines} min={1} max={3} step={1} onChange={(v) => up("maxl", (s) => (s.layout.maxLines = v))} /></Row>
        <Row label="Vertical" hint="Or drag captions on the preview"><Slider value={style.layout.y} min={0.05} max={0.95} step={0.005} fmt={pct} onChange={(v) => up("y", (s) => (s.layout.y = v))} /></Row>
        <Row label="Max width"><Slider value={style.layout.width} min={0.4} max={1} step={0.01} fmt={pct} onChange={(v) => up("w", (s) => (s.layout.width = v))} /></Row>
      </Section>
      {style.hero && (
        <Section title="Keywords">
          <Row label="Auto pick" hint="Automatically turn the key word of a caption into a big hero word">
            <Select value={style.hero.auto} options={[["keywords", "On"], ["off", "Only words I mark"]]} onChange={(v) => up("h-auto", (s) => (s.hero!.auto = v))} />
          </Row>
          <Row label="How often" hint="Share of captions that get an automatic keyword">
            <Slider value={style.hero.rate} min={0.1} max={1} step={0.05} fmt={pct} onChange={(v) => up("h-rate", (s) => (s.hero!.rate = v))} />
          </Row>
          <Row label="Font">
            <Select value={firstFamily(style.hero.family)} options={FONTS} onChange={(v) => up("h-font", (s) => (s.hero!.family = stack(v)))} />
          </Row>
          <Row label="Size"><Slider value={style.hero.scale} min={1} max={4} step={0.05} fmt={(v) => `${v.toFixed(1)}×`} onChange={(v) => up("h-scale", (s) => (s.hero!.scale = v))} /></Row>
          <Row label="Colour"><Color value={style.hero.colors[0] ?? "#ffffff"} onChange={(v) => up("h-col", (s) => (s.hero!.colors = [v, ...s.hero!.colors.slice(1)]))} /></Row>
          <Row label="Glow"><Slider value={style.hero.glow.strength} min={0} max={3} step={1} onChange={(v) => up("h-glow", (s) => { s.hero!.glow.strength = v; if (v > 0 && !s.hero!.glow.blur) s.hero!.glow.blur = 0.3; })} /></Row>
          <Row label="Case">
            <Select value={style.hero.caseMode} options={[["as-is", "As typed"], ["upper", "UPPERCASE"], ["lower", "lowercase"]]} onChange={(v) => up("h-case", (s) => (s.hero!.caseMode = v as "upper"))} />
          </Row>
          <Row label="Own line">
            <Select value={style.hero.ownLine ? "yes" : "no"} options={[["yes", "Own line"], ["no", "Inline (stacked)"]]} onChange={(v) => up("h-line", (s) => (s.hero!.ownLine = v === "yes"))} />
          </Row>
        </Section>
      )}
      <Section title="Animation">
        <Row label="Reveal">
          <Select value={style.motion.display} options={[["phrase", "Whole phrase"], ["word-reveal", "Word by word"], ["typewriter", "Typewriter"]]} onChange={(v) => up("display", (s) => (s.motion.display = v))} />
        </Row>
        <Row label="Phrase in"><Select value={style.motion.entrance.type} options={ANIMS} onChange={(v) => anim("entrance", v)} /></Row>
        {style.motion.display === "word-reveal" && <Row label="Word in"><Select value={style.motion.word.type} options={ANIMS} onChange={(v) => anim("word", v)} /></Row>}
        <Row label="Speed"><Slider value={style.motion.entrance.duration} min={0.05} max={0.6} step={0.01} fmt={(v) => `${Math.round(v * 1000)}ms`} onChange={(v) => up("dur", (s) => { s.motion.entrance.duration = v; s.motion.word.duration = Math.max(0.05, v * 1.3); })} /></Row>
        <Row label="Active pop"><Slider value={style.motion.active.scale} min={1} max={1.5} step={0.01} fmt={(v) => `${v.toFixed(2)}×`} onChange={(v) => up("pop", (s) => (s.motion.active.scale = v))} /></Row>
        <Row label="Highlight">
          <Select
            value={!style.motion.active.color ? "off" : style.motion.active.progress === "wipe" ? "wipe" : style.motion.active.keep ? "keep" : "snap"}
            options={[["off", "Off"], ["snap", "Active word"], ["keep", "Spoken words stay lit"], ["wipe", "Karaoke wipe"]]}
            onChange={(v) => up("hl", (s) => {
              s.motion.active.color = v !== "off";
              s.motion.active.progress = v === "wipe" ? "wipe" : "snap";
              s.motion.active.keep = v === "keep" || v === "wipe";
            })}
          />
        </Row>
        <Row label="Emphasis pop"><Slider value={style.motion.emphasis.scale} min={1} max={1.6} step={0.01} fmt={(v) => `${v.toFixed(2)}×`} onChange={(v) => up("emph", (s) => (s.motion.emphasis.scale = v))} /></Row>
        <Row label="Hold after"><Slider value={style.motion.hold} min={0} max={1} step={0.05} fmt={(v) => `${v.toFixed(2)}s`} onChange={(v) => up("hold", (s) => (s.motion.hold = v))} /></Row>
      </Section>
    </div>
  );
}
