// Caption clips in the editor: each caption clip draws itself into its own canvas with the captioner engine,
// which the WebGL compositor then layers like any other picture. The same drawing code makes the export's
// caption frames, so captions look the same in the preview and the exported video.
import { CaptionRenderer, stateKey, drawGroup } from '@captioner/core';
import { getGroups } from '@captioner/core';
import * as TL from '@cutline/engine';

// fonts the caption presets use, bundled with the app (no system fonts, no network)
import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/inter/800.css';
import '@fontsource/montserrat/700.css';
import '@fontsource/montserrat/800.css';
import '@fontsource/poppins/600.css';
import '@fontsource/poppins/700.css';
import '@fontsource/poppins/800.css';
import '@fontsource/anton/400.css';
import '@fontsource/playfair-display/500.css';
import '@fontsource/noto-sans-devanagari/600.css';
import '@fontsource/noto-sans-devanagari/700.css';
import '@fontsource/noto-sans-devanagari/800.css';
import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';

const MAX_SHORT = 1080; // caption canvases are drawn at most this big on their short side; the GPU scales them

const entries = new Map(); // clip id -> { canvas, ctx, renderer, data, key, scale, w, h }
let fontEpoch = 0;
const listeners = new Set();
export const onCaptionFontsChanged = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
if (typeof document !== 'undefined' && document.fonts) {
  // a font finishing loading changes text widths: lay captions out again
  document.fonts.addEventListener?.('loadingdone', () => { fontEpoch++; for (const e of entries.values()) e.key = null; for (const fn of listeners) fn(); });
}

function rendererInit(clip) {
  const cd = clip.caption;
  const groups = getGroups({ transcript: { words: cd.words }, grouping: cd.grouping });
  return { words: cd.words, groups, style: cd.style };
}

/**
 * The canvas showing caption clip `clip` at clip-local time `tl`, at the size of a `W`×`H` frame.
 * Returns null when nothing is visible. The canvas carries `__ver`, bumped whenever its pixels change,
 * so the compositor only re-uploads it then.
 */
export function captionCanvas(clip, tl, W, H) {
  if (!clip.caption?.words?.length) return null;
  let e = entries.get(clip.id);
  const scale = Math.min(1, MAX_SHORT / Math.min(W, H));
  if (!e || e.w !== W || e.h !== H) {
    const canvas = e?.canvas || document.createElement('canvas');
    canvas.width = Math.round(W * scale); canvas.height = Math.round(H * scale);
    canvas.__ver = (canvas.__ver || 0) + 1;
    e = { canvas, ctx: canvas.getContext('2d'), renderer: null, data: null, key: null, scale, w: W, h: H, epoch: -1 };
    entries.set(clip.id, e);
  }
  if (e.data !== clip.caption || e.epoch !== fontEpoch) {
    const init = rendererInit(clip);
    if (e.renderer && e.epoch === fontEpoch) e.renderer.set(init); else e.renderer = new CaptionRenderer(init);
    e.data = clip.caption; e.epoch = fontEpoch; e.key = null;
  }
  const frame = { width: W, height: H };
  const ctx = e.ctx;
  ctx.setTransform(e.scale, 0, 0, e.scale, 0, 0);
  const s = e.renderer.stateAt(ctx, tl, frame);
  const key = s ? stateKey(s.state) : '-';
  if (key !== e.key) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, e.canvas.width, e.canvas.height);
    if (s) { ctx.setTransform(e.scale, 0, 0, e.scale, 0, 0); drawGroup(ctx, s.layout, s.state, clip.caption.style); }
    e.key = key;
    e.canvas.__ver = (e.canvas.__ver || 0) + 1;
  }
  return key === '-' ? null : e.canvas;
}

export function forgetCaption(id) { entries.delete(id); }

/**
 * The caption layers of an export, made with the same renderer as the preview: for every caption track, the
 * distinct pictures as PNG bytes and how many frames each is shown for, covering [A0, B0) at `fps`.
 * Frames that look the same (same animation state) share one picture, so a still caption costs one PNG.
 */
export async function captionLayers(project, { width, height, fps, range, onProgress }) {
  const total = TL.projectDuration(project);
  const [A0, B0] = range ? [Math.max(0, range[0]), Math.min(total, range[1])] : [0, total];
  const nFrames = Math.round((B0 - A0) * fps);
  const tracks = project.tracks.filter((t) => t.kind === 'caption' && !t.hidden);
  const out = [];
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d');
  const frame = { width: project.settings.width, height: project.settings.height };
  const k = width / project.settings.width;
  const toPng = () => new Promise((res, rej) => canvas.toBlob((b) => (b ? b.arrayBuffer().then((a) => res(new Uint8Array(a)), rej) : rej(new Error('could not encode a caption frame'))), 'image/png'));
  let done = 0;
  for (const tr of tracks) {
    const clips = project.clips.filter((c) => c.trackId === tr.id && c.kind === 'caption' && c.caption?.words?.length && c.start < B0 && TL.clipEnd(c) > A0);
    if (!clips.length) continue;
    const renderers = new Map(clips.map((c) => [c.id, new CaptionRenderer(rendererInit(c))]));
    const segments = [];
    let lastKey = null;
    for (let f = 0; f < nFrames; f++) {
      const t = A0 + (f + 0.5) / fps; // sample the middle of the frame, like the preview at that time
      const c = clips.find((x) => x.start <= t && TL.clipEnd(x) > t);
      let key = '-', s = null;
      if (c) {
        ctx.setTransform(k, 0, 0, k, 0, 0);
        s = renderers.get(c.id).stateAt(ctx, t - c.start, frame);
        if (s) key = `${c.id}:${stateKey(s.state)}`;
      }
      if (key === lastKey) { segments[segments.length - 1].frames++; continue; }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, width, height);
      if (s) {
        ctx.setTransform(k, 0, 0, k, 0, 0);
        drawGroup(ctx, s.layout, s.state, c.caption.style);
      }
      segments.push({ png: key === '-' ? null : await toPng(), frames: 1 });
      lastKey = key;
      if (++done % 20 === 0) onProgress?.(f / nFrames);
    }
    out.push({ trackId: tr.id, segments });
  }
  // one transparent frame for the stretches without captions
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const blank = out.length ? await toPng() : null;
  return { layers: out, blank };
}
