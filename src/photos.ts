// Every place and event gets a picture, the most truthful one there is:
//   1. the event's own, published by whoever runs it (image_url in the database, or photos.json for older ones),
//   2. the place's own, from its website, checked by eye (photos.json),
//   3. a free-license photo of that kind of place or night (public/scenes, from Pexels), always marked "not this place".
// Pictures 1 and 2 are shown from their owner's site, the way a message shows a link preview; FOMO keeps no copy.
import type { EventItem, Venue } from './data';
import list from './photos.json';
import { hash, kindOf } from './scenes';
export interface Photo { url: string; ratio: number; from: string; mood?: boolean; flyer?: boolean; }   // flyer: the event's own artwork, which usually has words on it
const P = list as unknown as { events: Record<string, [string, number]>; venues: Record<string, [string, number]> };
const MOOD = { cocktail: [1.5, 1.51, 0.67, 1.5, 1.5, 1.5, 0.56, 1.51, 1.5, 1.5, 1.5], beer: [1.5, 1.5, 0.75, 1.5, 1.5, 0.67], club: [1.63, 1.5, 1.5, 1.5, 1.5, 1.5], live: [1.5, 1.5, 1.5, 1.33, 1.5, 0.75], run: [1.78, 1.78, 1.78, 1.5, 1.78], wine: [1.5, 1.5, 0.8, 1.5, 1.5, 1.5], pub: [1.5, 0.75, 1.0, 1.5, 1.5, 1.5, 0.56, 1.5, 1.5, 1.5], yoga: [0.81, 1.5, 1.5, 1.5], market: [1.5, 0.75, 1.5, 1.5], beach: [1.5, 1.5, 0.67], roof: [0.75, 0.75, 0.75, 0.75, 0.75], arena: [1.5, 1.78, 1.5, 1.5, 1.5] };
type Mood = keyof typeof MOOD;
const broken = new Set<string>();   // pictures that failed to load this session
export const markBroken = (url: string) => { broken.add(url); };
const site = (u: string) => { try { return new URL(u).hostname.replace(/^(www|uploads|images?|cdn|static1?)\./, ''); } catch { return ''; } };
const make = (p: [string, number] | undefined, from: string): Photo | null => p && !broken.has(p[0]) ? { url: p[0], ratio: p[1], from } : null;
const mood = (k: Mood, id: string): Photo => { const n = hash(id) % MOOD[k].length; return { url: `/scenes/${k}${n}.jpg`, ratio: MOOD[k][n], from: '', mood: true }; };
const venueMood = (v: Pick<Venue, 'name' | 'type'>): Mood => {
  const t = v.name;
  if (/roof|sky ?bar|\bedge\b/i.test(t)) return 'roof';
  if (/arena|amphitheat|stadium|coliseum|\bhall\b/i.test(t)) return 'arena';
  if (/theat(er|re)|music|\blive\b|jazz|blues/i.test(t)) return 'live';
  if (/brew|\btap|taproom|taphouse|ale\b|beer|growler|hops/i.test(t)) return 'beer';
  if (/wine|vino|vine|cellar|champagne/i.test(t)) return 'wine';
  if (/beach|tiki|\bpier\b|island|sand|cabana|marina/i.test(t)) return 'beach';
  if (/pub\b|tavern|irish|saloon|sports|dive|billiard|legion|vfw|moose|eagles/i.test(t)) return 'pub';
  if (/market|\bpark\b/i.test(t)) return 'market';
  if (v.type === 'club' || v.type === 'afters') return 'club';
  return (['cocktail', 'pub', 'cocktail', 'pub', 'wine'] as const)[hash(t) % 5];
};
const EVENT_MOOD: Partial<Record<ReturnType<typeof kindOf>, Mood>> = { club: 'club', rooftop: 'roof', cocktail: 'cocktail', live: 'live', fireworks: 'arena', pool: 'beach', boat: 'roof', comedy: 'live', theater: 'arena', run: 'run', wellness: 'yoga', festival: 'arena', beach: 'beach', dinner: 'wine', community: 'market', games: 'pub' };
export const ownPhoto = (v: Pick<Venue, 'id' | 'name'>): Photo | null => make(P.venues[v.id], v.name);
export const venuePhoto = (v: Pick<Venue, 'id' | 'name' | 'type'>): Photo => ownPhoto(v) ?? mood(venueMood(v), v.id);
export const eventPhoto = (e: Pick<EventItem, 'id' | 'url' | 'image' | 'venueId' | 'venue' | 'title' | 'lineup' | 'category'>): Photo => {
  if (e.image) { const [u, r] = e.image.split('#r='); const p = make([u, Number(r) || 1.2], e.url ? site(e.url) : e.venue); if (p) return { ...p, flyer: true }; }
  const own = make(e.url ? P.events[e.url] : undefined, e.url ? site(e.url) : ''); if (own) return { ...own, flyer: true };
  return make(P.venues[e.venueId], e.venue) ?? mood(EVENT_MOOD[kindOf(e)] ?? 'cocktail', e.title);
};
export const credit = (p: Photo) => p.mood ? 'Photo from Pexels, for the mood. Not this place.' : `Picture from ${p.from}`;
// Artwork with words is shown whole, like a poster on a wall. Plain photos may fill the space.
export const isPoster = (p: Photo) => !!p.flyer;
