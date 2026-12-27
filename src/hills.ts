// The crowd as hills: the busier a place, the taller and the more golden its hill. Quiet places have none.
//
// Drawn by the map itself, in the same frame as the streets (like fog.ts), so hills never slide against the ground.
// Sizes are in screen points: a hill reads the same on a whole-city view as on a street view, and only starts to grow
// with the streets once you are close. Where hills meet they blend into a ridge instead of stacking into a tower.
import type { CustomLayerInterface, Map as MlMap } from 'maplibre-gl';

export interface Hill { id: string; lng: number; lat: number; step: number; }   // step: 2 Lively, 3 Busy, 4 Packed
export interface HillLayer extends CustomLayerInterface { setHills(list: Hill[]): void; wake(): void; }

const MAX = 40;                                   // the busiest hills in view; older phones allow few numbers per shader
const COLS = 150, ROWS = 300, CELL = 6;           // the sheet the hills are pushed up from
const DOTS = [0, 0, 10, 22, 42];                  // moving dots per crowd level. A texture of the level, not a head count.
const TALL = [0, 0, 32, 66, 108], WIDE = [0, 0, 22, 27, 33];
const REST = 25000;                               // stop animating after this long without a touch, to spare the battery
const mx = (lng: number) => (lng + 180) / 360;
const my = (lat: number) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;

const HILL = `uniform vec4 v[${MAX}]; uniform float time;
float hill(vec2 q) { float s = 0.0;
  for (int i = 0; i < ${MAX}; i++) { if (v[i].z > 0.5) { float r = length(q - v[i].xy) / v[i].w; if (r < 3.0) { float k = v[i].z * (1.0 + 0.02 * sin(time * 6.0 + float(i) * 1.7)) * exp(-pow(r, 2.3)); s += k * k * k; } } }
  return pow(s, 0.33333); }`;
const VS = `attribute vec2 a; uniform mat4 m; uniform vec2 at; ${HILL} varying float h, l;
void main() { vec2 p = a + at; h = hill(p); float hx = hill(p + vec2(6.0, 0.0)), hy = hill(p + vec2(0.0, 6.0));
  l = dot(normalize(vec3(h - hx, 6.0, h - hy)), normalize(vec3(-0.55, 0.6, 0.35))); gl_Position = m * vec4(p, h + 0.4, 1.0); }`;
const FS = `#extension GL_OES_standard_derivatives : enable
precision highp float; uniform float dark, grow; varying float h, l;
vec3 ramp(float t) { vec3 a = vec3(.84,.32,.12), b = vec3(.94,.44,.15), c = vec3(.98,.68,.25), e = vec3(1.,.90,.60);
  return t < .25 ? mix(a, b, t / .25) : t < .6 ? mix(b, c, (t - .25) / .35) : mix(c, e, clamp((t - .6) / .4, 0., 1.)); }
void main() { float g = h / grow, q = g / 12.5, f = fract(q), aa = fwidth(q) * 1.2;
  float t = clamp((floor(q) + smoothstep(1. - aa, 1., f)) * 12.5 / 112., 0., 1.);
  vec3 c = ramp(t) * (.80 + .34 * l); float line = 1. - smoothstep(0., aa * 1.6, min(f, 1. - f));
  c = mix(c, vec3(1., .95, .80), line * (.30 + .35 * t));
  float al = max(smoothstep(1., 13., g) * (.80 + .16 * t), line * smoothstep(3., 11., g) * .8);
  if (al < .01) discard; gl_FragColor = vec4(c * al, al * mix(1., .92, dark)); }`;
const VSP = `attribute vec4 a; attribute vec2 k; uniform mat4 m; uniform float dpr; ${HILL} varying float o, hh;
void main() { hh = hill(a.xy); gl_Position = m * vec4(a.xy, hh + 2.0 + abs(sin(time * (3.0 + k.x * 2.0) + k.y)) * 2.6, 1.0); o = a.z; gl_PointSize = a.w * dpr; }`;
const FSP = `precision mediump float; uniform float dark; varying float o, hh;
void main() { float e = 1. - smoothstep(.34, .5, length(gl_PointCoord - .5)); vec3 lo = mix(vec3(.72,.22,.12), vec3(1.,.62,.32), dark);
  gl_FragColor = vec4(mix(lo, vec3(1.,.97,.86), smoothstep(3., 12., hh)) * e * o, e * o); }`;

export function hillLayer(id: string, dark: boolean, onLift: (lift: Map<string, number>) => void): HillLayer {
  let map: MlMap | null = null, ready = false, sheet: WebGLProgram, dots: WebGLProgram, grid: WebGLBuffer, index: WebGLBuffer, pos: WebGLBuffer, seed: WebGLBuffer, n = 0;
  const now = new Map<string, Hill & { size: number; goal: number }>();   // size eases toward goal, so hills rise and sink
  let last = 0, touched = performance.now(), timer = 0;
  const calm = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  // people: a fixed scatter, shared by every hill
  const P = MAX * DOTS[4], place = new Float32Array(P * 4), rnd = (() => { let s = 9; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
  const ang = Array.from({ length: P }, () => rnd() * 6.283), rad = Array.from({ length: P }, () => Math.sqrt(rnd())), spin = Array.from({ length: P }, () => (rnd() - .5) * .3), dotSize = Array.from({ length: P }, () => 2 + rnd() * 1.6);
  const wakeUp = () => { touched = performance.now(); map?.triggerRepaint(); };
  const program = (g: WebGLRenderingContext, vs: string, fs: string) => {
    if (typeof WebGL2RenderingContext !== 'undefined' && g instanceof WebGL2RenderingContext) {   // newer graphics speak a newer dialect
      vs = '#version 300 es\n' + vs.replace(/attribute /g, 'in ').replace(/varying /g, 'out ');
      fs = '#version 300 es\n' + fs.replace(/#extension.*\n/, '').replace(/varying /g, 'in ').replace(/(precision \w+ float;)/, '$1 out vec4 ink;').replace(/gl_FragColor/g, 'ink');
    }
    const p = g.createProgram()!;
    for (const [type, src] of [[g.VERTEX_SHADER, vs], [g.FRAGMENT_SHADER, fs]] as const) { const s = g.createShader(type)!; g.shaderSource(s, src); g.compileShader(s); if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(s) || 'shader'); g.attachShader(p, s); }
    g.bindAttribLocation(p, 0, 'a'); g.bindAttribLocation(p, 1, 'k'); g.linkProgram(p); if (!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(p) || 'link'); return p;
  };
  return {
    id, type: 'custom', renderingMode: '3d',
    wake: wakeUp,
    setHills(list) {
      const keep = new Set(list.map(h => h.id));
      now.forEach((h, k) => { if (!keep.has(k)) h.goal = 0; });
      for (const h of list) { const o = now.get(h.id); if (o) { o.goal = h.step; o.lng = h.lng; o.lat = h.lat; } else now.set(h.id, { ...h, size: calm ? h.step : 0, goal: h.step }); }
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
        ready = true;
      } catch (e) { console.warn('hills', e); /* this device cannot draw them: pins still say how busy it is */ }
      m.on('movestart', wakeUp); m.on('touchstart', wakeUp);
    },
    onRemove(m, gl0) { window.clearTimeout(timer); m.off('movestart', wakeUp); m.off('touchstart', wakeUp); if (!ready) return; ready = false; const g = gl0 as WebGLRenderingContext; g.deleteProgram(sheet); g.deleteProgram(dots); [grid, index, pos, seed].forEach(b => g.deleteBuffer(b)); },
    render(gl0, matrix) {
      if (!ready || !map) return; const g = gl0 as WebGLRenderingContext, t = performance.now(), dt = Math.min(.1, (t - (last || t)) / 1000); last = t;
      let moving = false;
      now.forEach((h, k) => { const d = h.goal - h.size; if (Math.abs(d) < .01) { h.size = h.goal; if (!h.goal) now.delete(k); } else { h.size += d * (calm ? 1 : 1 - Math.exp(-dt * 4)); moving = true; } });
      if (!now.size) { onLift(new Map()); return; }
      const z = map.getZoom(), world = 512 * 2 ** z, c = map.getCenter(), cx = mx(c.lng) * world, cy = my(c.lat) * world;
      const grow = (z > 14.4 ? 2 ** ((z - 14.4) * .8) : 1) * (z < 11 ? 2 ** ((z - 11) * .7) : 1);
      const at = (table: number[], s: number) => { const i = Math.min(3, Math.floor(s)), f = s - i; return (table[i] * (1 - f) + table[i + 1] * f) * grow; };
      // Everything is measured in screen points from the centre of the map, which keeps the numbers small and exact.
      const near = [...now.values()].map(h => ({ h, x: mx(h.lng) * world - cx, y: my(h.lat) * world - cy })).filter(q => Math.abs(q.x) < COLS * CELL * .62 && q.y > -ROWS * CELL * .7 && q.y < ROWS * CELL * .42).sort((a, b) => b.h.size - a.h.size || (a.h.id < b.h.id ? -1 : 1)).slice(0, MAX);
      const v = new Float32Array(MAX * 4); near.forEach((q, i) => v.set([q.x, q.y, at(TALL, q.h.size), Math.max(1, at(WIDE, Math.max(2, q.h.size)))], i * 4));
      const M = Array.from(matrix as ArrayLike<number>), m = new Float32Array(16), px = cx / world, py = cy / world;
      for (let r = 0; r < 4; r++) { m[r] = M[r] / world; m[4 + r] = M[4 + r] / world; m[8 + r] = M[8 + r] / world; m[12 + r] = M[r] * px + M[4 + r] * py + M[12 + r]; }
      const time = calm ? 0 : (t / 1000) % 1000, dpr = g.drawingBufferWidth / Math.max(1, (g.canvas as HTMLCanvasElement).clientWidth || g.drawingBufferWidth);
      const use = (p: WebGLProgram) => { g.useProgram(p); const u = (s: string) => g.getUniformLocation(p, s); g.uniformMatrix4fv(u('m'), false, m); g.uniform4fv(u('v'), v); g.uniform1f(u('time'), time); g.uniform1f(u('dark'), dark ? 1 : 0); g.uniform1f(u('grow'), grow); g.uniform1f(u('dpr'), dpr); g.uniform2f(u('at'), -(((cx % CELL) + CELL) % CELL), -(((cy % CELL) + CELL) % CELL)); };
      g.enable(g.DEPTH_TEST); g.depthMask(true); g.depthRange(0, 1); g.depthFunc(g.LEQUAL); g.clearDepth(1); g.clear(g.DEPTH_BUFFER_BIT); g.disable(g.STENCIL_TEST); g.disable(g.CULL_FACE); g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);
      use(sheet); g.disableVertexAttribArray(1); g.bindBuffer(g.ARRAY_BUFFER, grid); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0); g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, index);
      // first only the shape, so the far side of a hill does not show through the near side; then the colour
      g.colorMask(false, false, false, false); g.enable(g.POLYGON_OFFSET_FILL); g.polygonOffset(1, 1); g.drawElements(g.TRIANGLES, n, g.UNSIGNED_INT, 0); g.disable(g.POLYGON_OFFSET_FILL); g.colorMask(true, true, true, true); g.depthMask(false); g.drawElements(g.TRIANGLES, n, g.UNSIGNED_INT, 0);
      let count = 0;
      near.forEach((q, i) => { const show = at(DOTS, q.h.size) / grow, w = v[i * 4 + 3]; for (let j = 0; j < DOTS[4] && j < show; j++) { const s = (i * 13 + j * 7 + q.h.id.length * 31) % P; const a = ang[s] + (calm ? 0 : time * spin[s]), r = rad[s] * w * 1.35; place.set([q.x + Math.cos(a) * r, q.y + Math.sin(a) * r, Math.min(1, show - j), dotSize[s] * Math.min(1.8, Math.max(.8, grow))], count++ * 4); } });
      if (count) { use(dots); g.bindBuffer(g.ARRAY_BUFFER, pos); g.bufferData(g.ARRAY_BUFFER, place.subarray(0, count * 4), g.DYNAMIC_DRAW); g.vertexAttribPointer(0, 4, g.FLOAT, false, 0, 0); g.bindBuffer(g.ARRAY_BUFFER, seed); g.enableVertexAttribArray(1); g.vertexAttribPointer(1, 2, g.FLOAT, false, 0, 0); g.drawArrays(g.POINTS, 0, count); g.disableVertexAttribArray(1); }
      g.depthMask(true);
      // how far up the screen each hilltop is from its spot on the ground, so names can stand on top
      const H = (g.canvas as HTMLCanvasElement).clientHeight, sy = (x: number, y: number, h: number) => { const w = m[3] * x + m[7] * y + m[11] * h + m[15]; return (.5 - (m[1] * x + m[5] * y + m[9] * h + m[13]) / w * .5) * H; };
      const lift = new Map<string, number>(); near.forEach(q => { let s = 0; for (let j = 0; j < near.length; j++) { const r = Math.hypot(near[j].x - q.x, near[j].y - q.y) / v[j * 4 + 3]; if (r < 3) s += (v[j * 4 + 2] * Math.exp(-(r ** 2.3))) ** 3; } const h = Math.cbrt(s); lift.set(q.h.id, sy(q.x, q.y, 0) - sy(q.x, q.y, h)); });
      onLift(lift);
      if (moving) map.triggerRepaint();
      else if (!calm && !document.hidden && t - touched < REST) { window.clearTimeout(timer); timer = window.setTimeout(() => map?.triggerRepaint(), 33); }   // about 30 a second is plenty for the dots
    },
  };
}
