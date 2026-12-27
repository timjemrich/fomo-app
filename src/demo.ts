// Demo crowd: made-up people, so a full night can be tried out before real ones are here.
//
// Everything here stays on this device. While it is on, the app only READS places and events from the database and
// never writes to it, so made-up people can never reach anyone else. Turned on with ?demo=1 in the address (off with
// ?demo=0), or by tapping the word "Settings" five times, which adds a switch there.
import type { Friend, Venue } from './data';
import { hash } from './scenes';
const get = (k: string) => { try { return localStorage.getItem(k) === 'true'; } catch { return false; } };
const put = (k: string, v: boolean) => { try { if (v) localStorage.setItem(k, 'true'); else localStorage.removeItem(k); } catch { /* private mode */ } };
try { const u = new URL(location.href); const d = u.searchParams.get('demo'); if (d !== null) { put('demo', d !== '0'); put('demoSeen', d !== '0'); u.searchParams.delete('demo'); history.replaceState(null, '', u.pathname + u.search + u.hash); } } catch { /* no address to read */ }
export const demo = get('demo');
export const demoUnlocked = () => get('demoSeen');
export const unlockDemo = () => put('demoSeen', true);
export const setDemo = (on: boolean) => { put('demo', on); location.reload(); };

export const START = 20, END = 27;   // 8 PM to 3 AM, in hours
export const clockOf = (h: number) => { const m = Math.round((h % 1) * 60), x = Math.floor(h) % 24; return `${x % 12 || 12}:${String(m).padStart(2, '0')} ${x < 12 ? 'AM' : 'PM'}`; };
const bell = (h: number, peak: number, wide: number) => Math.exp(-(((h - peak) / wide) ** 2));

// How full a place gets at its best. Streets with many bars get more people, as they do in real life.
let known: Venue[] | null = null, top = new Map<string, number>();
function peaks(all: Venue[]) {
  if (known === all || (known && known.length === all.length && known[0]?.id === all[0]?.id)) return top;
  known = all; top = new Map(); const spots = all.filter(v => v.type !== 'event' || v.tonight);
  const scored = spots.map(v => { let near = 0; for (const o of spots) if (Math.abs(o.lat - v.lat) < .006 && Math.abs(o.lng - v.lng) < .007) near++; const luck = (hash(v.id + v.name) % 1000) / 1000; return { v, s: Math.min(1, near / 22) * .55 + luck * .75 + (v.type === 'club' ? .3 : 0) + (v.tonight ? .3 : 0) - (v.type === 'event' ? .55 : 0), luck }; }).sort((a, b) => b.s - a.s);
  scored.forEach(({ v, luck }, i) => top.set(v.id, i < 8 ? 75 + luck * 60 : i < 24 ? 34 + luck * 32 : i < 64 ? 12 + luck * 16 : luck * 7)); return top;
}
export function crowdAt(all: Venue[], hour: number): Venue[] {
  const p = peaks(all);
  return all.map(v => { const m = p.get(v.id) ?? 0, late = v.type === 'club' || v.type === 'afters'; const peak = (late ? 25.2 : 23) + ((hash(v.id) % 10) - 5) / 8; return { ...v, hereNow: Math.round(m * bell(hour, peak, late ? 2 : 2.4)), goingTonight: Math.round(m * bell(23.5, peak, 3)) }; });
}
const NAMES = ['Nina', 'Theo', 'Jules', 'Marco', 'Sam', 'Ivy'];
const NIGHT: [number, number, number][][] = [[[20.75, 23, 1], [23.25, 27, 0]], [[23.5, 27, 0]], [[21.5, 26.5, 2]], [[22, 26, 4]], [[21, 22.75, 3], [23, 26.5, 0]], [[22.5, 27, 7]]];   // [arrives, leaves, the nth busiest place]
export function friendsAtHour(all: Venue[], hour: number): Friend[] {
  const p = peaks(all); const best = all.filter(v => v.type !== 'event').sort((a, b) => (p.get(b.id) ?? 0) - (p.get(a.id) ?? 0));
  return NAMES.map((name, i) => {
    const now = NIGHT[i].find(s => hour >= s[0] && hour < s[1]), next = NIGHT[i].find(s => s[0] > hour); const s = now ?? next; const v = s ? best[s[2] % Math.max(1, best.length)] : undefined;
    return { id: 'demo' + i, name, initials: name.slice(0, 2).toUpperCase(), handle: name.toLowerCase() + '.demo', avatar: `/scenes/face${i}.jpg`, close: true, myClose: true, venueId: v?.id, status: now ? 'here' : v ? 'going' : undefined, goingAt: !now && s ? clockOf(s[0]).replace(':00', '') : undefined, spots: [] } as Friend;
  });
}
