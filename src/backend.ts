// Connection to the real database (Supabase). It is switched on only when both keys below are set
// (in a .env file: VITE_SUPABASE_URL and VITE_SUPABASE_KEY, the publishable key). Without them the app keeps using
// the sample data in data.ts. Each function maps to a rule tested in backend/test.mjs.
// Status: compiles, but has not been run against a live project yet.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { ticketed } from './data';
import type { EventItem, FeedItem, Friend, Level, Party, Venue, VenueType } from './data';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = (import.meta.env.VITE_SUPABASE_KEY ?? import.meta.env.VITE_SUPABASE_ANON_KEY) as string | undefined; // the publishable key
export const live = !!(url && key);
// The project address and the publishable key, for the iPhone app's own code. Both are public by design.
export const project = { url: url ?? '', key: key ?? '' };
const db: SupabaseClient | null = live ? createClient(url!, key!) : null;
const need = () => { if (!db) throw new Error('Backend is not configured'); return db; };
const check = <T,>(r: { data: T | null; error: { message: string } | null }): T => { if (r.error) throw new Error(r.error.message); return r.data as T; };
const today = () => new Date().toISOString().slice(0, 10);

// Sign-up and sign-in by text message code.
// Sign-in by a link sent to the person's email; opening it returns to the app signed in (codes can replace this later).
export const sendCode = async (email: string) => { check(await need().auth.signInWithOtp({ email, options: { shouldCreateUser: true, emailRedirectTo: window.location.origin } })); };
// Email and password: no email round-trip, and the phone stays signed in until the person signs out.
export const signIn = async (email: string, password: string) => { const r = await need().auth.signInWithPassword({ email, password }); if (r.error) throw new Error(r.error.message); };
// Returns true when the account is ready right away, false when the project still requires an email confirmation first.
export const signUp = async (email: string, password: string) => { const r = await need().auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin } }); if (r.error) throw new Error(r.error.message); return !!r.data.session; };
export const verifyCode = async (email: string, token: string) => check(await need().auth.verifyOtp({ email, token, type: 'email' }));
export const onAuth = (cb: (signedIn: boolean) => void) => { const c = need(); c.auth.getSession().then(r => cb(!!r.data.session)); const s = c.auth.onAuthStateChange((_e, session) => cb(!!session)); return () => s.data.subscription.unsubscribe(); };
export const signOut = async () => { await need().auth.signOut(); };
// True when the saved sign-in still belongs to a real account (an account deleted elsewhere leaves a stale sign-in behind).
export const accountExists = async () => { const r = await need().auth.getUser(); return !r.error && !!r.data.user; };
export const myId = async () => (await need().auth.getSession()).data.session?.user.id ?? null;

export interface Me { display_name: string; handle: string | null; avatar: string | null; ghost: boolean; is_public: boolean; share_live: 'close' | 'friends'; checkout_mode: 'close' | 'hours'; checkin_hours: number; notify_going?: boolean; notify_here?: boolean; notify_friends?: boolean; notify_favorites?: boolean; }
export const loadMe = async () => { const id = await myId(); return id ? check(await need().from('profiles').select('*').eq('id', id).maybeSingle()) as Me | null : null; };
// Creating the profile needs every required field, so it is its own call; later edits change only what is passed.
export const createMe = async (p: { display_name: string; handle: string; confirmed_adult: boolean }) => { const id = await myId(); if (id) check(await need().from('profiles').insert({ id, ...p })); };
export const saveMe = async (patch: Partial<Me>) => { const id = await myId(); if (id) check(await need().from('profiles').update(patch).eq('id', id)); };

const stampDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// Event times are shown in the city's own clock, not the phone's: a 9 PM show in Denver reads 9 PM from anywhere.
const TZ: Record<string, string> = { la: 'America/Los_Angeles', austin: 'America/Chicago', nola: 'America/Chicago', denver: 'America/Denver', phoenix: 'America/Phoenix', scottsdale: 'America/Phoenix' };
const tzOf = (city: string) => TZ[city] ?? 'America/New_York';
const dayOfStamp = (s: string, city = '') => city ? new Intl.DateTimeFormat('en-CA', { timeZone: tzOf(city), year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(s)) : stampDay(new Date(s));
const clock = (s: string, city: string, minutes = true) => new Date(s).toLocaleTimeString('en-US', { timeZone: tzOf(city), hour: 'numeric', ...(minutes ? { minute: '2-digit' } : {}) });
// Every venue in a city, fetched once in pages of 1,000 (the most the server returns at a time) and kept for the session.
const venueCache = new Map<string, unknown[]>();
async function allVenues(city: string): Promise<unknown[]> {
  const hit = venueCache.get(city); if (hit) return hit;
  const all: unknown[] = [];
  for (let from = 0; from < 20000; from += 1000) {
    const page = check(await need().from('venues').select('*').eq('city', city).order('id').range(from, from + 999)) as unknown[];
    all.push(...page); if (page.length < 1000) break;
  }
  venueCache.set(city, all); return all;
}
// Only ordinary web addresses are ever opened from the app.
const link = (u: string | null | undefined) => (u && /^https?:\/\//i.test(u) ? u : undefined);
// Upcoming events in one city, soonest first.
export async function loadEvents(city: string): Promise<EventItem[]> {
  const rows = check(await need().from('events').select('id, venue_id, title, lineup, starts_at, ends_at, featured, category, ticket_url, source_url, image_url, venues!inner(name, city)').eq('venues.city', city).gte('ends_at', new Date().toISOString()).order('starts_at').limit(1000)) as unknown as { id: number; venue_id: string; title: string; lineup: string[]; starts_at: string; featured: boolean; category: string | null; ticket_url: string | null; source_url: string | null; image_url: string | null; venues: { name: string; city: string } }[];
  // "Time TBA" is written in the lineup when the organiser has not said; the stored hour is then only a placeholder.
  const tba = /^time tba[.:]?\s*/i;
  return rows.map(e => ({ id: String(e.id), venueId: e.venue_id, venue: e.venues.name, city: e.venues.city, title: e.title, lineup: e.lineup.map(x => x.replace(tba, '')).filter(Boolean), day: dayOfStamp(e.starts_at, e.venues.city), time: e.lineup.some(x => tba.test(x)) ? 'Time TBA' : clock(e.starts_at, e.venues.city), category: e.category ?? 'party', featured: e.featured, url: link(e.ticket_url ?? e.source_url), image: e.image_url ?? undefined }));
}
// Venues with crowd levels for one city and day. Numbers below the minimum crowd never leave the database.
export async function loadCity(city: string, day = today()): Promise<(Venue & { level: Level; going: number | null })[]> {
  const c = need();
  const [venues, crowd, events] = await Promise.all([
    allVenues(city),
    c.rpc('crowd_for_city', { p_city: city, p_day: day }),
    c.from('events').select('*, venues!inner(city)').eq('venues.city', city).gte('ends_at', new Date().toISOString()),
  ]);
  const levels = new Map((check(crowd) as { venue_id: string; level: Level; going: number | null }[]).map(r => [r.venue_id, r]));
  const parties = new Map<string, Party>();
  for (const e of check(events) as { venue_id: string; title: string; lineup: string[]; starts_at: string; ends_at: string; featured: boolean; ticket_url: string | null; source_url?: string | null }[]) {
    const t = (s: string) => clock(s, city, new Date(s).getMinutes() !== 0);
    if (dayOfStamp(e.starts_at, city) === day && !parties.has(e.venue_id)) parties.set(e.venue_id, { title: e.title, lineup: e.lineup, time: `${t(e.starts_at)} to ${t(e.ends_at)}`, featured: e.featured, tickets: ticketed({ url: link(e.ticket_url ?? e.source_url), title: e.title, lineup: e.lineup, category: (e as { category?: string }).category }), url: link(e.ticket_url ?? e.source_url) });
  }
  return (venues as { id: string; name: string; type: VenueType; lat: number; lng: number; takes_tables: boolean; closing_time: string | null }[]).map(v => {
    const l = levels.get(v.id);
    // Places that run past 4 AM are clubs marked "Open late"; there is no separate after-hours kind any more.
    const late = v.type === 'afters' || (!!v.closing_time && v.closing_time >= '04:00' && v.closing_time <= '12:00');
    return { id: v.id, name: v.name, type: v.type === 'afters' ? 'club' as VenueType : v.type, late, kind: v.type === 'club' || v.type === 'afters' ? 'Club' : v.type === 'event' ? 'Event' : 'Bar', miles: 0, lat: v.lat, lng: v.lng,
      hereNow: 0, goingTonight: l?.going ?? 0, closes: v.closing_time ? v.closing_time.slice(0, 5) : 'late', tables: v.takes_tables, tonight: parties.get(v.id), level: l?.level ?? 'Quiet', going: l?.going ?? null };
  });
}

// Whereabouts of the people who share with me, by venue only. The database applies close-friend, ghost and block rules.
export const friendsOut = async (day = today()) => check(await need().rpc('friends_out', { p_day: day })) as { friend_id: string; display_name: string; venue_id: string; status: 'here' | 'going' }[];

// Checks me in: "I'm going". It does not mark me as there; that only happens when the phone arrives (herePing).
export const checkIn = async (venueId: string) => check(await need().rpc('check_in', { p_venue: venueId })) as boolean;
// The phone reports where it is. The answer says what that means: nothing nearby, waiting out the three minutes at a venue, or here.
// entry is true on the one report where a check-in made beforehand turns into an arrival.
export interface Here { state: 'none' | 'waiting' | 'here'; venue_id?: string; venue?: string; entry?: boolean; wait?: number; checked_in?: boolean }
export const herePing = async (at: { lat: number; lng: number }) => check(await need().rpc('here_ping', { p_lat: at.lat, p_lng: at.lng })) as Here;
// My favorite spots (five at most), oldest first.
export const myFavorites = async () => { const id = await myId(); if (!id) return []; return (check(await need().from('favorites').select('venue_id, created_at, venues(name)').eq('user_id', id).order('created_at')) as unknown as { venue_id: string; venues: { name: string } | null }[]).map(r => ({ id: r.venue_id, name: r.venues?.name ?? '' })); };
// Add or remove one. The database refuses a sixth, and anything that is not a bar or club.
export const setFavorite = async (venueId: string, on: boolean) => check(await need().rpc('set_favorite', { p_venue: venueId, p_on: on })) as number;
// This phone's own key, made once per install. With it the iPhone app can report arrivals and receive notifications with FOMO closed.
export const registerDevice = async () => check(await need().rpc('register_device')) as string;
// Where I am counted right now, if anywhere.
export const hereNow = async () => check(await need().rpc('here_now')) as string | null;
// Permanently deletes my account and everything tied to it.
export const deleteMe = async () => { check(await need().rpc('delete_me')); };
export const leave = async () => { const id = await myId(); if (id) check(await need().from('checkins').delete().eq('user_id', id)); };
export const setPlan = async (venueId: string, day: string, going: boolean) => {
  const id = await myId(); if (!id) return;
  if (going) check(await need().from('plans').upsert({ user_id: id, venue_id: venueId, day }));
  else check(await need().from('plans').delete().match({ user_id: id, venue_id: venueId, day }));
};

export const requestFriend = async (otherId: string) => { const id = await myId(); if (id) check(await need().from('friendships').insert({ requester: id, addressee: otherId })); };
export const acceptFriend = async (requesterId: string) => { const id = await myId(); if (id) check(await need().from('friendships').update({ status: 'accepted' }).match({ requester: requesterId, addressee: id })); };
// Sets only my own half of "close": whether this person can see where I am and where I am going. Their half is theirs to set.
export const setClose = async (otherId: string, close: boolean) => {
  const id = await myId(); if (!id) return;
  check(await need().from('friendships').update({ requester_close: close }).match({ requester: id, addressee: otherId }));
  check(await need().from('friendships').update({ addressee_close: close }).match({ requester: otherId, addressee: id }));
};
export const removeFriend = async (otherId: string) => { const id = await myId(); if (id) check(await need().from('friendships').delete().or(`and(requester.eq.${id},addressee.eq.${otherId}),and(requester.eq.${otherId},addressee.eq.${id})`)); };
export const block = async (otherId: string) => { const id = await myId(); if (id) { check(await need().from('blocks').upsert({ blocker: id, blocked: otherId }, { ignoreDuplicates: true })); await removeFriend(otherId); } };
export const report = async (otherId: string, reason?: string) => { const id = await myId(); if (id) check(await need().from('reports').insert({ reporter: id, reported: otherId, reason })); };

export const requestTable = async (venueId: string, day: string, partySize: number) => { const id = await myId(); if (id) check(await need().from('table_requests').insert({ user_id: id, venue_id: venueId, day, party_size: partySize })); };
export const logTicketClick = async (eventId: number) => { const id = await myId(); if (id) check(await need().from('ticket_clicks').insert({ user_id: id, event_id: eventId })); };

// --- Reads the screens need ---
export const localDay = (offset = 0) => { const d = new Date(Date.now() + offset * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// My entries in this month's drawing: one per place per night, recorded by the database at check-in.
export const entriesThisMonth = async () => { const id = await myId(); if (!id) return 0; const r = await need().from('checkin_nights').select('day', { count: 'exact', head: true }).eq('user_id', id).gte('day', localDay().slice(0, 8) + '01'); if (r.error) throw new Error(r.error.message); return r.count ?? 0; };
// People who joined through my invite link this month. Each one is an entry too.
export const invitesThisMonth = async () => { const id = await myId(); if (!id) return 0; const r = await need().from('invite_credits').select('day', { count: 'exact', head: true }).eq('inviter', id).gte('day', localDay().slice(0, 8) + '01'); if (r.error) return 0; return r.count ?? 0; };
// A brand-new profile that arrived through someone's link credits that person once. Returns whether it counted.
export const claimInvite = async (handle: string) => check(await need().rpc('claim_invite', { p_handle: handle })) as boolean;
// Activity from the people who share with me: who is out now and what they have planned.
export const friendsFeed = async (): Promise<FeedItem[]> => (check(await need().rpc('friends_feed')) as { friend_id: string; display_name: string; venue_id: string; venue_name: string; city: string; day: string; status: 'here' | 'going' }[]).map(r => ({ friendId: r.friend_id, name: r.display_name, venueId: r.venue_id, venue: r.venue_name, city: r.city, day: r.day, status: r.status }));
export const myCheckin = async () => { const id = await myId(); if (!id) return null; const r = check(await need().from('checkins').select('venue_id, expires_at, verified').eq('user_id', id).maybeSingle()) as { venue_id: string; expires_at: string; verified: boolean } | null; return r && new Date(r.expires_at) > new Date() ? { venueId: r.venue_id, verified: r.verified } : null; };
export const myPlans = async () => { const id = await myId(); if (!id) return []; return (check(await need().from('plans').select('venue_id, day, venues(name, city)').eq('user_id', id).gte('day', localDay()).order('day')) as unknown as { venue_id: string; day: string; venues: { name: string; city: string } | null }[]).map(p => ({ venue_id: p.venue_id, day: p.day, name: p.venues?.name ?? '', city: p.venues?.city ?? '' })); };
export const findProfile = async (handle: string) => (check(await need().rpc('find_profile', { p_handle: handle.trim().replace(/^@/, '') })) as { id: string; display_name: string; handle: string }[])[0] ?? null;
const initials = (n: string) => n.trim().slice(0, 2).toUpperCase() || '??';
export const incomingRequests = async (): Promise<Friend[]> => (check(await need().rpc('incoming_requests')) as { id: string; display_name: string; handle: string | null }[]).map(p => ({ id: p.id, name: p.display_name, initials: initials(p.display_name), handle: p.handle ?? '', close: false }));
export const declineFriend = async (requesterId: string) => { const id = await myId(); if (id) check(await need().from('friendships').delete().match({ requester: requesterId, addressee: id })); };
// Accepted friends, with what each side shares and where they are (as far as the database lets me see).
export async function listFriends(day = localDay()): Promise<{ friends: Friend[]; feed: FeedItem[] }> {
  const id = await myId(); if (!id) return { friends: [], feed: [] };
  const fs = check(await need().from('friendships').select('*').eq('status', 'accepted')) as { requester: string; addressee: string; requester_close: boolean; addressee_close: boolean }[];
  if (!fs.length) return { friends: [], feed: [] };
  const others = fs.map(f => f.requester === id ? f.addressee : f.requester);
  const [profiles, feed, favs] = await Promise.all([need().from('profiles').select('id, display_name, handle, share_live, avatar').in('id', others), friendsFeed(), need().from('favorites').select('user_id, created_at, venues(name)').in('user_id', others).order('created_at')]);
  const spots = new Map<string, string[]>();   // each friend's favorite spots, by name
  for (const r of (favs.data ?? []) as unknown as { user_id: string; venues: { name: string } | null }[]) if (r.venues?.name) spots.set(r.user_id, [...(spots.get(r.user_id) ?? []), r.venues.name]);
  const ps = new Map((check(profiles) as { id: string; display_name: string; handle: string | null; share_live: string; avatar: string | null }[]).map(p => [p.id, p]));
  const friends = fs.flatMap(f => {
    const other = f.requester === id ? f.addressee : f.requester; const p = ps.get(other); if (!p) return [];
    const mine = f.requester === id ? f.requester_close : f.addressee_close, theirs = f.requester === id ? f.addressee_close : f.requester_close;
    const where = feed.filter(o => o.friendId === other && (o.status === 'here' || o.day === day)); const here = where.find(o => o.status === 'here') ?? where[0];
    return [{ id: other, name: p.display_name, initials: initials(p.display_name), handle: p.handle ?? '', avatar: p.avatar ?? undefined, close: theirs, myClose: mine, shareLive: p.share_live === 'friends', venueId: here?.venueId, status: here?.status, spots: spots.get(other) }];
  });
  return { friends, feed };
}
