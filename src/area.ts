// The outline of where a city's venues actually are, so the map can open exactly that area and shade the rest.
// Every venue claims the ground within REACH km of it; the outline is the edge of all that ground joined together.
// Lone venues far from anything else are left out, so one bar out of town does not pull the border toward it.
const REACH = 2.6, STEP = 0.45;   // km

export type Ring = [number, number][];   // [lng, lat] points, closed

export function outline(points: { lat: number; lng: number }[]): Ring[] {
  if (points.length < 3) return [];
  const lat0 = points.reduce((s, p) => s + p.lat, 0) / points.length, lng0 = points.reduce((s, p) => s + p.lng, 0) / points.length;
  const kx = 111.32 * Math.cos(lat0 * Math.PI / 180), ky = 110.57;
  let pts = points.map(p => [(p.lng - lng0) * kx, (p.lat - lat0) * ky] as [number, number]);
  // Keep a venue only if it has company: at least two others within 3 km (skipped for tiny lists).
  if (pts.length >= 15) pts = pts.filter(a => { let n = 0; for (const b of pts) { if (a !== b && Math.abs(a[0] - b[0]) < 3 && Math.abs(a[1] - b[1]) < 3 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 3 && ++n >= 2) return true; } return false; });
  if (pts.length < 3) return [];
  const pad = REACH + STEP * 3;
  const minX = Math.min(...pts.map(p => p[0])) - pad, minY = Math.min(...pts.map(p => p[1])) - pad;
  const nx = Math.ceil((Math.max(...pts.map(p => p[0])) + pad - minX) / STEP) + 1, ny = Math.ceil((Math.max(...pts.map(p => p[1])) + pad - minY) / STEP) + 1;
  if (nx * ny > 400000) return [];
  // Field: distance to the nearest venue minus REACH. Negative = inside.
  const f = new Float32Array(nx * ny).fill(REACH);
  const r = Math.ceil((REACH + STEP) / STEP);
  for (const [x, y] of pts) {
    const ci = Math.round((x - minX) / STEP), cj = Math.round((y - minY) / STEP);
    for (let j = Math.max(0, cj - r); j <= Math.min(ny - 1, cj + r); j++) for (let i = Math.max(0, ci - r); i <= Math.min(nx - 1, ci + r); i++) {
      const d = Math.hypot(minX + i * STEP - x, minY + j * STEP - y) - REACH; const k = j * nx + i; if (d < f[k]) f[k] = d;
    }
  }
  // Marching squares. Each crossing sits on a grid edge, named so that neighbouring cells agree on it exactly.
  const at = new Map<string, [number, number]>(); const link = new Map<string, string[]>();
  const cross = (i: number, j: number, horiz: boolean): string => {
    const key = (horiz ? 'h' : 'v') + i + ',' + j;
    if (!at.has(key)) { const a = f[j * nx + i], b = horiz ? f[j * nx + i + 1] : f[(j + 1) * nx + i]; const t = a / (a - b); at.set(key, horiz ? [minX + (i + t) * STEP, minY + j * STEP] : [minX + i * STEP, minY + (j + t) * STEP]); }
    return key;
  };
  const join = (a: string, b: string) => { (link.get(a) ?? link.set(a, []).get(a)!).push(b); (link.get(b) ?? link.set(b, []).get(b)!).push(a); };
  for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = f[j * nx + i] < 0, b = f[j * nx + i + 1] < 0, c = f[(j + 1) * nx + i + 1] < 0, d = f[(j + 1) * nx + i] < 0;
    const n = (a ? 1 : 0) | (b ? 2 : 0) | (c ? 4 : 0) | (d ? 8 : 0); if (n === 0 || n === 15) continue;
    const B = () => cross(i, j, true), R = () => cross(i + 1, j, false), T = () => cross(i, j + 1, true), L = () => cross(i, j, false);
    switch (n) {
      case 1: case 14: join(L(), B()); break;
      case 2: case 13: join(B(), R()); break;
      case 3: case 12: join(L(), R()); break;
      case 4: case 11: join(R(), T()); break;
      case 6: case 9: join(B(), T()); break;
      case 7: case 8: join(L(), T()); break;
      case 5: join(L(), B()); join(R(), T()); break;
      case 10: join(B(), R()); join(L(), T()); break;
    }
  }
  const rings: [number, number][][] = []; const used = new Set<string>();
  for (const start of link.keys()) {
    if (used.has(start)) continue;
    const ring: [number, number][] = []; let prev = '', cur = start;
    for (let guard = 0; guard < 200000; guard++) {
      used.add(cur); ring.push(at.get(cur)!);
      const next = (link.get(cur) ?? []).find(k => k !== prev && !used.has(k)); if (!next) break;
      prev = cur; cur = next;
    }
    if (ring.length >= 8) rings.push(ring);
  }
  const area = (g: [number, number][]) => { let s = 0; for (let i = 0; i < g.length; i++) { const [x1, y1] = g[i], [x2, y2] = g[(i + 1) % g.length]; s += x1 * y2 - x2 * y1; } return Math.abs(s) / 2; };
  const inside = (p: [number, number], g: [number, number][]) => { let hit = false; for (let i = 0, j = g.length - 1; i < g.length; j = i++) { const [xi, yi] = g[i], [xj, yj] = g[j]; if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) hit = !hit; } return hit; };
  // Pockets of empty ground enclosed by the open area are not borders of their own: drop any ring that sits inside a bigger one.
  rings.sort((p, q) => area(q) - area(p));
  const outer = rings.filter((g, i) => !rings.slice(0, i).some(big => inside(g[0], big)));
  // Round the grid's corners off (corner cutting, twice), then turn back into map coordinates.
  const smooth = (g: [number, number][]) => { for (let pass = 0; pass < 2; pass++) { const o: [number, number][] = []; for (let i = 0; i < g.length; i++) { const [x1, y1] = g[i], [x2, y2] = g[(i + 1) % g.length]; o.push([x1 * 0.75 + x2 * 0.25, y1 * 0.75 + y2 * 0.25], [x1 * 0.25 + x2 * 0.75, y1 * 0.25 + y2 * 0.75]); } g = o; } return g; };
  return outer.map(g => { const s = smooth(g).map(([x, y]) => [lng0 + x / kx, lat0 + y / ky] as [number, number]); s.push(s[0]); return s; });
}
