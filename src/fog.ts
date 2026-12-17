// The shade outside the open area, drawn by the map itself.
//
// It used to be a second map stacked on top and blurred as a picture. That second map drew one frame after the real one,
// so its edge trailed behind whenever the map moved. Here the shade is a layer of the one map: it is drawn in the same
// frame, from the same camera, so it cannot lag. The look is unchanged: the same flat colour at half strength, with the
// same 7-point Gaussian fade at the edge that stays the same width on screen at every zoom.
//
// How: each frame the shaded shape is drawn small into a hidden picture, that picture is blurred (across, then down),
// and the map lays the result over itself in a single pass.
import earcut from 'earcut';
import type { CustomLayerInterface, Map as MlMap } from 'maplibre-gl';

type Ring = [number, number][];
const SIGMA = 7;      // blur strength in screen points (the old layer used a 7px blur)
const SCALE = 0.5;    // the hidden picture is drawn at half the screen's point size; the blur hides the difference
const mx = (lng: number) => (lng + 180) / 360;
const my = (lat: number) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;

const VS_SHAPE = 'attribute vec2 a; uniform mat4 m; void main() { gl_Position = m * vec4(a, 0.0, 1.0); }';
const FS_SHAPE = 'precision mediump float; void main() { gl_FragColor = vec4(1.0); }';
const VS_QUAD = 'attribute vec2 a; varying vec2 v; void main() { v = a * 0.5 + 0.5; gl_Position = vec4(a, 0.0, 1.0); }';
const FS_BLUR = `precision mediump float; varying vec2 v; uniform sampler2D t; uniform vec2 step; uniform float sigma;
void main() { float sum = 0.0; float total = 0.0;
  for (int i = -12; i <= 12; i++) { float x = float(i); float w = exp(-0.5 * x * x / (sigma * sigma)); sum += texture2D(t, v + step * x).r * w; total += w; }
  gl_FragColor = vec4(sum / total); }`;
const FS_LAY = 'precision mediump float; varying vec2 v; uniform sampler2D t; uniform vec3 color; uniform float strength; void main() { float a = texture2D(t, v).r * strength; gl_FragColor = vec4(color * a, a); }';

export interface FogLayer extends CustomLayerInterface { setHoles(holes: Ring[]): void; }

export function fogLayer(id: string, color: [number, number, number], strength: number, first: Ring[]): FogLayer {
  let gl: WebGLRenderingContext | null = null, map: MlMap | null = null;
  let shape: WebGLProgram, blur: WebGLProgram, lay: WebGLProgram, verts: WebGLBuffer, quad: WebGLBuffer;
  const tex: WebGLTexture[] = [], fbo: WebGLFramebuffer[] = [];
  let w = 0, h = 0, count = 0, ready = false, holes = first, dirty = true;
  let ox = 0.5, oy = 0.5;   // corners are stored relative to this point so they stay exact when zoomed far in

  const program = (g: WebGLRenderingContext, vs: string, fs: string) => {
    const p = g.createProgram()!;
    for (const [type, src] of [[g.VERTEX_SHADER, vs], [g.FRAGMENT_SHADER, fs]] as const) { const s = g.createShader(type)!; g.shaderSource(s, src); g.compileShader(s); if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(s) || 'shader'); g.attachShader(p, s); }
    g.bindAttribLocation(p, 0, 'a'); g.linkProgram(p);
    if (!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(p) || 'link');
    return p;
  };
  // Turn "the whole world with the open area cut out" into triangles.
  const build = (g: WebGLRenderingContext) => {
    const open = holes.filter(r => r.length >= 4);
    const xs = open.flatMap(r => r.map(p => mx(p[0]))), ys = open.flatMap(r => r.map(p => my(p[1])));
    if (xs.length) { ox = (Math.min(...xs) + Math.max(...xs)) / 2; oy = (Math.min(...ys) + Math.max(...ys)) / 2; }
    const flat: number[] = [-1 - ox, 0 - oy, 2 - ox, 0 - oy, 2 - ox, 1 - oy, -1 - ox, 1 - oy]; const starts: number[] = [];
    for (const r of open) { starts.push(flat.length / 2); const n = r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? r.length - 1 : r.length; for (let i = 0; i < n; i++) flat.push(mx(r[i][0]) - ox, my(r[i][1]) - oy); }
    const idx = earcut(flat, starts);
    const out = new Float32Array(idx.length * 2);
    for (let i = 0; i < idx.length; i++) { out[i * 2] = flat[idx[i] * 2]; out[i * 2 + 1] = flat[idx[i] * 2 + 1]; }
    g.bindBuffer(g.ARRAY_BUFFER, verts); g.bufferData(g.ARRAY_BUFFER, out, g.STATIC_DRAW);
    count = idx.length; dirty = false;
  };
  const size = (g: WebGLRenderingContext) => {
    const ratio = g.drawingBufferWidth / Math.max(1, (g.canvas as HTMLCanvasElement).clientWidth || g.drawingBufferWidth);
    const nw = Math.max(2, Math.round((g.drawingBufferWidth / ratio) * SCALE)), nh = Math.max(2, Math.round((g.drawingBufferHeight / ratio) * SCALE));
    if (nw === w && nh === h) return;
    w = nw; h = nh;
    for (let i = 0; i < 2; i++) {
      g.bindTexture(g.TEXTURE_2D, tex[i]);
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, w, h, 0, g.RGBA, g.UNSIGNED_BYTE, null);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
      g.bindFramebuffer(g.FRAMEBUFFER, fbo[i]); g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, tex[i], 0);
    }
  };
  const plain = (g: WebGLRenderingContext) => { g.disable(g.DEPTH_TEST); g.disable(g.STENCIL_TEST); g.disable(g.CULL_FACE); g.disable(g.SCISSOR_TEST); g.colorMask(true, true, true, true); };
  const useQuad = (g: WebGLRenderingContext) => { g.bindBuffer(g.ARRAY_BUFFER, quad); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0); };

  return {
    id, type: 'custom', renderingMode: '2d',
    setHoles(next) { holes = next; dirty = true; map?.triggerRepaint(); },
    onAdd(m, g) {
      map = m; gl = g as WebGLRenderingContext; ready = false; w = h = 0;
      try {
        shape = program(gl, VS_SHAPE, FS_SHAPE); blur = program(gl, VS_QUAD, FS_BLUR); lay = program(gl, VS_QUAD, FS_LAY);
        verts = gl.createBuffer()!; quad = gl.createBuffer()!;
        gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        for (let i = 0; i < 2; i++) { tex[i] = gl.createTexture()!; fbo[i] = gl.createFramebuffer()!; }
        dirty = true; ready = true;
      } catch { ready = false; /* this device cannot draw the shade: the map simply has none */ }
    },
    onRemove(_m, g) {
      if (!ready) return; ready = false;
      [shape, blur, lay].forEach(p => g.deleteProgram(p)); [verts, quad].forEach(b => g.deleteBuffer(b)); tex.forEach(t => g.deleteTexture(t)); fbo.forEach(f => g.deleteFramebuffer(f));
    },
    // Before the map draws: make the small blurred picture of the shade for exactly this frame's camera.
    prerender(g0, matrix) {
      if (!ready) return; const g = g0 as WebGLRenderingContext;
      if (dirty) build(g);
      size(g); plain(g); g.disable(g.BLEND); g.viewport(0, 0, w, h);
      // 1. the shape
      const m = Array.from(matrix as ArrayLike<number>);
      const t = m.slice(); for (let r = 0; r < 4; r++) t[12 + r] = m[r] * ox + m[4 + r] * oy + m[12 + r];   // fold the reference point into the camera, in full precision
      g.bindFramebuffer(g.FRAMEBUFFER, fbo[0]); g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT);
      g.useProgram(shape); g.uniformMatrix4fv(g.getUniformLocation(shape, 'm'), false, new Float32Array(t));
      g.bindBuffer(g.ARRAY_BUFFER, verts); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
      g.drawArrays(g.TRIANGLES, 0, count);
      // 2. blur across into the second picture, 3. blur down back into the first
      g.useProgram(blur); useQuad(g); g.activeTexture(g.TEXTURE0); g.uniform1i(g.getUniformLocation(blur, 't'), 0); g.uniform1f(g.getUniformLocation(blur, 'sigma'), SIGMA * SCALE);
      g.bindFramebuffer(g.FRAMEBUFFER, fbo[1]); g.bindTexture(g.TEXTURE_2D, tex[0]); g.uniform2f(g.getUniformLocation(blur, 'step'), 1 / w, 0); g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
      g.bindFramebuffer(g.FRAMEBUFFER, fbo[0]); g.bindTexture(g.TEXTURE_2D, tex[1]); g.uniform2f(g.getUniformLocation(blur, 'step'), 0, 1 / h); g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
      g.bindFramebuffer(g.FRAMEBUFFER, null);
    },
    // As the map's top layer: lay the blurred picture over the map.
    render(g0) {
      if (!ready || !w) return; const g = g0 as WebGLRenderingContext;
      plain(g); g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);
      g.useProgram(lay); useQuad(g); g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, tex[0]);
      g.uniform1i(g.getUniformLocation(lay, 't'), 0); g.uniform3f(g.getUniformLocation(lay, 'color'), color[0], color[1], color[2]); g.uniform1f(g.getUniformLocation(lay, 'strength'), strength);
      g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
    },
  };
}
