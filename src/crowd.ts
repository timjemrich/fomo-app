// The crowd, shown by the streets themselves. Where people are, the roads light up: gold when a place is lively, orange when
// it is busy, deep red when it is packed, fading out a few blocks away. Nothing is placed on top of the map.
//
// The glow follows the crowd LEVEL of each place, never a head count, so it says no more than the word next to it does.
// It is made of ordinary map lines copied from the roads already on screen, so it moves, turns and zooms with the map for free.
import type { Map as MlMap, GeoJSONSource } from 'maplibre-gl';

export interface Spot { id: string; lng: number; lat: number; step: number; weight: number; }   // step: 2 Lively, 3 Busy, 4 Packed
export interface Group { key: string; name?: string; lead: string; ids: Set<string>; lng: number; lat: number; step: number; w: number; }
export interface Crowd { set(list: Spot[]): void; groups(): Group[]; hit(x: number, y: number): Group | null; remove(): void; }

export const NEAR = 13.1;   // from this zoom places carry their own names instead of the neighborhood's
// Neighborhoods people say out loud: centre and reach in km.
const AREAS: [string, number, number, number][] = [
  ['Ybor City', -82.4395, 27.9605, 1.3], ['Downtown Tampa', -82.459, 27.948, .95], ['Channelside', -82.449, 27.9425, .8], ['SoHo', -82.483, 27.938, 1.5], ['Davis Islands', -82.453, 27.929, .9],
  ['Tampa Heights', -82.4635, 27.961, 1], ['Seminole Heights', -82.459, 27.993, 2.2], ['Westshore', -82.525, 27.953, 2.4], ['South Tampa', -82.507, 27.905, 3], ['University Area', -82.42, 28.055, 3.4], ['Carrollwood', -82.505, 28.045, 3.4], ['Westchase', -82.61, 28.055, 3.6], ['Rocky Point', -82.565, 27.968, 1.5], ['Brandon', -82.29, 27.935, 5],
  ['Downtown St. Pete', -82.6365, 27.772, 1.1], ['Edge District', -82.65, 27.7715, .6], ['Grand Central', -82.668, 27.7715, 1.4], ['Gulfport', -82.706, 27.741, 1.6], ['St. Pete Beach', -82.7395, 27.727, 2.6], ['Treasure Island', -82.769, 27.768, 1.7], ["John's Pass", -82.784, 27.789, 1.7], ['Indian Rocks Beach', -82.849, 27.887, 2.6], ['Clearwater Beach', -82.828, 27.978, 2], ['Downtown Clearwater', -82.796, 27.965, 1.9], ['Dunedin', -82.788, 28.012, 1.8], ['Safety Harbor', -82.692, 27.991, 2.2], ['Palm Harbor', -82.762, 28.078, 3.2], ['Tarpon Springs', -82.757, 28.146, 3], ['Oldsmar', -82.665, 28.036, 2.6], ['Largo', -82.787, 27.91, 3], ['Pinellas Park', -82.7, 27.845, 3.2], ['North St. Pete', -82.64, 27.81, 3], ['Gandy', -82.64, 27.872, 2.6],
];
const areaOf = (s: Spot) => { let best = -1, bd = 1; AREAS.forEach(([, lng, lat, r], i) => { const d = Math.hypot((s.lng - lng) * 98.4, (s.lat - lat) * 110.6) / r; if (d < bd) { bd = d; best = i; } }); return best; };
const WEIGH = [0, 0, 1, 4, 10];
const mx = (lng: number) => (lng + 180) / 360 * 512, my = (lat: number) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2 * 512;

// ---- The light -------------------------------------------------------------------------------------------------------
const HEAT = [0, 0, .42, .7, 1];
// How far a crowd's light reaches, in km, at a few zoom levels. Every piece of street carries its brightness for all of them
// and the map blends between them, so zooming never makes the light jump.
const REACH: [number, number][] = [[10.5, .95], [12, .43], [13.5, .19], [15, .105], [17, .062]];
const SOFT = 2.4;   // neighbours add up a little, but only a packed place makes a street red
const LIT = new Set(['primary', 'secondary', 'tertiary', 'minor', 'trunk', 'residential', 'unclassified', 'living_street']);   // no highways: nobody is out on the interstate
const RAMP = { light: ['rgba(240,205,136,0)', 'rgba(240,200,120,.85)', '#ECAE3F', '#E8742A', '#C2391B'], dark: ['rgba(120,96,52,0)', 'rgba(176,132,58,.8)', '#F0B84A', '#FF8A3C', '#FF5630'] };
type Seg = { a: [number, number][]; big: number };
const at = (stop: number) => ['get', 'd' + stop];
const byZoom = (make: (d: unknown) => unknown) => ['interpolate', ['linear'], ['zoom'], ...REACH.flatMap(([z], i) => [z, make(at(i))])] as never;

export function crowdLayer(map: MlMap, dark: boolean, onChange: () => void): Crowd {
  const calm = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let spots: Spot[] = [], now: Group[] = [], sigAt = '', roads: Seg[] = [], roadsAt = '', slot = 0, timer = 0, bye = 0, lit = false;

  // Who belongs together at this zoom. Worked out from places on the earth, so moving the map never changes the answer.
  const gather = (z: number): Group[] => {
    const world = 2 ** z, near = z >= NEAR, units = new Map<string, { name?: string; list: Spot[]; w: number }>();
    for (const s of spots) { const a = near ? -1 : areaOf(s), k = a >= 0 ? 'a' + a : s.id; const u = units.get(k) ?? { name: a >= 0 ? AREAS[a][0] : undefined, list: [], w: 0 }; u.list.push(s); u.w += WEIGH[s.step]; units.set(k, u); }
    const out: (Group & { x: number; y: number })[] = []; const reach = near ? 18 : 60;
    [...units.entries()].map(([key, u]) => { u.list.sort((a, b) => b.weight - a.weight || (a.id < b.id ? -1 : 1)); return { key, ...u, name: u.list.length > 1 ? u.name : undefined }; }).sort((a, b) => b.w - a.w || b.list[0].weight - a.list[0].weight || (a.key < b.key ? -1 : 1)).forEach(u => {
      const L = u.list[0], sum = u.list.reduce((n, s) => n + WEIGH[s.step], 0), lng = u.name ? u.list.reduce((n, s) => n + s.lng * WEIGH[s.step], 0) / sum : L.lng, lat = u.name ? u.list.reduce((n, s) => n + s.lat * WEIGH[s.step], 0) / sum : L.lat, x = mx(lng) * world, y = my(lat) * world;
      const into = out.find(o => Math.hypot(o.x - x, (o.y - y) * 1.15) < reach);
      if (into) { u.list.forEach(s => into.ids.add(s.id)); into.w += u.w; into.step = Math.max(into.step, L.step); if (!into.name && u.name) into.name = u.name; return; }
      out.push({ key: u.name ? u.key : L.id, name: u.name, lead: L.id, ids: new Set(u.list.map(s => s.id)), lng, lat, x, y, step: Math.max(...u.list.map(s => s.step)), w: u.w });
    });
    return out;
  };
  const regroup = (force = false) => {
    const zoom = map.getZoom(), z = Math.floor(zoom * 3) / 3, k = zoom >= NEAR ? Math.max(NEAR, z) : Math.min(z, NEAR - .01), sig = k.toFixed(2); if (!force && sig === sigAt) return; sigAt = sig; now = gather(k); onChange();
  };

  // The roads on screen, cut into short pieces. Map tiles overlap a little at their edges; each piece is kept once, by the tile it lies in.
  const collect = () => {
    const step = 7 * 360 / (512 * 2 ** Math.min(15.5, map.getZoom())), out: Seg[] = [];
    for (const f of map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation' })) {
      const c = String(f.properties.class); if (!LIT.has(c) || f.properties.brunnel === 'tunnel') continue; const t = (f as unknown as { _x?: number; _y?: number; _z?: number; _vectorTileFeature?: { _x: number; _y: number; _z: number } }), v = t._vectorTileFeature ?? t as { _x: number; _y: number; _z: number };
      const n = v._z === undefined ? 0 : 2 ** v._z, mine = (lng: number, lat: number) => !n || (Math.floor(mx(lng) / 512 * n) === v._x && Math.floor(my(lat) / 512 * n) === v._y);
      const big = c === 'primary' || c === 'secondary' || c === 'trunk' ? 1 : 0, g = f.geometry; const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
      for (const L of lines) { let run: [number, number][] = []; const flush = () => { if (run.length > 1) out.push({ a: run, big }); run = []; };
        for (let i = 1; i < L.length; i++) { const p = L[i - 1], q = L[i], cuts = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / step)); for (let k = 0; k < cuts; k++) { const A: [number, number] = [p[0] + (q[0] - p[0]) * k / cuts, p[1] + (q[1] - p[1]) * k / cuts], B: [number, number] = [p[0] + (q[0] - p[0]) * (k + 1) / cuts, p[1] + (q[1] - p[1]) * (k + 1) / cuts]; if (!mine((A[0] + B[0]) / 2, (A[1] + B[1]) / 2)) { flush(); continue; } if (!run.length) run.push(A); run.push(B); } }
        flush(); }
    }
    return out;
  };
  const light = () => {
    const S = spots.map(s => ({ x: s.lng * 98.4, y: s.lat * 110.6, h: HEAT[s.step] ** SOFT })), far = (REACH[0][1] * 2.3) ** 2, K = REACH.map(([, r]) => -SOFT / (2 * r * r)), features: GeoJSON.Feature[] = [];
    for (const { a, big } of roads) {
      const mid = a[a.length >> 1], X = mid[0] * 98.4, Y = mid[1] * 110.6, span = Math.max(...[a[0], a[a.length - 1]].map(p => Math.hypot(p[0] * 98.4 - X, p[1] * 110.6 - Y))), near = S.filter(s => (s.x - X) ** 2 + (s.y - Y) ** 2 < (Math.sqrt(far) + span) ** 2); if (!near.length) continue;
      let run: [number, number][] = [], was: number[] | null = null; const flush = () => { if (run.length > 1 && was) features.push({ type: 'Feature', properties: { big, ...Object.fromEntries(was.map((d, i) => ['d' + i, d])) }, geometry: { type: 'LineString', coordinates: run } }); run = []; was = null; };
      for (let i = 1; i < a.length; i++) {
        const x = (a[i - 1][0] + a[i][0]) / 2 * 98.4, y = (a[i - 1][1] + a[i][1]) / 2 * 110.6, sum = K.map(() => 0); for (const s of near) { const q = (s.x - x) ** 2 + (s.y - y) ** 2; if (q > far) continue; for (let k = 0; k < K.length; k++) sum[k] += s.h * Math.exp(q * K[k]); }
        const d = sum.map(v => Math.round(Math.min(1, v ** (1 / SOFT)) * 50) / 50); if (d[0] < .04) { flush(); continue; }
        if (was && d.some((v, k) => Math.abs(v - was![k]) > .021)) flush(); if (!run.length) { run.push(a[i - 1]); was = d; } run.push(a[i]);
      }
      flush();
    }
    return features;
  };
  const NAMES = ['a', 'b'].map(k => ({ src: 'lit-' + k, glow: 'lit-glow-' + k, core: 'lit-core-' + k }));
  const ensure = () => {
    if (map.getLayer(NAMES[1].core)) return true; if (!map.getSource('openmaptiles')) return false; const layers = map.getStyle().layers; let last = -1; layers.forEach((l, i) => { if (l.type === 'line' && 'source-layer' in l && l['source-layer'] === 'transportation') last = i; }); if (last < 0) return false; const before = layers[last + 1]?.id;
    const C = RAMP[dark ? 'dark' : 'light'], color = byZoom(d => ['interpolate', ['linear'], d, .05, C[0], .2, C[1], .42, C[2], .7, C[3], 1, C[4]]); const wide = (z: number, a: number, b: number) => [z, ['+', a, ['*', ['get', 'big'], b - a]]];
    const fade = { duration: calm ? 0 : 420, delay: 0 };
    for (const n of NAMES) {
      map.addSource(n.src, { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, tolerance: 0 });
      map.addLayer({ id: n.glow, type: 'line', source: n.src, paint: { 'line-color': color, 'line-opacity': 0, 'line-opacity-transition': fade, 'line-width': ['interpolate', ['linear'], ['zoom'], ...wide(11, 7, 9), ...wide(13.5, 11, 14), ...wide(15, 17, 22), ...wide(17, 30, 40)] as never, 'line-blur': ['interpolate', ['linear'], ['zoom'], ...wide(11, 7, 9), ...wide(13.5, 11, 14), ...wide(15, 17, 22), ...wide(17, 30, 40)] as never } as never }, before);
      map.addLayer({ id: n.core, type: 'line', source: n.src, layout: { 'line-cap': 'butt', 'line-join': 'round' }, paint: { 'line-color': color, 'line-opacity': 0, 'line-opacity-transition': fade, 'line-width': ['interpolate', ['exponential', 1.4], ['zoom'], ...wide(10, .7, 1.2), ...wide(12, 1.35, 2.2), ...wide(13.5, 1.6, 3), ...wide(15, 2.6, 4.6), ...wide(17, 6, 10)] as never } as never }, before);
    }
    return true;
  };
  const show = (n: typeof NAMES[0], on: boolean) => { if (!map.getLayer(n.core)) return; map.setPaintProperty(n.core, 'line-opacity', on ? 1 : 0); map.setPaintProperty(n.glow, 'line-opacity', on ? (dark ? .42 : .3) : 0); };
  // New light comes up on a second set of lines and the old set goes out after it, so a change is a fade and never a blink.
  const paint = () => {
    if (!spots.length) { if (lit) { NAMES.forEach(n => show(n, false)); lit = false; } return; }
    if (!ensure()) return; const next = NAMES[1 - slot], old = NAMES[slot]; (map.getSource(next.src) as GeoJSONSource).setData({ type: 'FeatureCollection', features: light() }); slot = 1 - slot; lit = true; window.clearTimeout(bye);
    const up = () => { show(next, true); bye = window.setTimeout(() => { if (NAMES[slot] === next) show(old, false); }, calm ? 60 : 380); }; window.setTimeout(up, 90);
  };
  const look = (force = false) => { window.clearTimeout(timer); timer = window.setTimeout(() => {
    if (map.isMoving()) return; if (!spots.length) { paint(); return; } if (!map.getSource('openmaptiles')) return; if (!map.isSourceLoaded('openmaptiles')) { look(force); return; }
    const c = map.getBounds(), sig = [map.getZoom().toFixed(1), c.getWest().toFixed(3), c.getNorth().toFixed(3), c.getSouth().toFixed(3)].join(); if (!force && sig === roadsAt) return; if (sig !== roadsAt || !roads.length) { roads = collect(); roadsAt = sig; } paint();
  }, 60); };
  const onZoom = () => regroup(), onEnd = () => look(), onIdle = () => { if (!roads.length && spots.length) { roadsAt = ''; look(); } };
  map.on('zoom', onZoom); map.on('moveend', onEnd); map.on('idle', onIdle);
  return {
    set(list) { const next = list.filter(s => s.step > 1), same = next.length === spots.length && next.every((s, i) => s.id === spots[i].id && s.step === spots[i].step); spots = next; regroup(true); if (!same || !map.getLayer(NAMES[0].core)) look(true); },
    groups: () => now,
    hit(x, y) { let best: Group | null = null, bd = 1; for (const g of now) { const a = map.project([g.lng, g.lat]), d = Math.hypot(x - a.x, y - a.y) / (g.name ? 46 : 26); if (d < bd) { bd = d; best = g; } } return best; },
    remove() { window.clearTimeout(timer); window.clearTimeout(bye); map.off('zoom', onZoom); map.off('moveend', onEnd); map.off('idle', onIdle); },
  };
}
