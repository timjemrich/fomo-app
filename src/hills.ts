// The crowd as hills: the busier a place, the taller and the more golden its hill. Quiet places have none.
//
// Drawn by the map itself, in the same frame as the streets (like fog.ts), so hills never slide against the ground.
// Sizes are in screen points: a hill reads the same on a whole-city view as on a street view, and only starts to grow
// with the streets once you are close. Where hills meet they blend into a ridge instead of stacking into a tower.
import type { CustomLayerInterface, Map as MlMap } from 'maplibre-gl';

export interface Hill { id: string; lng: number; lat: number; step: number; weight: number; }   // step: 2 Lively, 3 Busy, 4 Packed
export interface HillLayer extends CustomLayerInterface { setHills(list: Hill[]): void; wake(): void; }

const MAX = 40;                                   // the busiest hills in view; older phones allow few numbers per shader
const COLS = 150, ROWS = 300, CELL = 6;           // the sheet the hills are pushed up from
const DOTS = [0, 0, 5, 12, 22];                  // moving dots per crowd level. A texture of the level, not a head count.
const TALL = [0, 0, 24, 58, 104], WIDE = [0, 0, 15, 19, 23];
const APART = 74;                                 // zoomed out, places closer together than this share the busiest one's hill
const REST = 25000;                               // stop animating after this long without a touch, to spare the battery
const mx = (lng: number) => (lng + 180) / 360;
const my = (lat: number) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;

// Each place is one smooth bell. Neighbours blend at the foot but keep their own summit.
const HILL = `uniform vec4 v[${MAX}]; uniform float time;
float hill(vec2 q) { float s = 0.0;
  for (int i = 0; i < ${MAX}; i++) { if (v[i].z > 0.5) { float r = length(q - v[i].xy) / v[i].w; if (r < 3.2) { float k = v[i].z * exp(-0.9 * r * r); s += k * k * k * k; } } }
  return sqrt(sqrt(s)); }`;
const VS = `attribute vec2 a; uniform mat4 m; uniform vec2 at; ${HILL} varying float h; varying vec2 s;
void main() { vec2 p = a + at; h = hill(p); s = vec2(h - hill(p + vec2(3.0, 0.0)), h - hill(p + vec2(0.0, 3.0))) / 3.0; gl_Position = m * vec4(p, h, 1.0); }`;
// One quiet ramp: it starts as the color of the paper, so a hill grows out of the map instead of sitting on it.
const FS = `#extension GL_OES_standard_derivatives : enable
precision highp float; uniform float dark, grow; varying float h; varying vec2 s;
vec3 ramp(float t) { vec3 a = mix(vec3(.965,.865,.66), vec3(.36,.25,.10), dark), b = mix(vec3(.955,.71,.32), vec3(.74,.46,.15), dark), c = mix(vec3(.925,.46,.18), vec3(.95,.62,.22), dark), e = mix(vec3(.80,.24,.10), vec3(1.,.87,.56), dark);
  return t < .3 ? mix(a, b, smoothstep(0., .3, t)) : t < .65 ? mix(b, c, smoothstep(.3, .65, t)) : mix(c, e, smoothstep(.65, 1., t)); }
void main() { float g = h / grow, t = clamp(g / 92., 0., 1.); vec3 n = normalize(vec3(s, .85));
  float l = dot(n, normalize(vec3(-.55, -.35, .75))), shade = smoothstep(.75, -.1, l);
  vec3 c = mix(ramp(t), ramp(min(1., t + .22)) * mix(vec3(.93,.84,.78), vec3(.62), dark), shade * .75);
  c += pow(max(l, 0.), 14.) * mix(.10, .12, dark);
  float q = g / 13., d = abs(fract(q + .5) - .5), w = fwidth(q); c = mix(c, vec3(1., .97, .90), (1. - smoothstep(w * .3, w * 1.2, d)) * .16 * smoothstep(9., 20., g));
  float e = fwidth(g), al = smoothstep(2.2, 2.2 + max(e * 1.5, .5), g); if (al < .01) discard; gl_FragColor = vec4(c * al, al); }`;
const VSP = `attribute vec4 a; attribute vec2 k; uniform mat4 m; uniform float dpr; ${HILL} varying float o, hh;
void main() { hh = hill(a.xy); gl_Position = m * vec4(a.xy, hh + 1.6 + abs(sin(time * (2.0 + k.x) + k.y)) * 1.6, 1.0); o = a.z; gl_PointSize = a.w * dpr; }`;
const FSP = `precision mediump float; uniform float dark; varying float o, hh;
void main() { float e = 1. - smoothstep(.34, .5, length(gl_PointCoord - .5)); e *= .85 * smoothstep(4., 12., hh);
  gl_FragColor = vec4(vec3(1.,.985,.94) * e * o, e * o); }`;

export function hillLayer(id: string, dark: boolean, onLift: (lift: Map<string, number>) => void): HillLayer {
  let map: MlMap | null = null, ready = false, sheet: WebGLProgram, dots: WebGLProgram, grid: WebGLBuffer, index: WebGLBuffer, pos: WebGLBuffer, seed: WebGLBuffer, n = 0;
  const now = new Map<string, Hill & { size: number; goal: number }>();   // size eases toward goal, so hills rise and sink
  let zoomed = -1;
  // One clean summit per area, never a heap of lumps. As you zoom in, neighbours move apart and rise on their own.
  const group = (z: number) => {
    zoomed = z; const w = 512 * 2 ** z, room = z > 15.2 ? 0 : APART, up: { x: number; y: number }[] = [];
    for (const h of [...now.values()].filter(q => q.step).sort((a, b) => b.step - a.step || b.weight - a.weight || (a.id < b.id ? -1 : 1))) {
      const x = mx(h.lng) * w, y = my(h.lat) * w; const near = room > 0 && up.some(u => Math.hypot(u.x - x, (u.y - y) * .8) < room); h.goal = near ? 0 : h.step; if (!near) up.push({ x, y });
    }
  };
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
      now.forEach((h, k) => { if (!keep.has(k)) { h.goal = 0; h.step = 0; } });
      for (const h of list) { const o = now.get(h.id); if (o) { o.step = h.step; o.weight = h.weight; o.lng = h.lng; o.lat = h.lat; } else now.set(h.id, { ...h, size: 0, goal: h.step }); }
      if (map) group(map.getZoom());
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
      if (Math.abs(map.getZoom() - zoomed) > .12) group(map.getZoom());
      let moving = false;
      now.forEach((h, k) => { const d = h.goal - h.size; if (Math.abs(d) < .01) { h.size = h.goal; if (!h.goal && !h.step) now.delete(k); } else { h.size += d * (calm ? 1 : 1 - Math.exp(-dt * 4)); moving = true; } });
      if (!now.size) { onLift(new Map()); return; }
      const z = map.getZoom(), world = 512 * 2 ** z, c = map.getCenter(), cx = mx(c.lng) * world, cy = my(c.lat) * world;
      const grow = (z > 14.4 ? 2 ** ((z - 14.4) * .8) : 1) * (z < 11 ? 2 ** ((z - 11) * .7) : 1);
      const at = (table: number[], s: number) => { const i = Math.min(3, Math.floor(s)), f = s - i; return (table[i] * (1 - f) + table[i + 1] * f) * grow; };
      // Everything is measured in screen points from the centre of the map, which keeps the numbers small and exact.
      const near = [...now.values()].filter(h => h.size > .02).map(h => ({ h, x: mx(h.lng) * world - cx, y: my(h.lat) * world - cy })).filter(q => Math.abs(q.x) < COLS * CELL * .62 && q.y > -ROWS * CELL * .7 && q.y < ROWS * CELL * .42).sort((a, b) => b.h.size - a.h.size || (a.h.id < b.h.id ? -1 : 1)).slice(0, MAX);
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
      near.forEach((q, i) => { const show = at(DOTS, q.h.size) / grow * Math.min(1, Math.max(0, (z - 13.4) * 1.5)), w = v[i * 4 + 3]; for (let j = 0; j < DOTS[4] && j < show; j++) { const s = (i * 13 + j * 7 + q.h.id.length * 31) % P; const a = ang[s] + (calm ? 0 : time * spin[s]), r = rad[s] * w * 1.35; place.set([q.x + Math.cos(a) * r, q.y + Math.sin(a) * r, Math.min(1, show - j), dotSize[s] * Math.min(1.8, Math.max(.8, grow))], count++ * 4); } });
      if (count) { use(dots); g.bindBuffer(g.ARRAY_BUFFER, pos); g.bufferData(g.ARRAY_BUFFER, place.subarray(0, count * 4), g.DYNAMIC_DRAW); g.vertexAttribPointer(0, 4, g.FLOAT, false, 0, 0); g.bindBuffer(g.ARRAY_BUFFER, seed); g.enableVertexAttribArray(1); g.vertexAttribPointer(1, 2, g.FLOAT, false, 0, 0); g.drawArrays(g.POINTS, 0, count); g.disableVertexAttribArray(1); }
      g.depthMask(true);
      // how far up the screen each hilltop is from its spot on the ground, so names can stand on top
      const H = (g.canvas as HTMLCanvasElement).clientHeight, sy = (x: number, y: number, h: number) => { const w = m[3] * x + m[7] * y + m[11] * h + m[15]; return (.5 - (m[1] * x + m[5] * y + m[9] * h + m[13]) / w * .5) * H; };
      const lift = new Map<string, number>(); near.forEach(q => { let s = 0; for (let j = 0; j < near.length; j++) { const r = Math.hypot(near[j].x - q.x, near[j].y - q.y) / v[j * 4 + 3]; if (r < 3.2) s += (v[j * 4 + 2] * Math.exp(-.9 * r * r)) ** 4; } const h = Math.sqrt(Math.sqrt(s)); lift.set(q.h.id, sy(q.x, q.y, 0) - sy(q.x, q.y, h)); });
      onLift(lift);
      if (moving) map.triggerRepaint();
      else if (!calm && !document.hidden && t - touched < REST) { window.clearTimeout(timer); timer = window.setTimeout(() => map?.triggerRepaint(), 33); }   // about 30 a second is plenty for the dots
    },
  };
}
