// Data layer. Everything here is sample data behind one small interface, so a real
// backend can replace it without touching the screens.
import tampaBorder from './tampa-border.json';
export type Level = 'Quiet' | 'Lively' | 'Busy' | 'Packed';
export type VenueType = 'bar' | 'club' | 'afters' | 'event';
// An upcoming event: a party at a venue, or a festival, live show or wellness event at its own location.
export interface EventItem { id: string; venueId: string; venue: string; city: string; title: string; lineup: string[]; day: string; time: string; category: string; featured?: boolean; url?: string; image?: string; }
// "Get tickets" is for things you buy a way into: not for anything that says it is free, or a market or a walk-up gathering.
export const ticketed = <T extends { url?: string; title: string; lineup: string[]; category?: string }>(e: T): e is T & { url: string } => !!e.url && e.category !== 'community' && !/\bfree\b|no cover/i.test(e.title + ' ' + e.lineup.join(' '));
// featured = a paid placement. It is always labeled and never changes a venue's crowd level or sort position.
// url = where tickets are sold (the organiser's or ticket seller's own page).
export interface Party { title: string; lineup: string[]; time: string; featured?: boolean; tickets?: boolean; url?: string; }
export interface Venue { id: string; name: string; type: VenueType; tonight?: Party; tables?: boolean; kind: string; miles: number; lat: number; lng: number; hereNow: number; goingTonight: number; closes: string; late?: boolean; }
// Two levels: every friend can see your profile. Close is one-way: marking someone close lets THEM see where you are and where
// you are going. close = they share with me (I can see them); myClose = I share with them.
export interface Friend { id: string; name: string; initials: string; handle: string; avatar?: string; close: boolean; myClose?: boolean; shareLive?: boolean; spots?: string[]; venueId?: string; status?: 'here' | 'going'; goingAt?: string; plan?: string; }

// Safety rule: a venue with only a few people never shows a number or a low level
// that could single someone out. Below MIN_CROWD it is simply "Quiet".
export const MIN_CROWD = 8;
export function levelFor(count: number): Level {
  if (count < MIN_CROWD) return 'Quiet';
  if (count < 25) return 'Lively';
  if (count < 60) return 'Busy';
  return 'Packed';
}
export const LEVELS: Level[] = ['Quiet', 'Lively', 'Busy', 'Packed'];
export const levelStep = (l: Level) => LEVELS.indexOf(l) + 1;
export function goingLabel(n: number) { return n < MIN_CROWD ? 'A few going' : `${n} going`; }

// live = open for use. The other cities are listed as coming soon and locked on the map.
// border = the outline of the open area, drawn like a state line: the real shoreline on the water, a natural wandering line inland.
export interface City { id: string; name: string; lat: number; lng: number; zoom: number; live?: boolean; border?: [number, number][][]; venues: Venue[]; }
// Tampa Bay: Tampa, St. Petersburg, Clearwater and the beaches. Wherever the border meets the Gulf or the bay it sits on the real
// shoreline, traced from the map's own water data; the barrier islands, Davis Islands and Tierra Verde are their own pieces. Rivers,
// canals, port slips and bridges are passed over so the coast reads as one clean edge. Inland the line runs just above Westchase and
// flows around Tampa's outskirts.
const TAMPA = tampaBorder as unknown as { edge: [number, number][][] };
// One activity line from someone who shares with me: out right now, or planning to go on a day.
export interface FeedItem { friendId: string; name: string; venueId: string; venue: string; city: string; day: string; status: 'here' | 'going'; }
// Sample cities. In the real app any city can be searched; venues come from a places provider.
export const CITIES: City[] = [
  { id: 'tampa', name: 'Tampa Bay, FL', lat: 27.9495, lng: -82.4595, zoom: 12.6, live: true, border: TAMPA.edge, venues: [
    { id: 'seventh', type: 'club', tables: true, tonight: { title: 'Low End Theory', lineup: ['Mara Voss', 'DJ Okuma', 'Halden'], time: '10 PM to 3 AM', tickets: true }, name: 'Seventh & Vine', kind: 'Club · Ybor City', miles: 1.8, lat: 27.9602, lng: -82.4372, hereNow: 71, goingTonight: 88, closes: '3 AM' },
    { id: 'copper', type: 'bar', name: 'The Copper Rail', kind: 'Cocktail bar · Downtown', miles: 0.4, lat: 27.9478, lng: -82.4584, hereNow: 44, goingTonight: 39, closes: '2 AM' },
    { id: 'palma', type: 'club', tables: true, tonight: { title: 'Palma Fridays', lineup: ['Sol Reyes', 'Kito'], time: '10 PM to 3 AM', featured: true, tickets: true }, name: 'Palma', kind: 'Lounge · SoHo', miles: 1.6, lat: 27.9372, lng: -82.4829, hereNow: 33, goingTonight: 52, closes: '3 AM' },
    { id: 'bayline', type: 'bar', tonight: { title: 'Sunset Sessions', lineup: ['Noa Lind'], time: '6 PM to 11 PM' }, name: 'Bayline', kind: 'Rooftop · Water Street', miles: 0.7, lat: 27.9365, lng: -82.4440, hereNow: 19, goingTonight: 27, closes: '1 AM' },
    { id: 'thevault', type: 'afters', tonight: { title: 'Sunrise Service', lineup: ['Halden', 'Ines Okafor', 'Special guest'], time: '3 AM to 9 AM', tickets: true }, name: 'The Vault', kind: 'Club · Ybor City', late: true, miles: 1.9, lat: 27.9725, lng: -82.4265, hereNow: 3, goingTonight: 74, closes: '9 AM' },
    { id: 'nightshift', type: 'bar', name: 'Night Shift', kind: 'Dive bar · Seminole Heights', miles: 3.1, lat: 27.9712, lng: -82.4596, hereNow: 4, goingTonight: 5, closes: '2 AM' },
  ] },
  { id: 'miami', name: 'Miami, FL', lat: 25.7830, lng: -80.1700, zoom: 11.9, venues: [
    { id: 'saltroom', type: 'club', tables: true, tonight: { title: 'Salt Room Saturdays', lineup: ['Ilan Mor', 'Vesper', 'Teo Arce'], time: '11 PM to 5 AM', featured: true, tickets: true }, name: 'Salt Room', kind: 'Club · South Beach', miles: 4.2, lat: 25.7825, lng: -80.1325, hereNow: 96, goingTonight: 140, closes: '5 AM' },
    { id: 'casaverde', type: 'bar', name: 'Casa Verde', kind: 'Bar · Wynwood', miles: 1.9, lat: 25.8012, lng: -80.1992, hereNow: 58, goingTonight: 61, closes: '3 AM' },
    { id: 'marea', type: 'bar', tonight: { title: 'Rooftop Disco', lineup: ['Camila Roux'], time: '8 PM to 2 AM' }, name: 'Marea', kind: 'Rooftop · Brickell', miles: 0.6, lat: 25.7632, lng: -80.1930, hereNow: 37, goingTonight: 45, closes: '2 AM' },
    { id: 'terrace', type: 'afters', tonight: { title: 'Morning Terrace', lineup: ['Vesper', 'Ayo Lanre'], time: '4 AM to noon' }, name: 'Terrace 11', kind: 'Club · Downtown', late: true, miles: 1.1, lat: 25.7790, lng: -80.2010, hereNow: 2, goingTonight: 120, closes: 'noon' },
    { id: 'littlepalm', type: 'bar', name: 'Little Palm', kind: 'Lounge · Midtown', miles: 2.4, lat: 25.8098, lng: -80.1910, hereNow: 6, goingTonight: 14, closes: '2 AM' },
  ] },
  // Real cities: their venues come from the database, so there is no sample list here.
  { id: 'nyc', name: 'New York, NY', lat: 40.7265, lng: -73.9870, zoom: 12.6, venues: [] },
  { id: 'la', name: 'Los Angeles, CA', lat: 34.0750, lng: -118.3300, zoom: 11.6, venues: [] },
  { id: 'austin', name: 'Austin, TX', lat: 30.2672, lng: -97.7431, zoom: 12.8, venues: [] },
  { id: 'denver', name: 'Denver, CO', lat: 39.7480, lng: -104.9900, zoom: 12.6, venues: [] },
  { id: 'nola', name: 'New Orleans, LA', lat: 29.9560, lng: -90.0700, zoom: 12.8, venues: [] },
  { id: 'phoenix', name: 'Phoenix, AZ', lat: 33.4600, lng: -112.0700, zoom: 12.4, venues: [] },
  { id: 'scottsdale', name: 'Scottsdale, AZ', lat: 33.4942, lng: -111.9261, zoom: 13.0, venues: [] },
  { id: 'asbury', name: 'Asbury Park, NJ', lat: 40.2204, lng: -74.0068, zoom: 13.9, venues: [
    { id: 'anchor', type: 'bar', name: 'The Anchor Room', kind: 'Cocktail bar', miles: 0.4, lat: 40.2212, lng: -74.0042, hereNow: 48, goingTonight: 46, closes: '2 AM' },
    { id: 'sable', type: 'bar', name: 'Sable', kind: 'Lounge', miles: 0.7, lat: 40.2168, lng: -74.0078, hereNow: 21, goingTonight: 31, closes: '2 AM' },
    { id: 'lowtide', type: 'bar', name: 'Low Tide', kind: 'Beach bar', miles: 0.2, lat: 40.2236, lng: -74.0009, hereNow: 17, goingTonight: 12, closes: '1 AM' },
    { id: 'juniper', type: 'club', tonight: { title: 'Juniper Nights', lineup: ['Rhys Calder', 'Mina K'], time: '10 PM to 3 AM' }, name: 'Juniper Hall', kind: 'Club', miles: 1.1, lat: 40.2151, lng: -74.0124, hereNow: 12, goingTonight: 64, closes: '3 AM' },
  ] },
];

export const FRIENDS: Friend[] = [
  { id: 'maya', name: 'Maya', initials: 'MA', handle: 'maya.r', close: true, spots: ['Seventh & Vine', 'Bayline'], venueId: 'seventh', status: 'here' },
  { id: 'dev', name: 'Dev', initials: 'DE', handle: 'devp', close: true, spots: ['Seventh & Vine', 'The Vault'], venueId: 'seventh', status: 'here' },
  { id: 'chris', name: 'Chris', initials: 'CH', handle: 'chris.t', close: true, spots: ['The Copper Rail'], venueId: 'copper', status: 'going', goingAt: '10 PM' },
  { id: 'marcus', name: 'Marcus', initials: 'MK', handle: 'marcusk', close: false, shareLive: true, spots: ['Palma', 'Salt Room'], venueId: 'palma', status: 'here' },
  { id: 'lena', name: 'Lena', initials: 'LE', handle: 'lena.v', close: false, spots: ['Bayline'], venueId: 'bayline', status: 'here' },
  { id: 'sofia', name: 'Sofia', initials: 'SO', handle: 'sofiam', close: false, spots: ['Salt Room', 'Marea'], venueId: 'saltroom', status: 'going', goingAt: '11 PM', plan: 'Miami · Saturday, Dec 19' },
];
export const REQUESTS: Friend[] = [{ id: 'jordan', name: 'Jordan', initials: 'JO', handle: 'jordan.w', close: false, spots: ['Night Shift'] }];

// Real places from OpenStreetMap (free). They carry no crowd numbers, so they show as Quiet until
// real people check in. Fails silently when the service cannot be reached; the sample venues remain.
export async function fetchRealVenues(city: City, limit = 60): Promise<Venue[]> {
  const q = `[out:json][timeout:20];nwr["amenity"~"^(bar|pub|nightclub)$"]["name"](around:6000,${city.lat},${city.lng});out center tags 300;`;
  try {
    const r = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: new URLSearchParams({ data: q }) });
    if (!r.ok) return [];
    const j = await r.json() as { elements: { id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> }[] };
    const miles = (lat: number, lng: number) => { const dy = (lat - city.lat) * 69, dx = (lng - city.lng) * 69 * Math.cos(city.lat * Math.PI / 180); return Math.round(Math.hypot(dx, dy) * 10) / 10; };
    const taken = new Set(city.venues.map(v => v.name.toLowerCase()));
    return j.elements.flatMap(e => {
      const lat = e.lat ?? e.center?.lat, lng = e.lon ?? e.center?.lon, t = e.tags ?? {};
      if (lat == null || lng == null || !t.name || taken.has(t.name.toLowerCase())) return [];
      taken.add(t.name.toLowerCase());
      const club = t.amenity === 'nightclub';
      return [{ id: 'osm' + e.id, name: t.name, type: club ? 'club' as const : 'bar' as const, kind: club ? 'Club' : t.amenity === 'pub' ? 'Pub' : 'Bar', miles: miles(lat, lng), lat, lng, hereNow: 0, goingTonight: 0, closes: 'late' }];
    }).sort((a, b) => a.miles - b.miles).slice(0, limit);
  } catch { return []; }
}

// Ticket partners. Each "Get tickets" tap opens the seller's page through a link that identifies FOMO,
// so sales can be credited back. `ref` and the promo code are placeholders until a partner issues real ones.
export function ticketLink(baseUrl: string, venueId: string) {
  const u = new URL(baseUrl); u.searchParams.set('ref', 'fomo'); u.searchParams.set('utm_source', 'fomo'); u.searchParams.set('utm_campaign', venueId);
  return u.toString();
}
export const SAMPLE_PROMO = 'FOMO';
