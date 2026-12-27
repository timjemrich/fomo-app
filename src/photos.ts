// Real pictures: the one an organiser or a bar publishes for links to its own page. FOMO shows it from their site, the way a
// message shows a link preview, credits it, and keeps no copy. No picture of a place is ever a stand-in from somewhere else:
// with no real one, the app shows none. photos.json was checked by eye (logos, spam and wrong places left out).
import type { EventItem, Venue } from './data';
import list from './photos.json';
export interface Photo { url: string; ratio: number; from: string; }
const P = list as unknown as { events: Record<string, [string, number]>; venues: Record<string, [string, number]> };
const broken = new Set<string>();   // pictures that failed to load this session
export const markBroken = (url: string) => { broken.add(url); };
const site = (u: string) => { try { return new URL(u).hostname.replace(/^(www|uploads|images?|cdn|static1?)\./, ''); } catch { return ''; } };
const make = (p: [string, number] | undefined, from: string): Photo | null => p && !broken.has(p[0]) ? { url: p[0], ratio: p[1], from } : null;
export const venuePhoto = (v: Pick<Venue, 'id' | 'name'>): Photo | null => make(P.venues[v.id], v.name);
export const eventPhoto = (e: Pick<EventItem, 'url' | 'venueId' | 'venue'>): Photo | null => make(e.url ? P.events[e.url] : undefined, e.url ? site(e.url) : '') ?? make(P.venues[e.venueId], e.venue);
