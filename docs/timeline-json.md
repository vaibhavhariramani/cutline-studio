# Timeline JSON (`captioner.timeline/v1`)

Editor-neutral export for NLE integrations (Cutline Studio, Resolve scripts, CapCut tooling).
Produce it with `captioner subs project.captioner.json --format json -o captions.json` or Export → Timeline JSON.

```jsonc
{
  "schema": "captioner.timeline/v1",
  "frame": { "width": 1080, "height": 1920 },   // coordinate space the style is designed for
  "language": "hi",
  "style": { /* full CaptionStyle: font, colors, stroke, shadow, glow, background, layout, motion */ },
  "captions": [
    {
      "id": "g_w_…",
      "start": 1.25,                               // seconds
      "end": 2.80,
      "text": "yeh bilkul next level hai",
      "words": [
        { "id": "w_…", "start": 1.25, "end": 1.62, "text": "yeh", "confidence": 0.96, "emphasis": false, "originalText": "यह" }
      ]
    }
  ]
}
```

Notes for integrators:

- Times are seconds from the start of the source media. Words never overlap and are sorted.
- `confidence` is present only if the transcription engine reported it.
- `originalText` holds the text as first transcribed (for example Devanagari before Roman transliteration).
- To reproduce the exact animation, use `@captioner/core`'s `CaptionRenderer` with a Canvas 2D context.
  Animation state is a pure function of time, so `renderer.draw(ctx, t, frame)` is safe to call for any frame in any order.
