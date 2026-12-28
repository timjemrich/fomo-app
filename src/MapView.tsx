import { useEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
import { fogLayer, type FogLayer } from './fog';
import { planPins, type PinPlan } from './pins';
import { crowdLayer, NEAR, type Crowd, type Group } from './crowd';
import 'maplibre-gl/dist/maplibre-gl.css';
import BASEMAPS from './basemaps.json';
import { LEVELS, levelFor, levelStep, goingLabel, type City, type Venue } from './data';
import type { Ring } from './area';

// Free, key-less base maps for now. A custom Honey Olive map style replaces these later.
const STYLE = { light: 'https://tiles.openfreemap.org/styles/positron', dark: 'https://tiles.openfreemap.org/styles/dark' };

// Frame every venue in the city, leaving room for the controls on top and the friends card below.
const TILT = 0;   // seen straight from above, like a city from a plane
// FOMO's own colours over the plain street map: warm paper by day, warm ink by night.
const PAINT = {
  light: { ground: '#F4EFE4', soft: '#EFE9DB', park: '#E8E8D3', water: '#CFDDDC', road: '#FFFFFF', lane: '#FBF8F0', edge: '#E7DECB', label: '#6E6958', halo: '#F8F4EA', build: '#DDD3BE' },
  dark: { ground: '#191813', soft: '#1D1B16', park: '#1E2018', water: '#11191B', road: '#4A4433', lane: '#322E24', edge: '#26231B', label: '#ADA690', halo: '#191813', build: '#3A3529' },
};
function dress(m: maplibregl.Map, dark: boolean) {
  const c = PAINT[dark ? 'dark' : 'light'];
  for (const l of m.getStyle().layers) {
    const set = (k: string, v: unknown) => { try { m.setPaintProperty(l.id, k, v); } catch { /* this layer has no such setting */ } };
    if (l.type === 'background') set('background-color', c.ground);
    else if (l.type === 'fill') { set('fill-color', /water/.test(l.id) ? c.water : /park|wood/.test(l.id) ? c.park : /building/.test(l.id) ? c.build : /pier/.test(l.id) ? c.ground : c.soft); if (/building/.test(l.id)) set('fill-opacity', .5); }
    else if (l.type === 'line') { if (/waterway/.test(l.id)) set('line-color', c.water); else if (/casing/.test(l.id)) set('line-color', c.edge); else if (/motorway|major/.test(l.id)) set('line-color', c.road); else if (/minor|path|pier|service|aeroway/.test(l.id)) set('line-color', c.lane); else if (/rail|boundary/.test(l.id)) set('line-color', c.edge); }
    else if (l.type === 'symbol') { set('text-color', c.label); set('text-halo-color', c.halo); }
  }
  // Buildings stand up once you are close enough to make them out.
  if (m.getSource('openmaptiles') && !m.getLayer('fomo-buildings')) m.addLayer({ id: 'fomo-buildings', type: 'fill-extrusion', source: 'openmaptiles', 'source-layer': 'building', minzoom: 13.2, paint: { 'fill-extrusion-color': c.build, 'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 13.2, 0, 14, ['*', .7, ['coalesce', ['get', 'render_height'], 6]]], 'fill-extrusion-opacity': .8, 'fill-extrusion-vertical-gradient': true } }, m.getStyle().layers.find(l => l.type === 'symbol')?.id);
}
const PAD = { top: 215, bottom: 130, left: 80, right: 80 };
function boundsOf(c: City): [[number, number], [number, number]] {
  if (!c.venues.length) { const d = 0.35 / Math.pow(2, c.zoom - 11); return [[c.lng - d, c.lat - d * 0.8], [c.lng + d, c.lat + d * 0.8]]; }
  const lng = c.venues.map(v => v.lng), lat = c.venues.map(v => v.lat);
  return [[Math.min(...lng), Math.min(...lat)], [Math.max(...lng), Math.max(...lat)]];
}

// Venue type marks drawn on the map: martini glass for bars, disco ball for clubs, star for events.
const svg = (d: string) => `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const TYPE_ICON: Record<string, string> = {
  bar: svg('<path d="M4 5h16l-8 8.5L4 5z"/><path d="M12 13.5V20M8 20h8"/><path d="M14.5 8.2l3.2-5"/>'),
  club: svg('<circle cx="12" cy="13.5" r="7"/><path d="M12 3v3.5"/><path d="M5.3 11.5h13.4M5.6 16h12.8M9.5 7v13M14.5 7v13"/>'),
  event: svg('<path d="M12 3.5l2.5 5.2 5.7.8-4.1 4 1 5.700-5.100-2.700-5.100 2.700 1-5.700-4.100-4 5.700-.800z"/>'),
  afters: svg('<path d="M19.5 14.5A8 8 0 0 1 9.5 4.500a8 8 0 1 0 10 10z"/><path d="M17 4v3M15.500 5.5h3"/>'),
};
TYPE_ICON.afters = TYPE_ICON.club;
const HEART = '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M12 20.500s-7.500-4.600-7.500-10.100A4.300 4.300 0 0 1 12 7.600a4.300 4.300 0 0 1 7.500 2.800c0 5.500-7.500 10.100-7.500 10.100z"/></svg>';
const LOCK = '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="10.5" width="14" height="10" rx="2.500"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.500"/></svg>';
// The part of the world that is open is cut out of a shade that covers everything else, with a clear line around it.
// The open part is the city's drawn border. A city without one falls back to the outline of where its venues are,
// and to a plain circle until those have loaded.
function ring(lng: number, lat: number, km: number): Ring {
  const pts: Ring = [];
  for (let i = 0; i <= 72; i++) { const a = (i / 72) * 2 * Math.PI; pts.push([lng + (km / (111.32 * Math.cos(lat * Math.PI / 180))) * Math.cos(a), lat + (km / 110.57) * Math.sin(a)]); }
  return pts;
}
// Everything outside the open area is shaded, with a soft fade at the edge. The map draws it itself (see fog.ts).
export default function MapView({ venues, later, dark, onPick, friendsAt, city, eventInfo, locked = [], onLocked, area, me, focus, favs }: { city: City; venues: Venue[]; later: boolean; dark: boolean; onPick: (id: string) => void; friendsAt: Record<string, { i: string; a?: string }[]>; eventInfo?: Record<string, string>; locked?: City[]; onLocked?: (name: string) => void; area?: Ring[]; me?: { lat: number; lng: number } | null; focus?: { lat: number; lng: number; n: number } | null; favs?: Set<string> }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  // One record per venue pin that exists on the map. Records survive data refreshes, so a pin is never rebuilt or re-faded for no reason.
  const pins = useRef(new Map<string, { el: HTMLElement; mk: maplibregl.Marker; sig: string; on: boolean; named: boolean; bye: number; lift: number; dx?: number; dy?: number }>());
  const plan = useRef<{ key: string; map: Map<string, PinPlan> }>({ key: '', map: new Map() });
  const fog = useRef<FogLayer | null>(null);
  const holes = useRef<Ring[]>([]);
  const crowd = useRef<Crowd | null>(null);
  const tags = useRef(new Map<string, { el: HTMLElement; mk: maplibregl.Marker; g: Group; sig: string; lift: number; dx?: number; dy?: number }>());   // neighborhood names, zoomed out
  const faces = useRef(friendsAt); faces.current = friendsAt;
  // Once the map has come to rest, the busier place keeps its name, the other shrinks to its icon or steps back. Never while moving.
  const rank = useRef<{ id: string; w: number; score: number; always: boolean; friends: number }[]>([]); const resting = useRef(0);
  const top = (r: { el: HTMLElement; lift: number; dx?: number; dy?: number }) => { const c = r.el.querySelector<HTMLElement>('.up3'); if (c) c.style.transform = r.lift || r.dx || r.dy ? `translate(${r.dx ?? 0}px, ${(r.dy ?? 0) - r.lift}px)` : ''; };
  const settle = () => { window.clearTimeout(resting.current); resting.current = window.setTimeout(() => {
    const m = map.current; if (!m) return; if (m.isMoving()) { settle(); return; }
    const placed: number[][] = []; const H = m.getContainer().clientHeight, W = m.getContainer().clientWidth;
    const over = (list: number[][], b: number[]) => list.some(q => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1]);
    const groups = crowd.current?.groups() ?? [], inside = new Map<string, Group>(); groups.forEach(g => g.ids.forEach(id => inside.set(id, g)));
    // Neighborhood names first, busiest first, just off the brightest part so the lit streets stay in view.
    [...tags.current.values()].sort((a, b) => b.g.w - a.g.w).forEach(t => {
      const p = m.project(t.mk.getLngLat()); if (p.x < -200 || p.x > W + 200 || p.y < -200 || p.y > H + 300) return; const w = t.el.offsetWidth;
      const spot = (dy: number, dx = 0) => [p.x + dx - w / 2 + 2, p.y + dy - 18, p.x + dx + w / 2 - 2, p.y + dy + 18];
      const tries: [number, number][] = [[-34, 0], [34, 0], [-34, 40], [-34, -40], [34, 40], [34, -40], [0, w / 2 + 22], [0, -w / 2 - 22], [-58, 0], [58, 0]]; const seen = (b: number[]) => b[0] > 4 && b[2] < W - 4; const ok = tries.find(q => seen(spot(...q)) && !over(placed, spot(...q))) ?? tries.find(q => !over(placed, spot(...q)));
      t.el.classList.toggle('under', !ok); if (!ok) return; t.lift = -ok[0]; t.dx = ok[1]; top(t); placed.push(spot(...ok)); t.el.style.zIndex = String(500 - placed.length);
    });
    const far = m.getZoom() < NEAR && groups.length > 0;
    for (const it of rank.current) {
      const r = pins.current.get(it.id); if (!r || !r.on) continue; const p = m.project(r.mk.getLngLat()); if (p.x < -200 || p.x > W + 200 || p.y < -200 || p.y > H + 300) continue;
      const home = inside.get(it.id); r.lift = 0;
      // Zoomed out while places are busy, only the crowd speaks: quiet places wait until you are closer. Your favorites stay.
      if (home?.name || (far && !home && !it.always)) { r.el.classList.add('under'); r.el.style.zIndex = '0'; continue; }
      const crew = it.friends ? 12 + it.friends * 18 : 0;
      const box = (named: boolean, face = false, dx = 0, dy = 0) => { const w = face ? crew : named ? it.w + Math.max(0, crew - 26) : Math.max(30, crew), h = named && !face ? 36 : 30, y = p.y + dy; return [p.x + dx - w / 2, y - h / 2, p.x + dx + w / 2, y + h / 2]; };
      const hit = (b: number[]) => over(placed, b);
      let mini = false, under = false, face = false, dx = 0, dy = 0, b = box(r.named);
      if (hit(b)) {
        mini = r.named; b = box(false); under = !it.always && hit(b);
        // Friends are never hidden: they step aside to the nearest free spot, as faces only.
        if (it.friends && hit(b)) { face = true; const tries = [[0, 0], [0, 30], [34, 14], [-34, 14], [34, 44], [-34, 44], [0, 62], [68, 30], [-68, 30], [68, 60], [-68, 60]]; const ok = [...tries, [0, -34], [44, -10], [-44, -10], [52, 34], [-52, 34], [84, 6], [-84, 6], [0, 84]].find(q => !hit(box(false, true, q[0], q[1]))) ?? tries.find(q => !over(placed, box(false, true, q[0], q[1]))) ?? tries[10]; [dx, dy] = ok; b = box(false, true, dx, dy); }
      }
      r.dx = dx; r.dy = dy; r.el.classList.toggle('foot', face); r.el.classList.toggle('mini', mini); r.el.classList.toggle('under', under); top(r);
      r.el.style.zIndex = String(under ? 0 : 400 - placed.length); if (!under) placed.push(b);
    }
  }, 90); };
  // Zoomed out, a crowd carries its neighborhood's name and the faces of close friends in it. Tapping it goes there.
  const visit = (g: Group) => { const m = map.current; if (!m) return; const at = spotsRef.current.filter(s => g.ids.has(s.id) && s.step > 1); const b = new maplibregl.LngLatBounds(); at.forEach(s => b.extend([s.lng, s.lat])); const c = m.cameraForBounds(b, { padding: { top: 260, bottom: 170, left: 60, right: 60 }, maxZoom: 15.2 }); m.flyTo({ center: c?.center ?? [g.lng, g.lat], zoom: Math.max(NEAR + .5, Number(c?.zoom ?? 14)), pitch: TILT, duration: 1100, essential: true }); };
  const spotsRef = useRef<{ id: string; lng: number; lat: number; step: number; weight: number }[]>([]);
  const nameAreas = () => {
    const m = map.current; if (!m) return; const want = new Map((crowd.current?.groups() ?? []).filter(g => g.name).map(g => [g.key, g]));
    tags.current.forEach((t, k) => { if (!want.has(k)) { t.mk.remove(); tags.current.delete(k); } });
    want.forEach((g, k) => {
      const fr = [...g.ids].flatMap(id => faces.current[id] ?? []), level = LEVELS[g.step - 1], sig = g.name + level + fr.map(f => f.i + (f.a ?? '')).join(); let t = tags.current.get(k);
      if (!t) { const el = document.createElement('button'); el.className = 'pin area'; t = { el, mk: new maplibregl.Marker({ element: el }).setLngLat([g.lng, g.lat]).addTo(m), g, sig: '', lift: 34 }; tags.current.set(k, t); (m.getCanvasContainer().querySelector('.pinlayer') ?? m.getCanvasContainer()).appendChild(el); const mk = t; el.onclick = e => { e.stopPropagation(); visit(mk.g); }; requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('in'))); }
      t.g = g; t.mk.setLngLat([g.lng, g.lat]);
      if (t.sig !== sig) { t.sig = sig; t.el.dataset.level = level; t.el.setAttribute('aria-label', `${g.name}, ${level}${fr.length ? `, ${fr.length} ${fr.length === 1 ? 'friend' : 'friends'} there` : ''}`); t.el.innerHTML = '<span class="up3"><span class="tagline"><span class="txt"><b></b><small></small></span></span></span>'; t.el.querySelector('b')!.textContent = g.name!; t.el.querySelector('small')!.textContent = level + (fr.length ? ` · ${fr.length} ${fr.length === 1 ? 'friend' : 'friends'}` : ''); }
      top(t);
    });
    hush([...want.values()].map(g => g.name!.toLowerCase())); settle();
  };
  // While a neighborhood carries our name, the street map's own copy of it steps aside.
  const hushed = useRef({ sig: '', was: new Map<string, unknown>() });
  const hush = (names: string[]) => {
    const m = map.current, h = hushed.current; if (!m) return; const list = names.length ? [...names, 'tampa', ...(names.some(n => /st\. pete/.test(n)) ? ['saint petersburg', 'st. petersburg'] : [])] : [], sig = list.join(); if (sig === h.sig) return; h.sig = sig;
    for (const l of m.getStyle().layers) { if (l.type !== 'symbol' || l['source-layer'] !== 'place') continue; if (!h.was.has(l.id)) h.was.set(l.id, l.filter); const f = h.was.get(l.id); try { m.setFilter(l.id, (list.length ? ['all', ...(f ? [f] : []), ['!', ['in', ['downcase', ['coalesce', ['get', 'name:en'], ['get', 'name'], '']], ['literal', list]]]] : f ?? null) as never); } catch { /* an older style of filter: leave that label be */ } }
  };
  const meMark = useRef<maplibregl.Marker | null>(null);
  const layout = useRef<() => void>(() => {});
  // The first time places are busy, the map frames where the action is, unless you have already started moving it yourself.
  const opened = useRef(false); const open = useRef(() => {}); open.current = () => {
    const m = map.current; if (!m || opened.current || m.getZoom() >= NEAR) return; const c = m.getCenter(), near = (crowd.current?.groups() ?? []).filter(g => Math.hypot((g.lng - c.lng) * .88, g.lat - c.lat) < .11).sort((a, b) => b.w - a.w).slice(0, 4); if (!near.length) return; opened.current = true;
    const b = new maplibregl.LngLatBounds(); near.forEach(g => b.extend([g.lng, g.lat])); const cam = m.cameraForBounds(b, { padding: { top: 290, bottom: 230, left: 56, right: 56 }, maxZoom: 12.6 }); if (cam?.center) m.easeTo({ center: cam.center, zoom: Math.max(12.05, Number(cam.zoom ?? 12.05)), duration: 1200, essential: true });
  };
  const pick = useRef(onPick); pick.current = onPick;
  const lockTap = useRef(onLocked); lockTap.current = onLocked;
  const lockLayout = useRef<() => void>(() => {});

  useEffect(() => {
    if (!el.current) return;
    let m: maplibregl.Map;
    try {
      m = new maplibregl.Map({ container: el.current, style: dark ? STYLE.dark : STYLE.light, bounds: boundsOf(city), fitBoundsOptions: { padding: PAD, maxZoom: 14.5 }, attributionControl: false, minZoom: 2.6, pitch: TILT, maxPitch: 60, });
      // The map credit sits bottom-left so the entries circle can have the bottom-right corner.
      m.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: '© OpenStreetMap contributors' }), 'bottom-left');
      // The map credit starts closed; it opens only when someone taps the small "i".
      const shut = () => { const c = el.current?.querySelector('.maplibregl-ctrl-attrib'); c?.classList.remove('maplibregl-compact-show'); c?.removeAttribute('open'); };
      shut(); m.once('load', shut); m.once('idle', shut);
      // Pins only need another look when the zoom changes or the map has travelled a good part of the ready-margin.
      let raf = 0, seenZ = -1, seenX = 0, seenY = 0;
      m.on('move', () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; lockLayout.current();
        const c = m.getCenter(), z = m.getZoom(), b = m.getBounds();
        if (Math.abs(z - seenZ) < 0.01 && Math.abs(c.lng - seenX) < (b.getEast() - b.getWest()) * 0.12 && Math.abs(c.lat - seenY) < (b.getNorth() - b.getSouth()) * 0.12) return;
        seenZ = z; seenX = c.lng; seenY = c.lat; layout.current(); }); });
      // Cities that are not open yet: a locked badge each, so the map shows what is coming without showing what is there.
      const locks = locked.map(c => {
        const b = document.createElement('button'); b.className = 'lockpin'; b.setAttribute('aria-label', `${c.name}, coming soon`);
        b.innerHTML = '<span class="lk">' + LOCK + '</span><span class="txt"><b></b><small>Coming soon</small></span>';
        b.querySelector('b')!.textContent = c.name.split(',')[0];
        b.onclick = () => lockTap.current?.(c.name.split(',')[0]);
        return { el: b, ll: [c.lng, c.lat] as [number, number], mk: new maplibregl.Marker({ element: b }).setLngLat([c.lng, c.lat]).addTo(m), w: 96 + c.name.split(',')[0].length * 7.6 };
      });
      // Badges that would sit on top of each other when zoomed far out take turns: the first in the list wins.
      lockLayout.current = () => {
        const placed: number[][] = [];
        for (const k of locks) { const p = m.project(k.ll); const box = [p.x - k.w / 2, p.y - 24, p.x + k.w / 2, p.y + 24]; const hit = placed.some(q => box[0] < q[2] && box[2] > q[0] && box[1] < q[3] && box[3] > q[1]); k.el.classList.toggle('hide', hit); if (!hit) placed.push(box); }
      };
      lockLayout.current();
      // The shade layer: a second, picture-only map that follows the first one's every move.
    } catch { return; } // no WebGL: the list view still works
    map.current = m; m.on('moveend', settle); m.on('movestart', e => { if ((e as { originalEvent?: unknown }).originalEvent) opened.current = true; });
    // Tapping the lit streets works like tapping the name.
    m.on('click', e => { const g = crowd.current?.hit(e.point.x, e.point.y); if (!g) return; if (g.name) visit(g); else pick.current(g.lead); });
    // If the base map cannot load (offline, blocked), fall back to a plain ground so the glow and venues still show.
    let fellBack = false;
    m.on('error', () => {
      if (fellBack || m.isStyleLoaded()) return;
      fellBack = true;
      const ground = getComputedStyle(document.documentElement).getPropertyValue('--ground').trim() || '#F4EFE4';
      // Pre-rendered street maps of the sample cities ship with the app, so streets still show without the live map service.
      const sources: Record<string, maplibregl.SourceSpecification> = {}; const layers: maplibregl.LayerSpecification[] = [{ id: 'bg', type: 'background', paint: { 'background-color': ground } }];
      Object.entries(BASEMAPS as unknown as Record<string, [[number, number], [number, number], [number, number], [number, number]]>).forEach(([id, coordinates]) => {
        sources['base-' + id] = { type: 'image', url: new URL(`./basemaps/${id}.jpg`, document.baseURI).href, coordinates };
        layers.push({ id: 'base-' + id, type: 'raster', source: 'base-' + id, paint: { 'raster-fade-duration': 0 } });
      });
      m.setStyle({ version: 8, sources, layers });
    });
    return () => { fog.current = null; crowd.current?.remove(); crowd.current = null; tags.current.forEach(t => t.mk.remove()); tags.current.clear(); hushed.current = { sig: '', was: new Map() }; meMark.current = null; pins.current.forEach(r => r.mk.remove()); pins.current.clear(); m.remove(); map.current = null; };
  }, [dark]);

  // Changing city glides the map there.
  useEffect(() => { map.current?.fitBounds(boundsOf(city), { padding: PAD, maxZoom: 14.5, pitch: TILT, duration: 1400, essential: true }); }, [city.id]);

  useEffect(() => {
    const m = map.current; if (!m) return;
    const draw = () => {
      if (m.getSource('openmaptiles') && !m.getLayer('fomo-buildings')) dress(m, dark);
      // --- Venue pins -------------------------------------------------------------------------------------------------
      // Which pins show is decided once per data change (pins.ts), from each venue's place on the earth and its rank,
      // never from what is on screen. Moving the map only adds pins that enter a wide margin around the screen and drops
      // ones far outside it, so a pin that is showing stays showing and new ones are already in place before they slide in.
      const sigOf = (v: Venue) => { const count = later ? v.goingTonight : v.hereNow; return [levelFor(count), later ? goingLabel(count) : '', favs?.has(v.id) ? 1 : 0, v.tonight ? 1 : 0, eventInfo?.[v.id] ?? '', v.type, v.name, (friendsAt[v.id] ?? []).map(f => f.i + (f.a ?? '')).join(',')].join('|'); };
      const fill = (b: HTMLElement, v: Venue) => {
        const count = later ? v.goingTonight : v.hereNow;
        const level = levelFor(count);
        const fav = !!favs?.has(v.id);
        b.classList.toggle('quiet', level === 'Quiet'); b.classList.toggle('fav', fav); b.classList.toggle('pals', !!friendsAt[v.id]?.length);
        b.setAttribute('aria-label', v.name);
        b.dataset.level = level;
        b.innerHTML = '<span class="up3"><span class="who"></span><span class="tagline"><span class="ic">' + (fav ? HEART : v.tonight || eventInfo?.[v.id] ? TYPE_ICON.event : TYPE_ICON[v.type]) + '</span><span class="txt"><b></b><small></small></span></span></span>';
        // Close friends at this venue appear on the map as avatars, tied to the venue and never to an exact position.
        const who = b.querySelector('.who')!;
        (friendsAt[v.id] ?? []).forEach(fr => { const a = document.createElement('span'); a.className = 'avatar' + (fr.a ? ' photo' : ''); if (fr.a) a.style.backgroundImage = `url(${fr.a})`; else a.textContent = fr.i; who.appendChild(a); });
        b.querySelector('b')!.textContent = v.name;
        b.querySelector('small')!.textContent = eventInfo?.[v.id] ?? (later ? goingLabel(count) : level);
        b.onclick = () => pick.current(v.id);
      };
      // What earns a place on a crowded map: how busy it is, friends there, an event that night, then clubs.
      const input = venues.map(v => {
        const count = later ? v.goingTonight : v.hereNow; const level = levelFor(count); const nf = (friendsAt[v.id] ?? []).length; const ev = !!(v.tonight || eventInfo?.[v.id]);
        return { id: v.id, lng: v.lng, lat: v.lat, always: nf > 0 || !!favs?.has(v.id), busy: level !== 'Quiet', event: ev, w: Math.min(240, 62 + v.name.length * 7.4), h: 40,
          score: levelStep(level) * 100 + count + nf * 60 + (ev ? 40 : 0) + (v.type === 'club' || v.type === 'afters' || v.type === 'event' ? 15 : 0) };
      });
      const key = input.map(p => `${p.id}:${p.score}:${p.always ? 1 : 0}${p.event ? 1 : 0}:${p.lng},${p.lat}`).join(';');
      if (key !== plan.current.key) plan.current = { key, map: planPins(input) };   // only redone when the venues or their ranking actually change
      rank.current = input.map((p, i) => ({ id: p.id, w: p.w, score: p.score, always: p.always, friends: (friendsAt[venues[i].id] ?? []).length })).sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
      const items = venues.map(v => ({ v, sig: sigOf(v), ...plan.current.map.get(v.id)! }));
      // Pins whose venue is gone (a filter or a search) leave at once; pins whose details changed are refreshed in place.
      const keep = new Map(items.map(it => [it.v.id, it]));
      pins.current.forEach((r, id) => { const it = keep.get(id); if (!it) { r.mk.remove(); pins.current.delete(id); } else if (it.sig !== r.sig) { fill(r.el, it.v); r.sig = it.sig; } });
      let layer = m.getCanvasContainer().querySelector<HTMLElement>('.pinlayer');
      if (!layer) { layer = document.createElement('div'); layer.className = 'pinlayer'; m.getCanvasContainer().appendChild(layer); }
      const SLACK = 0.12;   // a pin that is showing stays until the zoom is clearly past its threshold, so it cannot flicker at the line
      layout.current = () => {
        const z = m.getZoom(), b = m.getBounds();
        const w = b.getEast() - b.getWest(), h = b.getNorth() - b.getSouth();
        // Ready a pin once it is within half a screen of the edge (twice the visible area); let go of it a full screen out.
        const inX0 = b.getWest() - w * 0.5, inX1 = b.getEast() + w * 0.5, inY0 = b.getSouth() - h * 0.5, inY1 = b.getNorth() + h * 0.5;
        const outX0 = b.getWest() - w, outX1 = b.getEast() + w, outY0 = b.getSouth() - h, outY1 = b.getNorth() + h;
        for (const it of items) {
          const { lng, lat, id } = it.v; let r = pins.current.get(id);
          const near = r ? lng > outX0 && lng < outX1 && lat > outY0 && lat < outY1 : lng > inX0 && lng < inX1 && lat > inY0 && lat < inY1;
          if (!near) { if (r) { r.mk.remove(); pins.current.delete(id); } continue; }   // far off screen: no fade needed
          const show = z >= it.minZ - (r?.on ? SLACK : 0);
          if (!r) {
            if (!show) continue;
            const el = document.createElement('button'); el.className = 'pin'; fill(el, it.v);
            const named = z >= it.labelZ; el.classList.toggle('dot', !named);
            r = { el, mk: new maplibregl.Marker({ element: el }).setLngLat([lng, lat]).addTo(m), sig: it.sig, on: true, named, bye: 0, lift: 0 };
            el.setAttribute('aria-label', it.v.name);   // the map library labels every marker "Map marker"; put the venue's name back for screen readers
            layer.appendChild(el);   // venue pins live in their own layer, which fades them out beneath the search bar and filters
            pins.current.set(id, r);
            requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('in')));   // fades in; off screen for anything that slides in by panning
            continue;
          }
          if (show !== r.on) {
            r.on = show; r.el.classList.toggle('in', show); window.clearTimeout(r.bye);
            if (!show) { const gone = r; r.bye = window.setTimeout(() => { if (!gone.on && pins.current.get(id) === gone) { gone.mk.remove(); pins.current.delete(id); } }, 260); }
          }
          const named = z >= it.labelZ - (r.named ? SLACK : 0);
          if (named !== r.named) { r.named = named; r.el.classList.toggle('dot', !named); }
        }
      };
      layout.current();
      if (!crowd.current) crowd.current = crowdLayer(m, dark, () => nameAreas());
      spotsRef.current = venues.map((v, i) => ({ id: v.id, lng: v.lng, lat: v.lat, step: levelStep(levelFor(later ? v.goingTonight : v.hereNow)), weight: input[i].score })); crowd.current.set(spotsRef.current); settle(); open.current();
    };
    const safe = () => { try { draw(); } catch { /* style swapped mid-draw; the next styledata redraws */ } };
    if (m.isStyleLoaded()) safe();
    m.on('styledata', safe);
    return () => { m.off('styledata', safe); };
  }, [venues, later, dark, friendsAt, eventInfo, area, favs]);

  // The open area: the city's drawn border, or the outline of its venues, or a plain circle until those have loaded.
  useEffect(() => {
    const m = map.current; if (!m) return;
    holes.current = city.border ? city.border : area?.length ? area : [ring(city.lng, city.lat, 30)];
    if (!locked.length) return;
    // The shade is the map's own top layer. A change of map style drops it, so it is put back whenever it is missing.
    const put = () => {
      try {
        if (m.getLayer('fog')) { fog.current?.setHoles(holes.current); return; }
        fog.current = fogLayer('fog', dark ? [0, 0, 0] : [0xDD / 255, 0xD5 / 255, 0xC3 / 255], dark ? 0.5 : 0.8, holes.current);
        m.addLayer(fog.current);
      } catch { /* style still loading: the next styledata tries again */ }
    };
    if (m.isStyleLoaded()) put();
    m.on('styledata', put);
    return () => { m.off('styledata', put); };
  }, [city.id, area, dark, locked.length]);
  // "You are here": a small dot only this phone shows.
  useEffect(() => {
    const m = map.current; if (!m) return;
    if (!me) { meMark.current?.remove(); meMark.current = null; return; }
    if (!meMark.current) { const d = document.createElement('div'); d.className = 'medot'; d.setAttribute('aria-label', 'You are here'); d.innerHTML = '<i></i>'; meMark.current = new maplibregl.Marker({ element: d }).setLngLat([me.lng, me.lat]).addTo(m); }
    else meMark.current.setLngLat([me.lng, me.lat]);
  }, [me?.lat, me?.lng, dark]);
  useEffect(() => { if (focus) map.current?.flyTo({ center: [focus.lng, focus.lat], zoom: Math.max(map.current.getZoom(), 14.6), duration: 1100, essential: true }); }, [focus?.n]);
  return <div ref={el} className="map" />;
}
