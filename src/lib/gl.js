// The preview compositor (WebGL2). Each clip is a textured quad drawn with its transform; a
// clip's colour effects are one 3D LUT sampled on the GPU, its picture effects are shader passes;
// effect clips process everything drawn before them; transitions mix two layers with the same
// formulas as ffmpeg's xfade, which the exporter uses. Everything is premultiplied alpha.
import { pictureFx, whipSigma, WHIP_SIGMA, transitionById } from '@cutline/engine';

const VS = `#version 300 es
in vec2 aPos;
uniform mat3 uMat;
uniform vec2 uTarget;
out vec2 vUv;
void main() {
  vec3 p = uMat * vec3(aPos, 1.0);
  vUv = aPos;
  vec2 c = p.xy / uTarget * 2.0 - 1.0;
  gl_Position = vec4(c.x, -c.y, 0.0, 1.0);
}`;

const QUAD_FS = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 vUv;
uniform sampler2D uTex;
uniform sampler3D uLut;
uniform float uFlip, uOpacity, uLutOn, uLutN;
uniform int uKeyMode; // green screen: 0 off, 1 by hue, 2 by RGB distance (keyOf in effects.js)
uniform vec3 uKeyRgb;
uniform vec2 uKeyUv;
uniform vec4 uKey; // reach, soft edge, colour cast, 1 = green 2 = blue
out vec4 o;
vec4 src(vec2 p) { return texture(uTex, vec2(p.x, uFlip > 0.5 ? 1.0 - p.y : p.y)); }
vec3 un(vec4 c) { return c.a > 0.0 ? c.rgb / c.a : vec3(0.0); }
vec2 uvOf(vec3 c) { return vec2(dot(c, vec3(-0.168736, -0.331264, 0.5)), dot(c, vec3(0.5, -0.418688, -0.081312))); }
void main() {
  vec4 c = src(vUv);
  if (uKeyMode > 0) {
    vec3 s = un(c);
    float d = 0.0;
    if (uKeyMode == 1) { // the average of the pixel and its neighbours, as ffmpeg's chromakey does
      vec2 dx = dFdx(vUv), dy = dFdy(vUv);
      for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) d += distance(uvOf(un(src(vUv + float(x) * dx + float(y) * dy))), uKeyUv) / 1.41421356;
      d /= 9.0;
    } else d = distance(s, uKeyRgb) / 1.7320508;
    if (uKey.w > 1.5) s.b -= max(s.b - (s.r + s.g) * 0.5, 0.0) * uKey.z;
    else s.g -= max(s.g - (s.r + s.b) * 0.5, 0.0) * uKey.z;
    float a = c.a * clamp((d - uKey.x) / uKey.y, 0.0, 1.0);
    c = vec4(s * a, a);
  }
  if (uLutOn > 0.5 && c.a > 0.0) {
    vec3 s = clamp(c.rgb / c.a, 0.0, 1.0);
    s = texture(uLut, (s * (uLutN - 1.0) + 0.5) / uLutN).rgb;
    c.rgb = s * c.a;
  }
  o = c * uOpacity;
}`;

// full-target passes over a texture of the same size (both stored bottom row first)
const PASS_FS = `#version 300 es
precision highp float;
uniform sampler2D uTex, uTex2;
uniform vec2 uSize, uDir;
uniform int uMode;
uniform float uSigma, uAmount, uSeed, uMix;
out vec4 o;
vec4 at(vec2 px) { return texture(uTex, px / uSize); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + uSeed) * 43758.5453); }
void main() {
  vec2 px = gl_FragCoord.xy;
  vec4 c = at(px);
  if (uMode == 1) { // gaussian blur along uDir
    float r = ceil(uSigma * 3.0);
    float taps = min(r, 48.0), st = r / max(taps, 1.0);
    vec4 acc = vec4(0.0); float ws = 0.0;
    for (int i = -48; i <= 48; i++) {
      float fi = float(i);
      if (abs(fi) > taps) continue;
      float x = fi * st, w = exp(-x * x / (2.0 * uSigma * uSigma));
      acc += w * at(px + uDir * x); ws += w;
    }
    o = acc / ws;
  } else if (uMode == 2) { // RGB split: red from the right, blue from the left
    vec4 r = at(px + vec2(uAmount, 0.0)), b = at(px - vec2(uAmount, 0.0));
    o = vec4(r.r, c.g, b.b, c.a);
  } else if (uMode == 3) { // vignette, as ffmpeg's: cos(angle * d)^4
    float d = length(px - uSize * 0.5) / length(uSize * 0.5);
    float f = d > 1.0 ? 0.0 : pow(cos(uAmount * d), 4.0);
    o = vec4(c.rgb * f, c.a);
  } else if (uMode == 4) { // grain
    float n = (hash(floor(px)) - 0.5) * 2.0 * uAmount / 255.0;
    o = vec4(clamp(c.rgb + n * c.a, 0.0, c.a), c.a);
  } else if (uMode == 5) { // unsharp mask on brightness, 5x5
    vec3 acc = vec3(0.0);
    for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) acc += at(px + vec2(x, y)).rgb;
    float d = luma(c.rgb) - luma(acc / 25.0);
    o = vec4(clamp(c.rgb + uAmount * d * c.a, 0.0, c.a), c.a);
  } else if (uMode == 6) { // screen a blurred copy over the picture (glow)
    vec4 g = texture(uTex2, px / uSize);
    vec3 s = 1.0 - (1.0 - c.rgb) * (1.0 - g.rgb);
    o = vec4(mix(c.rgb, s, uMix), c.a);
  } else {
    o = c;
  }
}`;

// ffmpeg xfade; progress p goes from 1 to 0. Colours are mixed unpremultiplied, as xfade does.
const TRANS_FS = `#version 300 es
precision highp float;
uniform sampler2D uA, uB;
uniform vec2 uSize;
uniform float uP;
uniform int uType;
out vec4 o;
#define PI 3.14159265
vec4 un(vec4 c) { return c.a > 0.0 ? vec4(c.rgb / c.a, c.a) : vec4(0.0); }
vec4 A(vec2 q) { return un(texture(uA, vec2((q.x + 0.5) / uSize.x, 1.0 - (q.y + 0.5) / uSize.y))); }
vec4 B(vec2 q) { return un(texture(uB, vec2((q.x + 0.5) / uSize.x, 1.0 - (q.y + 0.5) / uSize.y))); }
vec4 mx(vec4 a, vec4 b, float m) { return a * m + b * (1.0 - m); }
float ss(float e0, float e1, float x) { float t = clamp((x - e0) / (e1 - e0), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
float frand(vec2 q) { float r = sin(q.x * 12.9898 + q.y * 78.233) * 43758.545; return r - floor(r); }
void main() {
  float w = uSize.x, h = uSize.y, p = uP;
  vec2 q = vec2(floor(gl_FragCoord.x), h - 1.0 - floor(gl_FragCoord.y));
  float x = q.x, y = q.y;
  vec4 a = A(q), b = B(q), r;
  if (uType == 0) r = mx(a, b, p);
  else if (uType == 1 || uType == 2) {
    vec4 bg = uType == 1 ? vec4(0, 0, 0, 1) : vec4(1, 1, 1, 1);
    r = mx(mx(a, bg, ss(0.8, 1.0, p)), mx(bg, b, ss(0.2, 1.0, p)), p);
  } else if (uType == 3 || uType == 5) { float z = floor(-p * w); float zx = z + x; float zz = mod(zx, w); r = (zx >= 0.0 && zx < w) ? B(vec2(zz, y)) : A(vec2(zz, y)); }
  else if (uType == 4 || uType == 6) { float z = floor(p * w); float zx = z + x; float zz = mod(zx, w); r = (zx >= 0.0 && zx < w) ? B(vec2(zz, y)) : A(vec2(zz, y)); }
  else if (uType == 7) { float z = floor(-p * h); float zy = z + y; float zz = mod(zy, h); r = (zy >= 0.0 && zy < h) ? B(vec2(x, zz)) : A(vec2(x, zz)); }
  else if (uType == 8) { float z = floor(p * h); float zy = z + y; float zz = mod(zy, h); r = (zy >= 0.0 && zy < h) ? B(vec2(x, zz)) : A(vec2(x, zz)); }
  else if (uType == 9) { float zf = ss(0.5, 1.0, p); vec2 u = 0.5 + (vec2(x / w, y / h) - 0.5) * zf; vec4 zv = A(ceil(u * (uSize - 1.0))); r = mx(zv, b, ss(0.0, 0.5, p)); }
  else if (uType == 10) r = x > floor(w * p) ? b : a;
  else if (uType == 11) r = x > floor(w * (1.0 - p)) ? a : b;
  else if (uType == 12) r = y > floor(h * p) ? b : a;
  else if (uType == 13) r = y > floor(h * (1.0 - p)) ? a : b;
  else if (uType == 14) r = mx(b, a, ss(0.0, 1.0, 1.0 + x / w - p * 2.0));
  else if (uType == 15) r = mx(b, a, ss(0.0, 1.0, 1.0 + (w - 1.0 - x) / w - p * 2.0));
  else if (uType == 16) { float z = length(vec2(w, h) * 0.5); r = mx(a, b, ss(0.0, 1.0, length(vec2(x - w / 2.0, y - h / 2.0)) / z + (p - 0.5) * 3.0)); }
  else if (uType == 17) { float z = length(vec2(w, h) * 0.5); r = mx(b, a, ss(0.0, 1.0, length(vec2(x - w / 2.0, y - h / 2.0)) / z + (0.5 - p) * 3.0)); }
  else if (uType == 18) r = mx(b, a, ss(0.0, 1.0, atan(x - w / 2.0, y - h / 2.0) - (p - 0.5) * (PI * 2.5)));
  else if (uType == 19) r = mx(b, a, ss(0.0, 1.0, 2.0 - abs((y - h / 2.0) / (h / 2.0)) - p * 2.0));
  else if (uType == 20) r = mx(b, a, ss(0.0, 1.0, 2.0 - abs((x - w / 2.0) / (w / 2.0)) - p * 2.0));
  else if (uType == 21) r = mx(b, a, ss(0.0, 1.0, 1.0 + x / w * y / h - p * 2.0));
  else if (uType == 22) r = (frand(q) * 2.0 + p * 2.0 - 1.5) >= 0.5 ? a : b;
  else if (uType == 23) {
    float d = min(p, 1.0 - p), dist = ceil(d * 50.0) / 50.0, sq = 2.0 * dist * min(w, h) / 20.0;
    vec2 s = dist > 0.0 ? min(floor(q / sq) * sq + sq / 2.0, uSize - 1.0) : q;
    r = mx(A(s), B(s), p);
  } else r = mx(a, b, p);
  o = vec4(r.rgb * r.a, r.a);
}`;

function compile(gl, vs, fs) {
  const mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  const p = gl.createProgram();
  gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
  gl.bindAttribLocation(p, 0, 'aPos');
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = new Proxy({}, { get: (c, k) => (k in c ? c[k] : (c[k] = gl.getUniformLocation(p, k))) });
  return { p, u };
}

export class Compositor {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, alpha: false, antialias: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error('WebGL2 is not available, so the preview cannot be drawn.');
    this.gl = gl; this.canvas = canvas;
    this.quad = compile(gl, VS, QUAD_FS);
    this.pass = compile(gl, VS, PASS_FS);
    this.trans = compile(gl, VS, TRANS_FS);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.pool = new Map(); this.used = [];
    this.tex = new WeakMap(); // element -> texture
    this.ver = new WeakMap(); // canvas -> the __ver last uploaded
    this.luts = new Map(); // key -> 3D texture
    this.dummy3d = this.lut3d({ size: 2, data: new Float32Array(24) });
    this.frame = 0;
  }

  // ── buffers ──
  fbo(w, h) {
    const gl = this.gl, k = `${w}x${h}`;
    let f = this.pool.get(k)?.pop();
    if (!f) {
      const tex = this.newTex();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      f = { fb, tex, w, h, k };
    }
    this.used.push(f);
    return f;
  }
  release() { for (const f of this.used) { if (!this.pool.has(f.k)) this.pool.set(f.k, []); this.pool.get(f.k).push(f); } this.used = []; }
  newTex() {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  // a video or image element as a texture (videos are uploaded every frame)
  source(el) {
    const gl = this.gl;
    const isVideo = el.tagName === 'VIDEO', isCanvas = el.tagName === 'CANVAS';
    if (isVideo ? el.readyState < 2 || !el.videoWidth : isCanvas ? !(el.width > 0 && el.height > 0) : !(el.complete && el.naturalWidth)) return null;
    let t = this.tex.get(el);
    const fresh = !t;
    if (fresh) { t = this.newTex(); this.tex.set(el, t); }
    gl.bindTexture(gl.TEXTURE_2D, t);
    // a canvas (captions) is uploaded again only when its pixels changed: it bumps __ver when they do
    const stale = isCanvas && this.ver.get(el) !== el.__ver;
    if (isVideo || fresh || stale) {
      if (isCanvas) this.ver.set(el, el.__ver);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, !isVideo);
      try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, el); } catch { return null; }
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    }
    return t;
  }
  lut3d({ size, data }) {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, t);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, p, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const rgba = new Float32Array(size * size * size * 4);
    for (let i = 0, j = 0; i < data.length; i += 3, j += 4) { rgba[j] = data[i]; rgba[j + 1] = data[i + 1]; rgba[j + 2] = data[i + 2]; rgba[j + 3] = 1; }
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, size, size, size, 0, gl.RGBA, gl.FLOAT, rgba);
    return { t, size };
  }
  // the clip's colour LUT, built once per distinct set of colour effects
  lutFor(key, build) {
    if (!key) return null;
    if (this.luts.has(key)) return this.luts.get(key);
    const L = build();
    const v = L ? this.lut3d(L) : null;
    if (this.luts.size > 64) { const [k0, v0] = this.luts.entries().next().value; if (v0) this.gl.deleteTexture(v0.t); this.luts.delete(k0); }
    this.luts.set(key, v);
    return v;
  }

  // ── drawing ──
  target(f) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, f ? f.fb : null);
    const w = f ? f.w : this.canvas.width, h = f ? f.h : this.canvas.height;
    gl.viewport(0, 0, w, h);
    return [w, h];
  }
  clear(f, rgba = [0, 0, 0, 0]) { const gl = this.gl; this.target(f); gl.disable(gl.BLEND); gl.clearColor(...rgba); gl.clear(gl.COLOR_BUFFER_BIT); }
  // draw a texture as a quad: mat maps the unit square to target pixels (y down)
  drawQuad(dst, tex, mat, { flip = 0, opacity = 1, lut = null, key = null, blend = true } = {}) {
    const gl = this.gl, { p, u } = this.quad;
    const [w, h] = this.target(dst);
    gl.useProgram(p);
    if (blend) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); } else gl.disable(gl.BLEND);
    gl.uniformMatrix3fv(u.uMat, false, mat);
    gl.uniform2f(u.uTarget, w, h);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(u.uTex, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_3D, (lut || this.dummy3d).t); gl.uniform1i(u.uLut, 1);
    gl.uniform1f(u.uLutOn, lut ? 1 : 0); gl.uniform1f(u.uLutN, lut ? lut.size : 2);
    gl.uniform1i(u.uKeyMode, key ? (key.mode === 'hue' ? 1 : 2) : 0);
    if (key) { gl.uniform3f(u.uKeyRgb, ...key.rgb); gl.uniform2f(u.uKeyUv, ...key.uv); gl.uniform4f(u.uKey, key.sim, key.blend, key.spill, key.spillOf === 'blue' ? 2 : 1); }
    gl.uniform1f(u.uFlip, flip); gl.uniform1f(u.uOpacity, opacity);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  full(w, h) { return [w, 0, 0, 0, h, 0, 0, 0, 1]; }
  runPass(src, mode, uni = {}, src2 = null) {
    const gl = this.gl, { p, u } = this.pass;
    const dst = this.fbo(src.w, src.h);
    this.target(dst);
    gl.disable(gl.BLEND);
    gl.useProgram(p);
    gl.uniformMatrix3fv(u.uMat, false, this.full(src.w, src.h));
    gl.uniform2f(u.uTarget, src.w, src.h); gl.uniform2f(u.uSize, src.w, src.h);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src.tex); gl.uniform1i(u.uTex, 0);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, (src2 || src).tex); gl.uniform1i(u.uTex2, 2);
    gl.uniform1i(u.uMode, mode);
    gl.uniform2f(u.uDir, ...(uni.dir || [1, 0]));
    gl.uniform1f(u.uSigma, Math.max(0.01, uni.sigma || 0)); gl.uniform1f(u.uAmount, uni.amount || 0);
    gl.uniform1f(u.uSeed, uni.seed || 0); gl.uniform1f(u.uMix, uni.mix ?? 1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return dst;
  }
  blur(f, sx, sy) {
    if (sx > 0.05) f = this.runPass(f, 1, { dir: [1, 0], sigma: sx });
    if (sy > 0.05) f = this.runPass(f, 1, { dir: [0, 1], sigma: sy });
    return f;
  }
  // picture effects on a buffer; k = buffer pixels per project pixel
  applyFx(f, fx, k) {
    for (const e of fx) {
      if (e.type === 'blur') f = this.blur(f, e.amount * k, e.amount * k);
      else if (e.type === 'motionblur') f = e.dir === 'v' ? this.blur(f, 0, e.amount * k) : this.blur(f, e.amount * k, 0);
      else if (e.type === 'rgbsplit') f = this.runPass(f, 2, { amount: Math.round(e.amount * k) });
      else if (e.type === 'vignette') f = this.runPass(f, 3, { amount: e.amount * Math.PI / 2 });
      else if (e.type === 'grain') f = this.runPass(f, 4, { amount: e.amount, seed: (this.frame % 997) * 1.37 });
      else if (e.type === 'sharpen') f = this.runPass(f, 5, { amount: e.amount });
      else if (e.type === 'glow') { const g = this.blur(f, e.radius * k, e.radius * k); f = this.runPass(f, 6, { mix: e.mix }, g); }
    }
    return f;
  }

  // one clip: L = { el, bw, bh, cx, cy, scale, rotation, opacity, lut, fx } in project pixels
  drawLayer(dst, L, k) {
    const tex = L.el && this.source(L.el);
    if (!tex || !(L.opacity > 0)) return;
    const bw = Math.max(1, L.bw * k), bh = Math.max(1, L.bh * k);
    let src = tex, flip = 0, lut = L.lut, key = L.key, fh = Boolean(L.mirror?.h), fv = Boolean(L.mirror?.v); // mirrored before effects, as in the export
    if (L.fx?.length) {
      let f = this.fbo(Math.max(2, Math.round(bw)), Math.max(2, Math.round(bh)));
      this.clear(f);
      this.drawQuad(f, tex, [fh ? -f.w : f.w, 0, 0, 0, fv ? -f.h : f.h, 0, fh ? f.w : 0, fv ? f.h : 0, 1], { lut, key, blend: false });
      f = this.applyFx(f, L.fx, f.w / L.bw);
      src = f.tex; flip = 1; lut = key = null; fh = fv = false;
    }
    const w = bw * L.scale, h = bh * L.scale, r = (L.rotation * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
    // a negative axis draws the picture mirrored around its own centre
    const mw = fh ? -w : w, mh = fv ? -h : h;
    const a = c * mw, b = s * mw, cc = -s * mh, d = c * mh;
    const cx = L.cx * k, cy = L.cy * k;
    this.drawQuad(dst, src, [a, b, 0, cc, d, 0, cx - 0.5 * (a + cc), cy - 0.5 * (b + d), 1], { flip, opacity: L.opacity, lut, key });
  }

  // plan: [{ type: 'layer', ...L } | { type: 'adjust', lut, fx, mix } | { type: 'transition', kind, p, a, b }]
  render(plan, { projectW, bg = [0, 0, 0] }) {
    const gl = this.gl, W = this.canvas.width, H = this.canvas.height, k = W / projectW;
    this.frame++;
    let main = this.fbo(W, H);
    this.clear(main, [...bg, 1]);
    for (const it of plan) {
      if (it.type === 'layer') this.drawLayer(main, it, k);
      else if (it.type === 'adjust') {
        if (!(it.mix > 0) || (!it.lut && !it.fx?.length)) continue;
        let f = this.fbo(W, H);
        this.drawQuad(f, main.tex, this.full(W, H), { flip: 1, lut: it.lut, blend: false });
        f = this.applyFx(f, it.fx || [], k);
        this.drawQuad(main, f.tex, this.full(W, H), { flip: 1, opacity: Math.min(1, it.mix) });
      } else if (it.type === 'transition') {
        const A = this.fbo(W, H), B = this.fbo(W, H);
        this.clear(A); this.clear(B);
        if (it.a) this.drawLayer(A, it.a, k);
        if (it.b) this.drawLayer(B, it.b, k);
        const def = transitionById(it.kind) || transitionById('fade');
        let T = this.fbo(W, H);
        this.target(T);
        gl.disable(gl.BLEND);
        const { p, u } = this.trans;
        gl.useProgram(p);
        gl.uniformMatrix3fv(u.uMat, false, this.full(W, H));
        gl.uniform2f(u.uTarget, W, H); gl.uniform2f(u.uSize, W, H);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, A.tex); gl.uniform1i(u.uA, 0);
        gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, B.tex); gl.uniform1i(u.uB, 2);
        gl.uniform1f(u.uP, it.p); gl.uniform1i(u.uType, def.code);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        if (def.whip) { const s = whipSigma(1 - it.p) * WHIP_SIGMA * (it.shortSide / 1080) * k; if (s > 0) T = this.blur(T, s, 0); }
        this.drawQuad(main, T.tex, this.full(W, H), { flip: 1 });
      }
    }
    this.clear(null, [0, 0, 0, 1]);
    this.drawQuad(null, main.tex, this.full(W, H), { flip: 1, blend: false });
    this.release();
  }
}
