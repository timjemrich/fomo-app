// The crowd raises the map itself. Where people are, the ground swells: streets, water and street names climb with it,
// lit from the north-west like a printed relief map, and warm up the higher it gets.
//
// How: the map is drawn flat first. This layer then takes that finished picture and lays it over a sheet that is pushed up
// where the crowds are, so it is the same map, not a shape placed on top. Every busy place adds a little height around it and
// the heights run together, so the land takes the shape of the night: a ridge along a busy street, a lone rise at an arena.
import type { CustomLayerInterface, Map as MlMap } from 'maplibre-gl';

export interface Hill { id: string; lng: number; lat: number; step: number; weight: number; }   // step: 2 Lively, 3 Busy, 4 Packed; weight: rank
export interface HillLayer extends CustomLayerInterface { setHills(list: Hill[]): void; wake(): void; lift(lng: number, lat: number): number; }

const MAX = 40;                                   // the busiest places in view; older phones allow few numbers per shader
const COLS = 150, ROWS = 300, CELL = 6;           // the sheet, in screen points
const PUSH = [0, 0, .10, .30, .80], WIDE = [0, 0, 32, 39, 46];   // how much each level adds, and how far it reaches
const PEAK = 88;                                 // the highest the land can go
const DOTS = [0, 0, 4, 9, 16];                    // moving dots per level, seen up close. A texture of the level, not a head count.
const REST = 25000;                               // stop animating after this long without a touch, to spare the battery
const mx = (lng: number) => (lng + 180) / 360;
const my = (lat: number) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;

// The same land in both places: on the graphics chip for drawing, and here for standing the names on it.
const perm = (x: number) => ((34 * x + 10) * x) % 289;
const vnoise = (x: number, y: number) => { const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy); const m = (n: number) => ((n % 289) + 289) % 289, h = (a: number, b: number) => perm(perm(m(a)) + m(b)) / 289; const a = h(ix, iy), b = h(ix + 1, iy), c = h(ix, iy + 1), d = h(ix + 1, iy + 1); return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy; };
const LAND = `uniform vec4 v[${MAX}]; uniform vec3 geo; uniform float peak;
float perm(float x) { return mod((34.0 * x + 10.0) * x, 289.0); }
float hash(vec2 i) { i = mod(i, 289.0); return perm(perm(i.x) + i.y) / 289.0; }
float vnoise(vec2 p) { vec2 i = floor(p), f = p - i, u = f * f * (3.0 - 2.0 * f); float a = hash(i), b = hash(i + vec2(1., 0.)), c = hash(i + vec2(0., 1.)), d = hash(i + vec2(1., 1.)); return a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y; }
float land(vec2 q) { float s = 0.0;
  for (int i = 0; i < ${MAX}; i++) { if (v[i].z > 0.0) { float r = length(q - v[i].xy) / v[i].w; if (r < 3.4) { float k = max(0.0, 1.0 - r / 3.4); s += v[i].z * k * k / (1.0 + r * r * 1.3); } } }
  if (s < 0.002) return 0.0;
  vec2 g = q * geo.z + geo.xy; float n = vnoise(g) * .62 + vnoise(g * 2.0 + 17.0) * .38;
  return peak * (1.0 - exp(-s * (.72 + .62 * n))); }`;
const VS = `attribute vec2 a; uniform mat4 m; uniform vec2 at; ${LAND} varying float h, sh; varying vec2 sl; varying vec3 flat0;
void main() { vec2 p = a + at; h = land(p); vec4 c = m * vec4(p, 0.0, 1.0); flat0 = c.xyw;
  if (h > 0.0) { sl = vec2(land(p + vec2(4.0, 0.0)) - h, land(p + vec2(0.0, 4.0)) - h) / 4.0; float up = max(land(p + vec2(-20.0, -13.0)) - 13.0, land(p + vec2(-38.0, -25.0)) - 25.0); sh = clamp((up - h) / 16.0, 0.0, 1.0); } else { sl = vec2(0.0); sh = 0.0; }
  gl_Position = m * vec4(p, h, 1.0); }`;
const FS = `#extension GL_OES_standard_derivatives : enable
precision highp float; uniform sampler2D pic; uniform float dark, peak; varying float h, sh; varying vec2 sl; varying vec3 flat0;
void main() { if (h < 0.12) discard; vec3 M = texture2D(pic, flat0.xy / flat0.z * .5 + .5).rgb;
  float t = clamp(h / peak, 0., 1.), warm = smoothstep(.03, .95, t);
  vec3 n = normalize(vec3(-sl * 1.15, 1.)), sun = normalize(vec3(-.62, -.42, .82)); float l = dot(n, sun) - sun.z;   // 0 on flat ground
  vec3 lo = vec3(1., .89, .64), mid = vec3(1., .72, .38), hi = vec3(.96, .42, .20);
  vec3 ink = warm < .5 ? mix(lo, mid, warm * 2.) : mix(mid, hi, warm * 2. - 1.);
  vec3 day = mix(M, pow(M, vec3(1.9)) * ink, smoothstep(0., .22, t) * .94); day *= 1. + l * (l > 0. ? .30 : .40); day *= mix(vec3(1.), vec3(.88, .80, .74), sh * .5); day += vec3(1., .93, .78) * max(l, 0.) * .16;
  float road = smoothstep(.09, .34, dot(M, vec3(.33))); vec3 gl = mix(vec3(.55, .33, .11), vec3(1., .74, .34), warm);
  vec3 night = M + gl * (smoothstep(0., .6, t) * .42 + road * smoothstep(0., .3, t) * 1.05) * (1. + l * .8); night *= 1. + l * .55; night *= 1. - sh * .45;
  vec3 c = mix(day, night, dark);
  float q = h / 9.5, d = abs(fract(q + .5) - .5), w = fwidth(q); c = mix(c, mix(vec3(.55, .22, .08), vec3(1., .85, .55), dark), (1. - smoothstep(w * .4, w * 1.3, d)) * .17 * smoothstep(6., 16., h) * (1. - smoothstep(.25, .6, w)));
  gl_FragColor = vec4(c, 1.); }`;
const VSP = `attribute vec4 a; attribute vec2 k; uniform mat4 m; uniform float dpr, time; ${LAND} varying float o;
void main() { float h = land(a.xy); gl_Position = m * vec4(a.xy, h + 1.5 + abs(sin(time * (2.0 + k.x) + k.y)) * 1.5, 1.0); o = a.z; gl_PointSize = a.w * dpr; }`;
const FSP = `precision mediump float; varying float o; void main() { float e = 1. - smoothstep(.34, .5, length(gl_PointCoord - .5)); gl_FragColor = vec4(vec3(1.,.985,.94) * e * o, e * o); }`;

export function hillLayer(id: string, dark: boolean, onMove: () => void): HillLayer {
  let map: MlMap | null = null, ready = false, sheet: WebGLProgram, dots: WebGLProgram, grid: WebGLBuffer, index: WebGLBuffer, pos: WebGLBuffer, seed: WebGLBuffer, pic: WebGLTexture, n = 0, tw = 0, th = 0;
  const now = new Map<string, Hill & { size: number }>();   // size eases toward step, so land rises and settles
  let last = 0, touched = performance.now(), timer = 0;
  // what the last frame drew, so names can be stood on it
  let view: { v: Float32Array; geo: number[]; peak: number; world: number; cx: number; cy: number; m: Float32Array; H: number } | null = null;
  const calm = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const P = MAX * DOTS[4], place = new Float32Array(P * 4), rnd = (() => { let s = 9; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
  const ang = Array.from({ length: P }, () => rnd() * 6.283), rad = Array.from({ length: P }, () => Math.sqrt(rnd())), spin = Array.from({ length: P }, () => (rnd() - .5) * .3), dotSize = Array.from({ length: P }, () => 2 + rnd() * 1.6);
  const wakeUp = () => { touched = performance.now(); map?.triggerRepaint(); };
  const program = (g: WebGLRenderingContext, vs: string, fs: string) => {
    if (typeof WebGL2RenderingContext !== 'undefined' && g instanceof WebGL2RenderingContext) {   // newer graphics speak a newer dialect
      vs = '#version 300 es\n' + vs.replace(/attribute /g, 'in ').replace(/varying /g, 'out ');
      fs = '#version 300 es\n' + fs.replace(/#extension.*\n/, '').replace(/varying /g, 'in ').replace(/(precision \w+ float;)/, '$1 out vec4 ink_;').replace(/gl_FragColor/g, 'ink_').replace(/texture2D/g, 'texture');
    }
    const p = g.createProgram()!;
    for (const [type, src] of [[g.VERTEX_SHADER, vs], [g.FRAGMENT_SHADER, fs]] as const) { const s = g.createShader(type)!; g.shaderSource(s, src); g.compileShader(s); if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(s) || 'shader'); g.attachShader(p, s); }
    g.bindAttribLocation(p, 0, 'a'); g.bindAttribLocation(p, 1, 'k'); g.linkProgram(p); if (!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(p) || 'link'); return p;
  };
  const height = (x: number, y: number) => {
    if (!view) return 0; const { v, geo } = view; let s = 0;
    for (let i = 0; i < MAX; i++) { const a = v[i * 4 + 2]; if (a <= 0) continue; const r = Math.hypot(x - v[i * 4], y - v[i * 4 + 1]) / v[i * 4 + 3]; if (r < 3.4) { const k = 1 - r / 3.4; s += a * k * k / (1 + r * r * 1.3); } }
    if (s < .002) return 0; const gx = x * geo[2] + geo[0], gy = y * geo[2] + geo[1]; const n = vnoise(gx, gy) * .62 + vnoise(gx * 2 + 17, gy * 2 + 17) * .38;
    return view.peak * (1 - Math.exp(-s * (.72 + .62 * n)));
  };
  return {
    id, type: 'custom', renderingMode: '3d',
    wake: wakeUp,
    lift(lng, lat) {   // how far up the screen the ground at this spot has risen
      if (!view) return 0; const { m, H } = view, x = mx(lng) * view.world - view.cx, y = my(lat) * view.world - view.cy, h = height(x, y); if (h < .5) return 0;
      const sy = (z: number) => (m[1] * x + m[5] * y + m[9] * z + m[13]) / (m[3] * x + m[7] * y + m[11] * z + m[15]) * .5 * H; return sy(h) - sy(0);
    },
    setHills(list) {
      const keep = new Set(list.map(h => h.id)); now.forEach((h, k) => { if (!keep.has(k)) h.step = 0; });
      for (const h of list) { const o = now.get(h.id); if (o) Object.assign(o, h); else now.set(h.id, { ...h, size: calm ? h.step : 0 }); }
      wakeUp();
    },
    onAdd(m, gl0) {
      map = m; const g = gl0 as WebGLRenderingContext; ready = false;
      try {
        g.getExtension('OES_standard_derivatives'); g.getExtension('OES_element_index_uint');
        sheet = program(g, VS, FS); dots = program(g, VSP, FSP);
        const a = new Float32Array((COLS + 1) * (ROWS + 1) * 2), ix = new Uint32Array(COLS * ROWS * 6); let k = 0;
        for (let j = 0; j <= ROWS; j++) for (let i = 0; i <= COLS; i++) { a[k++] = (i - COLS / 2) * CELL; a[k++] = (j - ROWS * .64) * CELL; }
        k = 0; for (let j = 0; j < ROWS; j++) for (let i = 0; i < COLS; i++) { const o = j * (COLS + 1) + i; ix[k++] = o; ix[k++] = o + 1; ix[k++] = o + COLS + 1; ix[k++] = o + 1; ix[k++] = o + COLS + 2; ix[k++] = o + COLS + 1; }
        n = ix.length; grid = g.createBuffer()!; g.bindBuffer(g.ARRAY_BUFFER, grid); g.bufferData(g.ARRAY_BUFFER, a, g.STATIC_DRAW);
        index = g.createBuffer()!; g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, index); g.bufferData(g.ELEMENT_ARRAY_BUFFER, ix, g.STATIC_DRAW);
        const s = new Float32Array(P * 2); for (let i = 0; i < s.length; i++) s[i] = i % 2 ? rnd() * 6.28 : rnd(); seed = g.createBuffer()!; g.bindBuffer(g.ARRAY_BUFFER, seed); g.bufferData(g.ARRAY_BUFFER, s, g.STATIC_DRAW); pos = g.createBuffer()!;
        pic = g.createTexture()!; tw = th = 0; ready = true;
      } catch (e) { console.warn('hills', e); /* this device cannot draw them: pins still say how busy it is */ }
      m.on('movestart', wakeUp); m.on('touchstart', wakeUp);
    },
    onRemove(m, gl0) { window.clearTimeout(timer); view = null; m.off('movestart', wakeUp); m.off('touchstart', wakeUp); if (!ready) return; ready = false; const g = gl0 as WebGLRenderingContext; g.deleteProgram(sheet); g.deleteProgram(dots); g.deleteTexture(pic); [grid, index, pos, seed].forEach(b => g.deleteBuffer(b)); },
    render(gl0, matrix) {
      if (!ready || !map) return; const g = gl0 as WebGLRenderingContext, t = performance.now(), dt = Math.min(.1, (t - (last || t)) / 1000); last = t;
      let moving = false;
      now.forEach((h, k) => { const d = h.step - h.size; if (Math.abs(d) < .01) { h.size = h.step; if (!h.step) now.delete(k); } else { h.size += d * (calm ? 1 : 1 - Math.exp(-dt * 3.5)); moving = true; } });
      if (!now.size) { if (view) { view = null; onMove(); } return; }
      const z = map.getZoom(), world = 512 * 2 ** z, c = map.getCenter(), cx = mx(c.lng) * world, cy = my(c.lat) * world;
      const grow = (z > 13 ? 2 ** ((z - 13) * .62) : 1) * (z < 11 ? 2 ** ((z - 11) * .8) : 1), peak = PEAK * Math.min(1.5, grow);
      const at = (table: number[], s: number) => { const i = Math.min(3, Math.floor(s)), f = s - i; return table[i] * (1 - f) + table[i + 1] * f; };
      // Everything is measured in screen points from the centre of the map, which keeps the numbers small and exact.
      const near = [...now.values()].map(h => ({ h, x: mx(h.lng) * world - cx, y: my(h.lat) * world - cy })).filter(q => Math.abs(q.x) < COLS * CELL * .7 && q.y > -ROWS * CELL * .72 && q.y < ROWS * CELL * .48).sort((a, b) => b.h.size - a.h.size || b.h.weight - a.h.weight || (a.h.id < b.h.id ? -1 : 1)).slice(0, MAX);
      const v = new Float32Array(MAX * 4); near.forEach((q, i) => v.set([q.x, q.y, at(PUSH, q.h.size), Math.max(1, at(WIDE, Math.max(2, q.h.size)) * grow)], i * 4));
      // The land's own unevenness belongs to the place, so it stays put as the map moves and zooms.
      const cell = 30 * 2 ** (z - 12), geo = [(cx / cell) % 289, (cy / cell) % 289, 1 / cell];
      const M = Array.from(matrix as ArrayLike<number>), m = new Float32Array(16), px = cx / world, py = cy / world;
      for (let r = 0; r < 4; r++) { m[r] = M[r] / world; m[4 + r] = M[4 + r] / world; m[8 + r] = M[8 + r] / world; m[12 + r] = M[r] * px + M[4 + r] * py + M[12 + r]; }
      const H = (g.canvas as HTMLCanvasElement).clientHeight, time = calm ? 0 : (t / 1000) % 1000, dpr = g.drawingBufferWidth / Math.max(1, (g.canvas as HTMLCanvasElement).clientWidth || g.drawingBufferWidth);
      view = { v, geo, peak, world, cx, cy, m, H };
      const use = (p: WebGLProgram) => { g.useProgram(p); const u = (s: string) => g.getUniformLocation(p, s); g.uniformMatrix4fv(u('m'), false, m); g.uniform4fv(u('v'), v); g.uniform3fv(u('geo'), geo); g.uniform1f(u('peak'), peak); g.uniform1f(u('time'), time); g.uniform1f(u('dark'), dark ? 1 : 0); g.uniform1f(u('dpr'), dpr); g.uniform1i(u('pic'), 0); g.uniform2f(u('at'), -(((cx % CELL) + CELL) % CELL), -(((cy % CELL) + CELL) % CELL)); };
      // the finished flat map, as a picture
      const W = g.drawingBufferWidth, Hb = g.drawingBufferHeight; g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, pic);
      if (tw !== W || th !== Hb) { tw = W; th = Hb; g.copyTexImage2D(g.TEXTURE_2D, 0, g.RGBA, 0, 0, W, Hb, 0); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE); }
      else g.copyTexSubImage2D(g.TEXTURE_2D, 0, 0, 0, 0, 0, W, Hb);
      g.enable(g.DEPTH_TEST); g.depthMask(true); g.depthRange(0, 1); g.depthFunc(g.LEQUAL); g.clearDepth(1); g.clear(g.DEPTH_BUFFER_BIT); g.disable(g.STENCIL_TEST); g.disable(g.CULL_FACE); g.disable(g.BLEND);
      use(sheet); g.disableVertexAttribArray(1); g.bindBuffer(g.ARRAY_BUFFER, grid); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0); g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, index); g.drawElements(g.TRIANGLES, n, g.UNSIGNED_INT, 0);
      g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA); g.depthMask(false);
      let count = 0; const up = Math.min(1, Math.max(0, (z - 13.4) * 1.5));   // people appear up close
      if (up > 0) near.forEach((q, i) => { const show = at(DOTS, q.h.size) * up, w = v[i * 4 + 3]; for (let j = 0; j < DOTS[4] && j < show; j++) { const s = (i * 13 + j * 7 + q.h.id.length * 31) % P; const a = ang[s] + (calm ? 0 : time * spin[s]), r = rad[s] * w * .8; place.set([q.x + Math.cos(a) * r, q.y + Math.sin(a) * r, Math.min(1, show - j) * .9, dotSize[s] * Math.min(1.7, grow)], count++ * 4); } });
      if (count) { use(dots); g.bindBuffer(g.ARRAY_BUFFER, pos); g.bufferData(g.ARRAY_BUFFER, place.subarray(0, count * 4), g.DYNAMIC_DRAW); g.vertexAttribPointer(0, 4, g.FLOAT, false, 0, 0); g.bindBuffer(g.ARRAY_BUFFER, seed); g.enableVertexAttribArray(1); g.vertexAttribPointer(1, 2, g.FLOAT, false, 0, 0); g.drawArrays(g.POINTS, 0, count); g.disableVertexAttribArray(1); }
      g.depthMask(true); g.bindTexture(g.TEXTURE_2D, null);
      onMove();
      if (moving) map.triggerRepaint();
      else if (up > 0 && !calm && !document.hidden && t - touched < REST) { window.clearTimeout(timer); timer = window.setTimeout(() => map?.triggerRepaint(), 33); }   // about 30 a second is plenty for the dots; still land costs nothing
    },
  };
}
