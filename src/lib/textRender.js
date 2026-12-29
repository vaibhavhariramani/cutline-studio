// Text clips are drawn to a bitmap with the canvas API. The same bitmap is shown in the preview
// and handed to the exporter, so what you see is what you get.
// Words wrapped in *asterisks* are drawn in the accent colour.
const cache = new Map();
const fontOf = (style, size) => `${style.weight || 700} ${size}px "${style.font || 'Segoe UI'}", "Segoe UI", Arial, sans-serif`;
// a font that finishes loading changes how text already drawn should look
if (typeof document !== 'undefined') document.fonts?.addEventListener?.('loadingdone', () => cache.clear());
// wait for the bundled fonts these texts use (before an export, where nothing is drawn again)
export async function loadTextFonts(styles) {
  if (typeof document === 'undefined' || !document.fonts) return;
  await Promise.all(styles.map((s) => document.fonts.load(fontOf(s, 20), s.content || 'A').catch(() => {})));
  cache.clear();
}

function tokens(content) {
  const out = [];
  for (const line of String(content).split('\n')) {
    const words = [];
    let hot = false;
    for (const part of line.split(/(\*)/)) {
      if (part === '*') { hot = !hot; continue; }
      for (const w of part.split(/(\s+)/)) if (w && !/^\s+$/.test(w)) words.push({ w, hot });
    }
    out.push(words);
  }
  return out;
}

// style: the clip's text settings; scale: project height / 1080; canvasW: project width (for wrapping)
export function renderText(style, scale, canvasW) {
  const key = JSON.stringify([style, scale, canvasW]);
  if (cache.has(key)) return cache.get(key);
  const size = (style.size || 64) * scale;
  const font = fontOf(style, size);
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  g.font = font;
  const space = g.measureText(' ').width;
  const maxW = (style.maxWidth || 0.85) * canvasW;
  // wrap
  const lines = [];
  for (const words of tokens(style.content ?? '')) {
    let cur = [], w = 0;
    for (const t of words) {
      const tw = g.measureText(t.w).width;
      if (cur.length && w + space + tw > maxW) { lines.push({ words: cur, w }); cur = []; w = 0; }
      w += (cur.length ? space : 0) + tw;
      cur.push({ ...t, tw });
    }
    lines.push({ words: cur, w });
  }
  const lineH = size * (style.lineHeight || 1.18);
  const stroke = style.stroke && style.strokeWidth ? style.strokeWidth * scale : 0;
  const padX = style.bg ? size * 0.45 : stroke + size * 0.1, padY = style.bg ? size * 0.28 : stroke + size * 0.1;
  const textW = Math.max(1, ...lines.map((l) => l.w));
  const W = Math.ceil(textW + padX * 2), H = Math.ceil(lines.length * lineH + padY * 2);
  c.width = W; c.height = H;
  g.font = font;
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  if (style.bg) {
    g.fillStyle = style.bg;
    const r = size * 0.22;
    g.beginPath();
    g.roundRect ? g.roundRect(0, 0, W, H, r) : g.rect(0, 0, W, H);
    g.fill();
  }
  if (style.shadow) { g.shadowColor = 'rgba(0,0,0,0.45)'; g.shadowBlur = size * 0.18; g.shadowOffsetY = size * 0.05; }
  lines.forEach((l, i) => {
    const y = padY + lineH * (i + 0.5);
    let x = style.align === 'left' ? padX : style.align === 'right' ? W - padX - l.w : (W - l.w) / 2;
    for (const t of l.words) {
      if (stroke) { g.save(); g.shadowColor = 'transparent'; g.lineWidth = stroke * 2; g.strokeStyle = style.stroke; g.strokeText(t.w, x, y); g.restore(); }
      g.fillStyle = t.hot ? style.accent || '#FCA311' : style.color || '#FFFFFF';
      g.fillText(t.w, x, y);
      x += t.tw + space;
    }
  });
  const out = { url: c.toDataURL('image/png'), width: W, height: H };
  if (cache.size > 800) cache.delete(cache.keys().next().value);
  cache.set(key, out);
  return out;
}
