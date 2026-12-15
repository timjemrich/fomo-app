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
// Everything outside the open area is shaded. The shade is drawn on its own layer above the map and blurred as a picture,
// so its edge is one smooth fade that looks the same at every zoom level instead of a line or a stack of bands.
const world: Ring = [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]];
const fogData = (holes: Ring[]) => ({ type: 'FeatureCollection' as const, features: [{ type: 'Feature' as const, properties: {}, geometry: { type: 'Polygon' as const, coordinates: [world, ...holes] } }] });
const FOG_MARGIN = 40;   // the shade layer overhangs the screen by this much so the blur has something to work with at the edges
export default function MapView({ venues, later, dark, onPick, friendsAt, city, eventInfo, locked = [], onLocked, area, me, focus, favs }: { city: City; venues: Venue[]; later: boolean; dark: boolean; onPick: (id: string) => void; friendsAt: Record<string, { i: string; a?: string }[]>; eventInfo?: Record<string, string>; locked?: City[]; onLocked?: (name: string) => void; area?: Ring[]; me?: { lat: number; lng: number } | null; focus?: { lat: number; lng: number; n: number } | null; favs?: Set<string> }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const markers = useRef<maplibregl.Marker[]>([]);
  const fogMap = useRef<maplibregl.Map | null>(null);
  const meMark = useRef<maplibregl.Marker | null>(null);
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
      // The shade layer: a second, picture-only map that follows the first one's every move.
      if (locked.length) {
        try {
          const holder = document.createElement('div'); holder.className = 'fogmap'; holder.style.inset = `-${FOG_MARGIN}px`;
          m.getCanvas().insertAdjacentElement('afterend', holder);
          const f = new maplibregl.Map({ container: holder, interactive: false, attributionControl: false, fadeDuration: 0, center: m.getCenter(), zoom: m.getZoom(),
            style: { version: 8, sources: { fog: { type: 'geojson', data: fogData([ring(city.lng, city.lat, 30)]) } }, layers: [{ id: 'fog', type: 'fill', source: 'fog', paint: { 'fill-color': dark ? '#000000' : '#2B2A20', 'fill-opacity': 1, 'fill-antialias': false } }] } });
          m.on('move', () => f.jumpTo({ center: m.getCenter(), zoom: m.getZoom(), bearing: m.getBearing(), pitch: m.getPitch() }));
          m.on('resize', () => f.resize());
          fogMap.current = f;
        } catch { /* no second picture layer on this device: the map simply has no shade */ }
      }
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
    return () => { fogMap.current?.remove(); fogMap.current = null; meMark.current = null; m.remove(); map.current = null; };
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
      const items: { v: Venue; el: HTMLElement | null; mk: maplibregl.Marker | null; ll: [number, number]; score: number; active: boolean; fav: boolean; w: number; h: number }[] = [];
      const build = (v: Venue) => {
        const count = later ? v.goingTonight : v.hereNow;
        const level = levelFor(count);
        const b = document.createElement('button');
        const fav = !!favs?.has(v.id);
        b.className = 'pin' + (level === 'Quiet' ? ' quiet' : '') + (fav ? ' fav' : '');
        b.setAttribute('aria-label', v.name);
        b.innerHTML = '<span class="who"></span><span class="tagline"><span class="ic">' + (fav ? HEART : v.tonight || eventInfo?.[v.id] ? TYPE_ICON.event : TYPE_ICON[v.type]) + '</span><span class="txt"><b></b><small></small></span></span>';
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
        const nf = (friendsAt[v.id] ?? []).length; const fav = !!favs?.has(v.id);   // my favorite spots always stay on the map as a heart; the name follows the usual rules
        items.push({ v, el: null, mk: null, ll: [v.lng, v.lat], active: level !== 'Quiet' || nf > 0, fav, w: Math.min(240, 62 + v.name.length * 7.4), h: nf ? 88 : 46,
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
          if (p.x > -30 && p.x < W + 30 && p.y > -30 && p.y < H + 30 && (it.active || it.fav || quiet < cap)) {
            const full = [p.x - it.w / 2, p.y - it.h / 2, p.x + it.w / 2, p.y + it.h / 2], dot = [p.x - 17, p.y - 17, p.x + 17, p.y + 17];
            if ((it.active || z >= 13.4) && free(full)) { placed.push(full); mode = 'full'; }
            else if (free(dot) || it.active || it.fav) { placed.push(dot); mode = 'dot'; }
            if (mode !== 'hide' && !it.active && !it.fav) quiet++;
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
  }, [venues, later, dark, friendsAt, eventInfo, area, favs]);

  // The open area: the city's drawn border, or the outline of its venues, or a plain circle until those have loaded.
  useEffect(() => {
    const f = fogMap.current; if (!f) return;
    const data = fogData(city.border ? city.border : area?.length ? area : [ring(city.lng, city.lat, 30)]);
    const put = () => (f.getSource('fog') as maplibregl.GeoJSONSource | undefined)?.setData(data);
    if (f.isStyleLoaded()) put(); else f.once('load', put);
  }, [city.id, area, dark]);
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
