// The crowd, shown as people. Where it is busy, little people stand around on the map: a handful when a place is lively,
// a packed huddle that dances when it is full. No colors to decode; more people means more people.
//
// Zoomed out they gather by neighborhood ("Ybor City"). Zoom in and they walk off to the places they are at.
// How many are drawn follows the crowd LEVEL, never a head count, so it says no more than the word next to it does.
// They are drawn on a plain canvas over the map, which leaves the map itself alone and costs very little to run.
import type { Map as MlMap } from 'maplibre-gl';

export interface Spot { id: string; lng: number; lat: number; step: number; weight: number; }   // step: 2 Lively, 3 Busy, 4 Packed
export interface Group { key: string; name?: string; lead: string; ids: Set<string>; lng: number; lat: number; step: number; n: number; up: number; half: number; down: number; }
export interface Crowd { set(list: Spot[]): void; groups(): Group[]; hit(x: number, y: number): Group | null; remove(): void; }

export const NEAR = 13.1;   // from this zoom the crowd stands at places instead of neighborhoods
// Neighborhoods people say out loud: centre and reach in km.
const AREAS: [string, number, number, number][] = [
  ['Ybor City', -82.4395, 27.9605, 1.3], ['Downtown Tampa', -82.459, 27.948, .95], ['Channelside', -82.449, 27.9425, .8], ['SoHo', -82.483, 27.938, 1.5], ['Davis Islands', -82.453, 27.929, .9],
  ['Tampa Heights', -82.4635, 27.961, 1], ['Seminole Heights', -82.459, 27.993, 2.2], ['Westshore', -82.525, 27.953, 2.4], ['South Tampa', -82.507, 27.905, 3], ['University Area', -82.42, 28.055, 3.4], ['Carrollwood', -82.505, 28.045, 3.4], ['Westchase', -82.61, 28.055, 3.6], ['Rocky Point', -82.565, 27.968, 1.5], ['Brandon', -82.29, 27.935, 5],
  ['Downtown St. Pete', -82.6365, 27.772, 1.1], ['Edge District', -82.65, 27.7715, .6], ['Grand Central', -82.668, 27.7715, 1.4], ['Gulfport', -82.706, 27.741, 1.6], ['St. Pete Beach', -82.7395, 27.727, 2.6], ['Treasure Island', -82.769, 27.768, 1.7], ["John's Pass", -82.784, 27.789, 1.7], ['Indian Rocks Beach', -82.849, 27.887, 2.6], ['Clearwater Beach', -82.828, 27.978, 2], ['Downtown Clearwater', -82.796, 27.965, 1.9], ['Dunedin', -82.788, 28.012, 1.8], ['Safety Harbor', -82.692, 27.991, 2.2], ['Palm Harbor', -82.762, 28.078, 3.2], ['Tarpon Springs', -82.757, 28.146, 3], ['Oldsmar', -82.665, 28.036, 2.6], ['Largo', -82.787, 27.91, 3], ['Pinellas Park', -82.7, 27.845, 3.2], ['North St. Pete', -82.64, 27.81, 3], ['Gandy', -82.64, 27.872, 2.6],
];
const areaOf = (s: Spot) => { let best = -1, bd = 1; AREAS.forEach(([, lng, lat, r], i) => { const d = Math.hypot((s.lng - lng) * 98.4, (s.lat - lat) * 110.6) / r; if (d < bd) { bd = d; best = i; } }); return best; };
const WEIGH = [0, 0, 1, 4, 10];
// How a group stands: like a group photo, the back row looking over the shoulders of the front one, so every head shows.
// Three for lively, five for busy, seven for packed. A neighborhood with several full places gets a third row.
const FORMS: Record<number, number[]> = { 3: [1, 2], 5: [2, 3], 7: [3, 4], 12: [3, 4, 5] };
const DX = 16.4, DY = 11;
const SEATS: Record<number, [number, number][]> = Object.fromEntries(Object.entries(FORMS).map(([n, f]) => [n, f.flatMap((w, r) => Array.from({ length: w }, (_, i) => [(i - (w - 1) / 2) * DX, (r - (f.length - 1) / 2) * DY] as [number, number]))]));
const mx = (lng: number) => (lng + 180) / 360 * 512, my = (lat: number) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2 * 512;

// ---- The people ------------------------------------------------------------------------------------------------------
// One simple peg stands for a person: a round head on a smooth body. They are pictures of a real 3D model, lit like a
// product photo (public/pegs), so the shine and the shadow are right. Gold is lively, orange is busy, red is packed.
const PW = 36, PH = 50, FOOT = 44.4;
const shot = (n: string) => { const i = new Image(); i.decoding = 'async'; i.src = `/pegs/${n}.png`; return i; };

interface P { x: number; y: number; sx: number; sy: number; g: Group | null; size: number; want: number; ph: number; ax: number; ay: number; }
export function crowdLayer(map: MlMap, dark: boolean, onChange: () => void): Crowd {
  const calm = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const cv = document.createElement('canvas'); cv.className = 'crowd'; cv.setAttribute('aria-hidden', 'true'); const ctx = cv.getContext('2d')!;
  const canvases = map.getCanvasContainer(); canvases.insertBefore(cv, canvases.querySelector('.pinlayer'));
  const art: Record<number, HTMLImageElement> = { 2: shot('2'), 3: shot('3'), 4: shot('4') }, shadow = shot('shadow'); const ready = (i: HTMLImageElement) => i.complete && i.naturalWidth > 0;
  let spots: Spot[] = [], now: Group[] = [], folk: P[] = [], at = '', last = 0, raf = 0, touched = performance.now(), W = 0, H = 0, dpr = 1, serial = 0;

  // Who stands together at this zoom. Worked out from places on the earth, so moving the map never changes the answer.
  const gather = (z: number): Group[] => {
    const world = 2 ** z, near = z >= NEAR, units = new Map<string, { name?: string; list: Spot[]; w: number }>();
    for (const s of spots) { const a = near ? -1 : areaOf(s), k = a >= 0 ? 'a' + a : s.id; const u = units.get(k) ?? { name: a >= 0 ? AREAS[a][0] : undefined, list: [], w: 0 }; u.list.push(s); u.w += WEIGH[s.step]; units.set(k, u); }
    const out: (Group & { w: number; x: number; y: number })[] = []; const reach = z >= 16 ? 26 : near ? 58 : 60;
    [...units.entries()].map(([key, u]) => { u.list.sort((a, b) => b.weight - a.weight || (a.id < b.id ? -1 : 1)); return { key, ...u, name: u.list.length > 1 ? u.name : undefined }; }).sort((a, b) => b.w - a.w || b.list[0].weight - a.list[0].weight || (a.key < b.key ? -1 : 1)).forEach(u => {
      const L = u.list[0], sum = u.list.reduce((n, s) => n + WEIGH[s.step], 0), lng = u.name ? u.list.reduce((n, s) => n + s.lng * WEIGH[s.step], 0) / sum : L.lng, lat = u.name ? u.list.reduce((n, s) => n + s.lat * WEIGH[s.step], 0) / sum : L.lat, x = mx(lng) * world, y = my(lat) * world;
      const into = out.find(o => Math.hypot(o.x - x, (o.y - y) * 1.15) < reach);
      if (into) { u.list.forEach(s => into.ids.add(s.id)); into.w += u.w; into.step = Math.max(into.step, L.step); if (!into.name && u.name) into.name = u.name; return; }
      out.push({ key: u.name ? u.key : L.id, name: u.name, lead: L.id, ids: new Set(u.list.map(s => s.id)), lng, lat, x, y, step: Math.max(...u.list.map(s => s.step)), w: u.w, n: 0, up: 0, half: 0, down: 0 });
    });
    const k = z < 11.5 ? .86 : 1;
    for (const o of out) { o.n = o.step === 4 ? (o.w >= 25 ? 12 : 7) : o.step === 3 ? 5 : 3; const f = FORMS[o.n], deep = (f.length - 1) / 2 * DY * k; o.half = Math.max(...f) / 2 * DX * k + 2; o.up = deep + 35 * k; o.down = deep + 5; }
    return out;
  };
  
  const seat = (g: Group, i: number) => SEATS[g.n][i];
  const scale = () => map.getZoom() < 11.5 ? .86 : 1;
  const regroup = (force = false) => {
    const z = Math.floor(map.getZoom() * 3) / 3, edge = map.getZoom() >= NEAR; const k = Math.max(edge ? NEAR : 0, edge ? z : Math.min(z, NEAR - .01)); const sig = k.toFixed(2); if (!force && sig === at) return; at = sig;
    const next = gather(k); const spot = new Map(folk.map(p => [p, { x: p.ax + p.x, y: p.ay + p.y }]));
    const free = new Set(folk), old = now; now = next; const out: P[] = [];
    // The same people stay with their group; the rest walk to wherever they are needed next.
    const take = (g: Group, i: number, p: P | undefined, a: { x: number; y: number }) => { const [sx, sy] = seat(g, i); if (p) { free.delete(p); const c = spot.get(p)!; Object.assign(p, { x: c.x - a.x, y: c.y - a.y, sx, sy, g, want: 1, ax: a.x, ay: a.y }); out.push(p); } else { const n = serial++; out.push({ x: sx, y: sy, sx, sy, g, size: calm ? 1 : 0, want: 1, ph: (n * 2.399) % 6.283, ax: a.x, ay: a.y }); } };
    const todo: [Group, number, { x: number; y: number }][] = [];
    for (const g of next) { const a = map.project([g.lng, g.lat]); const mine = folk.filter(p => free.has(p) && p.want && p.g && p.g.key === g.key); for (let i = 0; i < g.n; i++) if (mine[i]) take(g, i, mine[i], a); else todo.push([g, i, a]); }
    for (const [g, i, a] of todo) { let best: P | undefined, bd = 150; if (old.length && g.n) for (const p of free) { if (!p.want) continue; const c = spot.get(p)!, d = Math.hypot(c.x - a.x, c.y - a.y); if (d < bd) { bd = d; best = p; } } take(g, i, best, a); }
    free.forEach(p => { p.want = 0; out.push(p); }); folk = out; onChange();
  };
  const fit = () => { const c = map.getContainer(); W = c.clientWidth; H = c.clientHeight; dpr = Math.min(3, window.devicePixelRatio || 1); cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.width = W + 'px'; cv.style.height = H + 'px'; };
  const draw = () => {
    const t = performance.now(), dt = Math.min(.08, (t - (last || t)) / 1000); last = t; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.imageSmoothingQuality = 'high'; ctx.clearRect(0, 0, W, H); if (!folk.length) return;
    const pos = new Map<Group, { x: number; y: number }>(), k = scale(); const spotOf = (g: Group) => { let p = pos.get(g); if (!p) { const q = map.project([g.lng, g.lat]); p = { x: q.x, y: q.y }; pos.set(g, p); } return p; };
    const walk = calm ? 1 : 1 - Math.exp(-dt * 5.5), beat = calm ? 0 : t / 1000 * Math.PI * 1.9;
    for (const p of folk) { p.x += (p.sx - p.x) * walk; p.y += (p.sy - p.y) * walk; p.size += (p.want - p.size) * (calm ? 1 : 1 - Math.exp(-dt * 9)); if (p.g) { const a = spotOf(p.g); p.ax = a.x; p.ay = a.y; } }
    folk = folk.filter(p => p.want || p.size > .03);
    // the ground they stand on: light spilling out at night, a soft shade by day
    for (const g of now) { const a = spotOf(g); if (a.x < -120 || a.x > W + 120 || a.y < -90 || a.y > H + 120) continue; const r = g.half * (dark ? 1.75 : 1.18); ctx.save(); ctx.translate(a.x, a.y + 1); ctx.scale(1, .56); const f = ctx.createRadialGradient(0, 0, 0, 0, 0, r); if (dark) { f.addColorStop(0, `rgba(255,190,96,${.16 + g.step * .07})`); f.addColorStop(1, 'rgba(255,190,96,0)'); } else { f.addColorStop(0, 'rgba(70,52,26,.12)'); f.addColorStop(.6, 'rgba(70,52,26,.06)'); f.addColorStop(1, 'rgba(70,52,26,0)'); } ctx.fillStyle = f; ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.fill(); ctx.restore(); }
    folk.sort((a, b) => a.ay + a.y - b.ay - b.y);
    for (const p of folk) {
      const x = p.ax + p.x * k, y = p.ay + p.y * k; if (x < -20 || x > W + 20 || y < -5 || y > H + 45) continue;
      const far = Math.hypot(p.sx - p.x, p.sy - p.y), going = far > 5, step = p.g?.step ?? 2;
      // Still, then a soft ripple runs out from the middle: slow when lively, quicker and higher when packed.
      const out = Math.hypot(p.sx, p.sy * 1.75), wave = Math.sin(beat * (step === 4 ? .5 : .3) - out * .07); const hop = going ? Math.abs(Math.sin(t / 95 + p.ph)) * 1.4 : Math.max(0, wave) ** 3 * (step === 4 ? 4.2 : step === 3 ? 2.8 : 1.8);
      const s = p.size * k * (.9 + .2 * Math.min(1, Math.max(0, y / H)));
      ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * x, dpr * y); ctx.globalAlpha = Math.min(1, p.size * 1.4);
      // the shadow stays on the ground while the peg lifts
      if (!ready(art[step])) continue; const a = ctx.globalAlpha; if (ready(shadow)) { ctx.globalAlpha = a * (1 - hop * .09); ctx.drawImage(shadow, -PW / 2, -FOOT, PW, PH); ctx.globalAlpha = a; }
      ctx.drawImage(art[step], -PW / 2, -FOOT - hop, PW, PH);
    }
    ctx.globalAlpha = 1;
  };
  // While the map moves it draws in step with it; at rest about 24 pictures a second is plenty, and none when nobody is looking.
  let lastTick = 0; const tick = (t: number) => { raf = requestAnimationFrame(tick); if (!folk.length || document.hidden || map.isMoving() || t - lastTick < 40 || (calm && t - touched > 1500) || t - touched > 120000 || !cv.offsetParent) return; lastTick = t; draw(); };
  const onRender = () => { regroup(); draw(); }, wake = () => { touched = performance.now(); };
  fit(); map.on('resize', fit); map.on('render', onRender); map.on('movestart', wake); map.on('touchstart', wake); map.on('mousemove', wake); raf = requestAnimationFrame(tick);
  return {
    set(list) { spots = list.filter(s => s.step > 1); wake(); regroup(true); draw(); },
    groups: () => now,
    hit(x, y) { const k = scale(); let best: Group | null = null, bd = 1; for (const g of now) { const a = map.project([g.lng, g.lat]); const dx = (x - a.x) / (g.half + 6), dy = (y - (a.y - 14 * k)) / (g.up * .75 + 6), d = Math.hypot(dx, dy); if (d < bd) { bd = d; best = g; } } return best; },
    remove() { cancelAnimationFrame(raf); map.off('resize', fit); map.off('render', onRender); map.off('movestart', wake); map.off('touchstart', wake); map.off('mousemove', wake); cv.remove(); },
  };
}
