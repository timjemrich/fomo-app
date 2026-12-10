import { useEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import BASEMAPS from './basemaps.json';
import { levelFor, levelStep, goingLabel, type City, type Venue } from './data';
import type { Ring } from './area';

// Free, key-less base maps for now. A custom Honey Olive map style replaces these later.
const STYLE = { light: 'https://tiles.openfreemap.org/styles/positron', dark: 'https://tiles.openfreemap.org/styles/dark' };

// Frame every venue in the city, leaving room for the controls on top and the friends card below.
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
const LOCK = '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="10.5" width="14" height="10" rx="2.500"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.500"/></svg>';
// The part of the world that is open is cut out of a shade that covers everything else, with a clear line around it.
// The open part is the city's drawn border. A city without one falls back to the outline of where its venues are,
// and to a plain circle until those have loaded.
function ring(lng: number, lat: number, km: number): Ring {
  const pts: Ring = [];
  for (let i = 0; i <= 72; i++) { const a = (i / 72) * 2 * Math.PI; pts.push([lng + (km / (111.32 * Math.cos(lat * Math.PI / 180))) * Math.cos(a), lat + (km / 110.57) * Math.sin(a)]); }
  return pts;
}
// steps = the outline pushed outward a little at a time. One light layer of shade per step adds up to a soft, feathered edge;
// without steps the shade simply starts at the line.
const world: Ring = [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]];
const fogData = (holes: Ring[], steps?: Ring[][]) => { const layers = steps?.length ? steps : [holes]; const o = 1 - Math.pow(0.5, 1 / layers.length); return { type: 'FeatureCollection' as const, features: [
  ...layers.map(h => ({ type: 'Feature' as const, properties: { k: 'shade', o }, geometry: { type: 'Polygon' as const, coordinates: [world, ...h] } })),
  { type: 'Feature' as const, properties: { k: 'edge', o: 0 }, geometry: { type: 'MultiLineString' as const, coordinates: holes } },
] }; };
export default function MapView({ venues, later, dark, onPick, friendsAt, city, eventInfo, locked = [], onLocked, area }: { city: City; venues: Venue[]; later: boolean; dark: boolean; onPick: (id: string) => void; friendsAt: Record<string, { i: string; a?: string }[]>; eventInfo?: Record<string, string>; locked?: City[]; onLocked?: (name: string) => void; area?: Ring[] }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const markers = useRef<maplibregl.Marker[]>([]);
  const layout = useRef<() => void>(() => {});
  const pick = useRef(onPick); pick.current = onPick;
  const lockTap = useRef(onLocked); lockTap.current = onLocked;
  const lockLayout = useRef<() => void>(() => {});

  useEffect(() => {
    if (!el.current) return;
    let m: maplibregl.Map;
    try {
      m = new maplibregl.Map({ container: el.current, style: dark ? STYLE.dark : STYLE.light, bounds: boundsOf(city), fitBoundsOptions: { padding: PAD, maxZoom: 14.5 }, attributionControl: false, minZoom: 2.6 });
      // The map credit sits bottom-left so the entries circle can have the bottom-right corner.
      m.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: '© OpenStreetMap contributors' }), 'bottom-left');
      // The map credit starts closed; it opens only when someone taps the small "i".
      const shut = () => { const c = el.current?.querySelector('.maplibregl-ctrl-attrib'); c?.classList.remove('maplibregl-compact-show'); c?.removeAttribute('open'); };
      shut(); m.once('load', shut); m.once('idle', shut);
      let raf = 0; m.on('move', () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; layout.current(); lockLayout.current(); }); });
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
    } catch { return; } // no WebGL: the list view still works
    map.current = m;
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
    return () => { m.remove(); map.current = null; };
  }, [dark]);

  // Changing city glides the map there.
  useEffect(() => { map.current?.fitBounds(boundsOf(city), { padding: PAD, maxZoom: 14.5, duration: 1400, essential: true }); }, [city.id]);

  useEffect(() => {
    const m = map.current; if (!m) return;
    const glowRgb = getComputedStyle(document.documentElement).getPropertyValue('--glow').trim() || '224,168,72';
    const draw = () => {
      const data = { type: 'FeatureCollection' as const, features: venues.map(v => {
        const count = later ? v.goingTonight : v.hereNow;
        return { type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: [v.lng, v.lat] }, properties: { step: levelStep(levelFor(count)) } };
      }) };
      // Shade over everywhere that is not open yet, drawn under the crowd glow.
      if (locked.length) {
        const fog = fogData(city.border ? city.border : area?.length ? area : [ring(city.lng, city.lat, 30)], city.border ? city.feather : undefined);
        const fs = m.getSource('fog') as maplibregl.GeoJSONSource | undefined;
        if (fs) fs.setData(fog);
        else {
          const under = m.getLayer('crowd-halo') ? 'crowd-halo' : undefined;
          m.addSource('fog', { type: 'geojson', data: fog });
          m.addLayer({ id: 'fog', type: 'fill', source: 'fog', filter: ['==', ['get', 'k'], 'shade'], paint: { 'fill-color': '#2B2A20', 'fill-opacity': ['get', 'o'], 'fill-antialias': false } }, under);
          m.addLayer({ id: 'fog-edge', type: 'line', source: 'fog', filter: ['==', ['get', 'k'], 'edge'], layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#26241D', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.6, 11, 1, 14, 1.4], 'line-opacity': 0.28 } }, under);
        }
      }
      const src = m.getSource('crowd') as maplibregl.GeoJSONSource | undefined;
      if (src) src.setData(data);
      else {
        m.addSource('crowd', { type: 'geojson', data });
        // The glow: a wide soft halo plus a warmer core, both sized by crowd level. Quiet venues get none.
        m.addLayer({ id: 'crowd-halo', type: 'circle', source: 'crowd', filter: ['>', ['get', 'step'], 1], paint: { 'circle-color': `rgb(${glowRgb})`, 'circle-blur': 1, 'circle-opacity': 0.5, 'circle-radius': ['interpolate', ['linear'], ['get', 'step'], 2, 60, 3, 95, 4, 130] } });
        m.addLayer({ id: 'crowd-core', type: 'circle', source: 'crowd', filter: ['>', ['get', 'step'], 1], paint: { 'circle-color': `rgb(${glowRgb})`, 'circle-blur': 1, 'circle-opacity': 0.55, 'circle-radius': ['interpolate', ['linear'], ['get', 'step'], 2, 26, 3, 42, 4, 58] } });
      }
      markers.current.forEach(k => k.remove());
      // A big city has thousands of venues, so a pin is only built when it is actually going to be shown.
      const items: { v: Venue; el: HTMLElement | null; mk: maplibregl.Marker | null; ll: [number, number]; score: number; active: boolean; w: number; h: number }[] = [];
      const build = (v: Venue) => {
        const count = later ? v.goingTonight : v.hereNow;
        const level = levelFor(count);
        const b = document.createElement('button');
        b.className = 'pin' + (level === 'Quiet' ? ' quiet' : '');
        b.setAttribute('aria-label', v.name);
        b.innerHTML = '<span class="who"></span><span class="tagline"><span class="ic">' + (v.tonight || eventInfo?.[v.id] ? TYPE_ICON.event : TYPE_ICON[v.type]) + '</span><span class="txt"><b></b><small></small></span></span>';
        // Close friends at this venue appear on the map as avatars, tied to the venue and never to an exact position.
        const who = b.querySelector('.who')!;
        (friendsAt[v.id] ?? []).forEach(fr => { const a = document.createElement('span'); a.className = 'avatar' + (fr.a ? ' photo' : ''); if (fr.a) a.style.backgroundImage = `url(${fr.a})`; else a.textContent = fr.i; who.appendChild(a); });
        b.querySelector('b')!.textContent = v.name;
        b.querySelector('small')!.textContent = eventInfo?.[v.id] ?? (later ? goingLabel(count) : level);
        b.onclick = () => pick.current(v.id);
        return b;
      };
      markers.current = [];
      venues.forEach(v => {
        const count = later ? v.goingTonight : v.hereNow; const level = levelFor(count);
        // What earns a place on a crowded map: how busy it is, friends there, an event that night, then clubs.
        const nf = (friendsAt[v.id] ?? []).length;
        items.push({ v, el: null, mk: null, ll: [v.lng, v.lat], active: level !== 'Quiet' || nf > 0, w: Math.min(240, 62 + v.name.length * 7.4), h: nf ? 88 : 46,
          score: levelStep(level) * 100 + count + nf * 60 + (v.tonight || eventInfo?.[v.id] ? 40 : 0) + (v.type === 'club' || v.type === 'afters' || v.type === 'event' ? 15 : 0) });
      });
      items.sort((a, b) => b.score - a.score);
      // Zoomed out, only the spots that matter most show. Zooming in reveals the rest: names where there is room, icons where there is not.
      layout.current = () => {
        const z = m.getZoom(), W = el.current?.clientWidth ?? 0, H = el.current?.clientHeight ?? 0;
        const cap = z < 12.4 ? 10 : z < 13.1 ? 22 : z < 13.8 ? 45 : z < 14.5 ? 90 : 9999;   // quiet spots allowed at this zoom
        const placed: number[][] = [[0, 0, W, 272]]; let quiet = 0;   // the search bar and filters cover the top of the map
        const free = (b: number[]) => !placed.some(q => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1]);
        for (const it of items) {
          const p = m.project(it.ll);
          let mode = 'hide';
          if (p.x > -30 && p.x < W + 30 && p.y > -30 && p.y < H + 30 && (it.active || quiet < cap)) {
            const full = [p.x - it.w / 2, p.y - it.h / 2, p.x + it.w / 2, p.y + it.h / 2], dot = [p.x - 17, p.y - 17, p.x + 17, p.y + 17];
            if ((it.active || z >= 13.4) && free(full)) { placed.push(full); mode = 'full'; }
            else if (free(dot) || it.active) { placed.push(dot); mode = 'dot'; }
            if (mode !== 'hide' && !it.active) quiet++;
          }
          if (mode === 'hide') { if (it.mk) { it.mk.remove(); it.mk = null; } continue; }
          if (!it.el) it.el = build(it.v);
          if (!it.mk) { it.mk = new maplibregl.Marker({ element: it.el }).setLngLat(it.ll).addTo(m); markers.current.push(it.mk); }
          it.el.classList.toggle('dot', mode === 'dot');
        }
      };
      layout.current();
    };
    const safe = () => { try { draw(); } catch { /* style swapped mid-draw; the next styledata redraws */ } };
    if (m.isStyleLoaded()) safe();
    m.on('styledata', safe);
    return () => { m.off('styledata', safe); };
  }, [venues, later, dark, friendsAt, eventInfo, area]);

  return <div ref={el} className="map" />;
}
