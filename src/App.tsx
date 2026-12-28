import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import MapView from './MapView';
import { Avatar, Icon, Meter } from './ui';
import * as api from './backend';
import { outline } from './area';
import { PhotoCrop, readPhoto, type Crop } from './crop';
import * as native from './native';
import { useSheetDrag } from './sheet';
import { Onboard, SignIn } from './live';
import Discover from './Discover';
import Moment, { type MomentInfo } from './Moment';
import { credit, eventPhoto, venuePhoto } from './photos';
import { Pic } from './Pic';
import type { Idea } from './ideas';
import { END, START, clockOf, crowdAt, demo, demoUnlocked, friendsAtHour, setDemo, unlockDemo } from './demo';
import { CITIES, FRIENDS, REQUESTS, SAMPLE_PROMO, fetchRealVenues, goingLabel, levelFor, ticketed, type EventItem, type FeedItem, type Friend, type Venue } from './data';

type Tab = 'explore' | 'discover' | 'plans' | 'friends' | 'you';
type Kind = 'all' | 'bar' | 'club' | 'event';
type SheetId = null | 'city' | 'date' | 'add' | 'location' | 'delete' | 'blocked' | 'nights' | 'report-sent' | 'edit-profile' | 'my-profile' | 'invite' | 'tickets' | 'table' | 'table-sent' | 'drawing' | 'settings' | { friend: Friend } | { idea: Idea };
const KEYS = ['welcomed', 'ghost', 'theme', 'city', 'nights', 'checkout', 'me', 'profileVis', 'shareLive', 'avatar', 'avatarSrc', 'avatarCrop', 'seenFeed', 'seenAdds', 'laterAdds', 'locLater', 'favs', 'invite', 'celebrated', 'demo', 'demoSeen'];
// The public address people are sent to. Inside the iPhone app the page's own address can be a local one, so it is fixed here.
const SITE = typeof location !== 'undefined' && /^https?:$/.test(location.protocol) && !/^(localhost|127\.|\[::1\])/.test(location.hostname) ? location.origin : 'https://fomo-app-black.vercel.app';
// Arriving through someone's invite link: remember whose it was until the profile exists, and tidy the address bar.
try { const u = new URL(location.href); const inv = u.searchParams.get('invite'); if (inv) { localStorage.setItem('invite', JSON.stringify(inv.slice(0, 30))); u.searchParams.delete('invite'); history.replaceState(null, '', u.pathname + u.search + u.hash); } } catch { /* no address to read */ }
const load = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) as T : d; } catch { return d; } };
const save = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const tap = () => { try { navigator.vibrate?.(10); } catch { /* no haptics */ } };

// Dates: offset 0 is today. Sample "going" counts for other days lean toward weekends.
const dayOf = (offset: number) => new Date(Date.now() + offset * 864e5);
const dayShort = (offset: number) => offset === 0 ? 'Tonight' : offset === 1 ? 'Tomorrow' : dayOf(offset).toLocaleDateString('en-US', { weekday: 'short', day: 'numeric' });
const dayLong = (offset: number) => offset === 0 ? 'tonight' : offset === 1 ? 'tomorrow' : 'on ' + dayOf(offset).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
const CATS: Record<string, string> = { party: 'Party', dj: 'Live DJ', festival: 'Festival', wellness: 'Wellness', live: 'Live music', run: 'Run', community: 'Community', other: 'Event' };
const evMatch = (cat: string, pick: string) => pick === 'all' || (pick === 'music' ? cat === 'live' || cat === 'dj' : cat === pick);
function dayFactor(offset: number, id: string) {
  if (offset === 0) return 1;
  const wd = dayOf(offset).getDay(); const base = wd === 5 || wd === 6 ? 1.1 : wd === 4 ? 0.7 : wd === 0 ? 0.5 : 0.35;
  let h = offset * 31; for (const ch of id) h = (h * 33 + ch.charCodeAt(0)) % 997;
  return base * (0.75 + (h % 50) / 100);
}

function Sheet({ title, sub, onClose, children, action, onTitle }: { title: string; sub?: string; onClose: () => void; children: ReactNode; action?: ReactNode; onTitle?: () => void }) {
  const drag = useSheetDrag(onClose);
  return (<>
    <div className="scrim" onClick={onClose} />
    <div className="sheet" ref={drag} role="dialog" aria-label={title}>
      <button className="handle" aria-label="Close" onClick={onClose} />
      <div className="col" style={{ gap: 6, position: 'relative', paddingRight: action ? 56 : 0 }}>{action}<h1 className="serif" onClick={onTitle} style={{ fontSize: 26, fontWeight: 600 }}>{title}</h1>{sub && <p className="muted" style={{ fontSize: 14, lineHeight: 1.5 }}>{sub}</p>}</div>
      {children}
    </div>
  </>);
}

export default function App() {
  const [welcomed, setWelcomed] = useState(() => load('welcomed', false));
  const [tab, setTab] = useState<Tab>('explore');
  const [view, setView] = useState<'map' | 'list'>('map');
  const [later, setLater] = useState(false);
  const [day, setDay] = useState(0);
  const [kind, setKind] = useState<Kind>('all');
  const [sort, setSort] = useState<'busiest' | 'nearest' | 'friends'>('busiest');
  const [open, setOpen] = useState<string | null>(null);
  const [cityId, setCityId] = useState(() => { const c = load('city', 'tampa'); return CITIES.some(x => x.id === c && x.live) ? c : 'tampa'; });
  const [sheet, setSheet] = useState<SheetId>(null);
  const venueDrag = useSheetDrag(() => setOpen(null));
  const ideaDrag = useSheetDrag(() => setSheet(null));
  const [picked, setPicked] = useState<{ venue: string; event: string } | null>(null);   // the event someone tapped, shown first on its place's page
  const [hereAt, setHereAt] = useState<string | null>(null);            // venue I am checked in at
  const [plans, setPlans] = useState<Record<string, boolean>>({});      // "venueId@day" I said I am going to
  const [ghost, setGhost] = useState(() => load('ghost', false));
  // 0 = a check-in lasts until the venue closes (default). 2, 3 or 4 = it ends after that many hours.
  const [hours, setHours] = useState<number>(() => load('checkout', 0));
  const [nights, setNights] = useState<string[]>(() => load('nights', []));
  // With a live backend everything below starts empty and is filled from the database; otherwise it is sample data.
  // The demo crowd reads real places and events but behaves like sample mode, so nothing done in it is ever sent anywhere.
  const L = api.live && !demo;
  const D = api.live && demo;
  const [hour, setHour] = useState(22.5);                              // demo: what time it is
  const [playing, setPlaying] = useState(false);
  const [moment, setMoment] = useState<MomentInfo | null>(null);        // "You're going" / "You're in"
  const [friendList, setFriends] = useState<Friend[]>(L || demo ? [] : FRIENDS);
  const [requests, setRequests] = useState<Friend[]>(L || demo ? [] : REQUESTS);
  const [signedIn, setSignedIn] = useState<boolean | null>(L ? null : true);
  const [hasProfile, setHasProfile] = useState<boolean | null>(L ? null : true);
  const [liveVenues, setLiveVenues] = useState<Record<string, Venue[]>>({});
  const [err, setErr] = useState('');
  const [evCat, setEvCat] = useState('all');                             // which kind of event the Events list shows
  const [calMonth, setCalMonth] = useState(0);                          // months ahead of the current one shown on the calendar
  const [calCat, setCalCat] = useState('all');                         // which kind of event the picked day is narrowed to
  const [calDay, setCalDay] = useState(() => api.localDay());           // the day picked on the calendar
  const [liveNights, setLiveNights] = useState(0);
  const [liveInvites, setLiveInvites] = useState(0);                    // people who joined through my link this month
  const [avatar, setAvatar] = useState<string>(() => load('avatar', ''));
  const [feed, setFeed] = useState<FeedItem[]>([]);                     // activity from people who share with me
  const [unseen, setUnseen] = useState(0);                              // new activity since I last opened Friends
  const firstFeed = useRef(true);
  const [verified, setVerified] = useState(false);   // has my current check-in turned into an arrival (entry earned)?
  const [atVenue, setAtVenue] = useState<string | null>(null);          // venue my phone is counted at right now
  const [pos, setPos] = useState<{ lat: number; lng: number } | null>(null);   // where this phone is; stays on the device except for the arrival check
  const [loc, setLoc] = useState<'checking' | 'ok' | 'denied' | 'none'>('checking');   // is location turned on for FOMO?
  const [locLater, setLocLater] = useState(() => Date.now() - load('locLater', 0) < 7 * 864e5);   // put off the "turn on location" suggestion for a week
  const [nat, setNat] = useState<native.NativeStatus | null>(null);     // what the iPhone app is allowed to do (null in a browser)
  const [alerts, setAlerts] = useState({ going: true, here: true, friends: true, favorites: true });   // which notifications I want
  const [favs, setFavs] = useState<{ id: string; name: string }[]>(() => L ? [] : load('favs', []));   // my favorite spots, five at most
  const [focus, setFocus] = useState<{ lat: number; lng: number; n: number } | null>(null);   // ask the map to fly somewhere
  const [crop, setCrop] = useState<{ src: string; start?: Crop } | null>(null);   // photo being positioned
  const [laterAdds, setLaterAdds] = useState<string[]>(() => load('laterAdds', []));   // "added you as a close friend" cards I put off
  const [note, setNote] = useState('');
  const [nightDays, setNightDays] = useState<string[]>(() => demo ? [] : load('entries', []));   // sample mode: "day|venue" I checked in at
  const [q, setQ] = useState('');                                        // venue search text
  const [liveEvents, setLiveEvents] = useState<Record<string, EventItem[]>>({});
  const [planList, setPlanList] = useState<{ venue_id: string; day: string; name: string; city: string }[]>([]);
  const [pending, setPending] = useState<string[]>([]);
  const [blocked, setBlocked] = useState<Friend[]>([]);
  const [addText, setAddText] = useState('');
  const [party, setParty] = useState(4);
  const [me, setMe] = useState(() => load('me', { name: '', handle: '' }));
  const [draft, setDraft] = useState(me);
  const [profileVis, setProfileVis] = useState<'friends' | 'public'>(() => load('profileVis', 'friends'));
  const [shareLive, setShareLive] = useState<'close' | 'friends'>(() => load('shareLive', 'close'));
  const sees = (f: Friend) => f.status === 'going' || f.close || !!f.shareLive; // every friend sees where I'm going; being there right now is for close friends (or all, if they chose that)
  const iShare = (f: Friend) => f.myClose ?? f.close;   // have I marked them close, so they can see me?
  const city = CITIES.find(c => c.id === cityId && c.live) ?? CITIES[0];
  const [real, setReal] = useState<Record<string, Venue[]>>({});
  useEffect(() => { let on = true; if (!real[city.id]) fetchRealVenues(city).then(v => { if (on && v.length) setReal(r => ({ ...r, [city.id]: v })); }); return () => { on = false; }; }, [city.id]);

  // Light or dark. The choice stays on this phone; light is the default.
  const [dark, setDark] = useState<boolean>(() => load<string>('theme', 'light') === 'dark');
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#191813' : '#F4EFE4');
    document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', dark ? 'dark' : 'light');
  }, [dark]);
  const toggleDark = () => { tap(); setDark(d => { save('theme', d ? 'light' : 'dark'); return !d; }); };

  // My own check-in and plans count toward the crowd, with or without ghost mode.
  const baseAll = useMemo<Venue[]>(() => {
    // Live: levels and counts come from the database as they are. Sample: my own check-in and plans are added locally.
    if (L) return liveVenues[`${city.id}@${day}`] ?? [];
    if (demo && liveVenues[`${city.id}@${day}`]?.length) return liveVenues[`${city.id}@${day}`];
    return [...city.venues, ...(real[city.id] ?? [])].map(v => ({
      ...v, tonight: day === 0 ? v.tonight : undefined, hereNow: v.hereNow + (hereAt === v.id ? 1 : 0),
      goingTonight: Math.round(v.goingTonight * dayFactor(day, v.id)) + (plans[`${v.id}@${day}`] ? 1 : 0),
    }));
  }, [hereAt, plans, city, day, real, liveVenues]);
  const cityAll = useMemo(() => demo ? crowdAt(baseAll, day === 0 ? hour : 23.5) : baseAll, [baseAll, hour, day]);
  const friends = useMemo(() => demo ? friendsAtHour(baseAll, hour).filter(f => !friendList.some(x => x.id === '-' + f.id)).map(f => ({ ...f, ...friendList.find(x => x.id === f.id) && { myClose: friendList.find(x => x.id === f.id)!.myClose } })) : friendList, [baseAll, hour, friendList]);
  // Upcoming events: from the database when live; in the sample data, tonight's parties.
  const events = useMemo<EventItem[]>(() => L || (demo && liveEvents[city.id]?.length) ? (liveEvents[city.id] ?? []) : city.venues.filter(v => v.tonight).map(v => ({ id: v.id, venueId: v.id, venue: v.name, city: city.id, title: v.tonight!.title, lineup: v.tonight!.lineup, day: api.localDay(0), time: v.tonight!.time, category: 'party', featured: v.tonight!.featured })), [liveEvents, city]);
  // On the map, the Events filter shows every place with something coming up, labelled with the date of its next event.
  const favIds = useMemo(() => new Set(favs.map(f => f.id)), [favs]);
  const eventInfo = useMemo(() => { const m: Record<string, string> = {}; const t = api.localDay(); for (const e of events) if (e.day >= t && !m[e.venueId]) m[e.venueId] = e.day === t ? 'Today' : new Date(e.day + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); return m; }, [events]);
  const venues = useMemo<Venue[]>(() => cityAll.filter(v => kind === 'all' || (kind === 'event' ? !!eventInfo[v.id] || !!v.tonight : kind === 'club' ? v.type === 'club' || v.type === 'afters' : v.type === kind)), [cityAll, kind, eventInfo]);
  const found = useMemo(() => { const t = q.trim().toLowerCase(); return t ? cityAll.filter(v => v.name.toLowerCase().includes(t)).sort((a, b) => Number(b.name.toLowerCase().startsWith(t)) - Number(a.name.toLowerCase().startsWith(t)) || a.name.localeCompare(b.name)).slice(0, 40) : []; }, [q, cityAll]);
  const offsetOf = (iso: string) => Math.round((new Date(iso + 'T00:00:00').getTime() - new Date(api.localDay() + 'T00:00:00').getTime()) / 864e5);
  const goTo = (cityOf: string, venueId: string, iso: string, eventId?: string, stay = false) => { const o = Math.max(0, offsetOf(iso)); const dest = CITIES.find(c => c.id === cityOf); if (dest && !dest.live) { setNote(`${dest.name.split(',')[0]} is coming soon.`); return; } if (dest && cityOf !== city.id) goCity(cityOf); setDay(o); setLater(o > 0); if (!stay) setTab('explore'); setQ(''); setPicked(eventId ? { venue: venueId, event: eventId } : null); setOpen(venueId); };
  // My calendar: everything I said I am going to, soonest first.
  const myPlans = useMemo(() => L ? planList : Object.keys(plans).filter(k => plans[k]).map(k => { const [id, o] = k.split('@'); const c = CITIES.find(x => x.venues.some(v => v.id === id)); return { venue_id: id, day: api.localDay(Number(o)), name: c?.venues.find(v => v.id === id)?.name ?? Object.values(liveVenues).flat().find(v => v.id === id)?.name ?? '', city: c?.id ?? city.id }; }).sort((a, b) => a.day.localeCompare(b.day)), [planList, plans, liveVenues]);
  const MAX_ENTRIES = 30;
  const month = new Date().toLocaleDateString('en-US', { month: 'long' });
  const invited = L ? liveInvites : 0;
  const entries = Math.min(MAX_ENTRIES, L ? liveNights + liveInvites : nightDays.filter(d => d.slice(0, 7) === api.localDay().slice(0, 7)).length + (demo ? 4 : 0));
  const count = (v: Venue) => later ? v.goingTonight : v.hereNow;
  const today = day === 0;
  // Friends' live spots only apply to today; other dates show who has a plan for that date (none in the sample data).
  const friendsAt = (id: string) => today ? friends.filter(f => f.venueId === id && sees(f)) : [];
  const sorted = useMemo(() => [...venues].sort((a, b) => sort === 'nearest' ? a.miles - b.miles : sort === 'friends' ? friendsAt(b.id).length - friendsAt(a.id).length || count(b) - count(a) : count(b) - count(a)), [venues, sort, later, friends, day]);
  const allVenues = L || (demo && Object.keys(liveVenues).length) ? Object.values(liveVenues).flat() : CITIES.flatMap(c => c.venues);
  const goCity = (id: string) => { if (!CITIES.some(c => c.id === id && c.live)) return; setCityId(id); save('city', id); };
  const out = today ? friends.filter(f => f.venueId && sees(f) && (L || demo ? venues : city.venues).some(v => v.id === f.venueId)) : [];
  const topSpot = [...venues].sort((x, y) => friendsAt(y.id).length - friendsAt(x.id).length)[0];
  const friendsOnMap = useMemo(() => { const m: Record<string, { i: string; a?: string }[]> = {}; out.forEach(f => { (m[f.venueId!] ??= []).push({ i: f.initials, a: f.avatar }); }); return m; }, [friends, city, day, venues]);
  const locked = useMemo(() => CITIES.filter(c => !c.live), []);
  // The open part of the map follows where the bars and clubs actually are (places that only host events do not stretch it).
  const spots = cityAll.filter(v => v.type !== 'event');
  const area = useMemo(() => outline(spots), [city.id, spots.length]);
  // A place on a day still being fetched shows right away, without that day's party until it arrives.
  const venue = cityAll.find(v => v.id === open) ?? (open && !cityAll.length ? (() => { const v = allVenues.find(x => x.id === open); return v ? { ...v, tonight: undefined, hereNow: 0, goingTonight: 0 } : null; })() : null);
  // Opened from Discover for another day: once closed, the map goes back to tonight.
  const peeked = useRef(false);
  useEffect(() => { if (open && tab === 'discover') peeked.current = true; if (!open && peeked.current) { peeked.current = false; if (tab === 'discover') { setDay(0); setLater(false); } } }, [open]);
  useEffect(() => { if (picked && open !== picked.venue) setPicked(null); }, [open]);
  const name = (id?: string) => allVenues.find(v => v.id === id)?.name ?? '';
  const KINDS = [['all', 'All'], ['bar', 'Bars'], ['club', 'Clubs'], ['event', 'Events']] as const;
const MAX_FAVS = 5;
const PERKS = ['Skip the line', 'First drink free', 'No cover', 'First drink free'];   // demo only: no venue has offered one yet
// Opens the ticket seller's own page. Inside the iPhone app this hands off to Safari, so closing it comes straight back to FOMO.
const openLink = (url: string) => { try { window.open(url, '_blank', 'noopener,noreferrer'); } catch { location.href = url; } };
const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return 'the ticket page'; } };
  const SORTS = { busiest: 'Busiest', nearest: 'Closest', friends: 'Friends there' } as const;
  const close = () => setSheet(null);
  // ---- Live backend sync ----
  const miles = (v: { lat: number; lng: number }) => { const dy = (v.lat - city.lat) * 69, dx = (v.lng - city.lng) * 69 * Math.cos(city.lat * Math.PI / 180); return Math.round(Math.hypot(dx, dy) * 10) / 10; };
  const STEP = { Quiet: 0, Lively: 10, Busy: 30, Packed: 70 } as const; // the database only gives a level, never a small number
  const refresh = async () => {
    if (D) {   // demo crowd: read places and events, and nothing about people
      try {
        const [vs, ev] = await Promise.all([api.loadCity(city.id, api.localDay(day)), api.loadEvents(city.id)]);
        setLiveEvents(m => ({ ...m, [city.id]: ev })); setLiveVenues(m => ({ ...m, [`${city.id}@${day}`]: vs.map(v => ({ ...v, miles: miles(v), hereNow: 0, goingTonight: 0, tonight: v.tonight })) }));
      } catch { /* not signed in, or offline: the sample places stand in */ }
      return;
    }
    if (!L || !signedIn) return;
    try {
      const prof = await api.loadMe();
      if (!prof && !(await api.accountExists())) { await signOut(); return; } // stale sign-in from a removed account: back to the sign-in screen
      setHasProfile(!!prof);
      if (!prof) return;
      setMe({ name: prof.display_name, handle: prof.handle ?? '' }); setAvatar(prof.avatar ?? ''); setGhost(prof.ghost); setAlerts({ going: prof.notify_going !== false, here: prof.notify_here !== false, friends: prof.notify_friends !== false, favorites: prof.notify_favorites !== false }); setShareLive(prof.share_live); setProfileVis(prof.is_public ? 'public' : 'friends'); setHours(prof.checkout_mode === 'close' ? 0 : prof.checkin_hours);
      // Joined through someone's link: credit them once, now that the profile exists.
      const inv = load('invite', ''); if (inv) { save('invite', ''); try { await api.claimInvite(inv); } catch { /* the link was not valid; nothing to credit */ } }
      const dayIso = api.localDay(day);
      const [vs, fl, rq, here, pl, ev, nm, iv] = await Promise.all([api.loadCity(city.id, dayIso), api.listFriends(dayIso), api.incomingRequests(), api.myCheckin(), api.myPlans(), api.loadEvents(city.id), api.entriesThisMonth(), api.invitesThisMonth()]);
      api.hereNow().then(setAtVenue).catch(() => {});
      api.myFavorites().then(setFavs).catch(() => {});
      const fr = fl.friends;
      setLiveNights(nm); setLiveInvites(iv); noticeFeed(fl.feed);
      setLiveEvents(m => ({ ...m, [city.id]: ev })); setPlanList(pl);
      setLiveVenues(m => ({ ...m, [`${city.id}@${day}`]: vs.map(v => ({ ...v, miles: miles(v), hereNow: STEP[v.level], goingTonight: v.going ?? 0, tonight: v.tonight })) }));
      setFriends(fr); setRequests(rq); setHereAt(here?.venueId ?? null); setVerified(!!here?.verified);
      // I made it: celebrate once per place per night, whether FOMO was open when I walked in or noticed with the app closed.
      if (here?.verified) { const k = `${here.venueId}|${api.localDay()}`; if (load('celebrated', '') !== k) { save('celebrated', k); const v = vs.find(x => x.id === here.venueId); if (v) setMoment({ stage: 'in', venue: v.name, kind: v.kind, photo: venuePhoto(v) }); } } noticeAdds(rq, fr);
      const today0 = new Date(api.localDay() + 'T00:00:00').getTime();
      setPlans(Object.fromEntries(pl.map(p => [`${p.venue_id}@${Math.round((new Date(p.day + 'T00:00:00').getTime() - today0) / 864e5)}`, true])));
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not reach the server.'); }
  };
  // New activity from people who share with me. While the app is open it shows as a short message; either way the Friends tab gets a dot.
  const noticeFeed = (items: FeedItem[]) => {
    const t = api.localDay(); const now = items.filter(x => x.status === 'here' || x.day >= t);
    setFeed(now);
    const key = (x: FeedItem) => `${x.friendId}|${x.venueId}|${x.status === 'here' ? 'here' : x.day}`;
    const seen = new Set(load<string[]>('seenFeed', [])); const fresh = now.filter(x => !seen.has(key(x)));
    save('seenFeed', now.map(key));
    if (fresh.length) {
      if (tabRef.current !== 'friends') setUnseen(n => n + fresh.length);
      if (!firstFeed.current) { const x = fresh[0]; setNote(fresh.length > 1 ? `${fresh.length} updates from your friends` : x.status === 'here' ? `${x.name} just checked in at ${x.venue}` : `${x.name} is going to ${x.venue} ${x.day === t ? 'tonight' : 'on ' + new Date(x.day + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}`); }
    }
    firstFeed.current = false;
  };
  const tabRef = useRef<Tab>('explore'); tabRef.current = tab;
  useEffect(() => { if (tab === 'friends') setUnseen(0); }, [tab]);
  useEffect(() => { if (!L) return; return api.onAuth(setSignedIn); }, []);
  useEffect(() => { refresh(); }, [signedIn, city.id, day]);
  useEffect(() => { if (!L || !signedIn) return; const t = setInterval(refresh, 30000); return () => clearInterval(t); }, [signedIn, city.id, day]);
  // Run a change against the backend, then reload what the screen shows.
  const run = async (fn: () => Promise<unknown>) => { try { await fn(); await refresh(); } catch (e) { setErr(e instanceof Error ? e.message : 'That did not go through. Try again.'); } };

  // Inside the iPhone app: give the phone its own key so it can report arrivals and receive notifications with FOMO closed.
  useEffect(() => {
    if (!L || !native.isNative || !signedIn || !hasProfile) return;
    (async () => {
      try {
        let device = load('deviceKey', ''); if (!device) { device = await api.registerDevice(); save('deviceKey', device); }
        setNat(await native.configure({ url: api.project.url, key: api.project.key, device }) ?? await native.status());
      } catch { /* an older copy of the app, or no connection: FOMO still works while open */ }
    })();
    const back = () => { if (!document.hidden) native.status().then(st => st && setNat(st)); };   // coming back from Settings
    document.addEventListener('visibilitychange', back); return () => document.removeEventListener('visibilitychange', back);
  }, [signedIn, hasProfile]);
  const signOut = async () => { await native.forget(); save('deviceKey', ''); await api.signOut(); };
  const setAlert = (k: 'going' | 'here' | 'friends' | 'favorites') => setAlerts(a => { const n = { ...a, [k]: !a[k] }; patchMe({ ['notify_' + k]: n[k] } as Parameters<typeof api.saveMe>[0]); return n; });
  // Someone sent me a friend request, or added me as a close friend: say so once, and put a dot on Friends.
  const firstAdds = useRef(true);
  const noticeAdds = (rq: Friend[], fr: Friend[]) => {
    const keys = [...rq.map(r => 'r' + r.id), ...fr.filter(f => f.close).map(f => 'c' + f.id)];
    const seen = new Set(load<string[]>('seenAdds', [])); const fresh = keys.filter(k => !seen.has(k)); save('seenAdds', keys);
    if (fresh.length) {
      if (tabRef.current !== 'friends') setUnseen(n => n + fresh.length);
      if (!firstAdds.current) { const k = fresh[0]; const who = (k[0] === 'r' ? rq : fr).find(x => x.id === k.slice(1))?.name ?? 'Someone'; setNote(fresh.length > 1 ? `${fresh.length} new friend updates` : k[0] === 'r' ? `${who} sent you a friend request` : `${who} added you as a close friend`); }
    }
    firstAdds.current = false;
  };

  // Location. FOMO needs it on: it is how the app knows you actually showed up. The position stays on this phone;
  // it is sent only to be compared with venue addresses, and is never stored.
  const watching = useRef<number | null>(null);
  const startLocation = () => {
    if (!navigator.geolocation) { setLoc('none'); return; }
    if (watching.current !== null) navigator.geolocation.clearWatch(watching.current);
    watching.current = navigator.geolocation.watchPosition(
      p => { setPos({ lat: p.coords.latitude, lng: p.coords.longitude }); setLoc('ok'); },
      e => { if (e.code === e.PERMISSION_DENIED) { setLoc('denied'); setPos(null); } else setLoc(l => l === 'checking' ? 'ok' : l); },   // no fix yet is not the same as switched off
      { enableHighAccuracy: true, maximumAge: 20000, timeout: 20000 });
  };
  // Live: ask as soon as someone is signed in. Sample mode never asks by itself; it only uses location that is already allowed.
  useEffect(() => {
    if (L ? !(signedIn && hasProfile) : false) return;
    if (L) startLocation();
    else navigator.permissions?.query({ name: 'geolocation' as PermissionName }).then(st => { if (st.state === 'granted') startLocation(); else setLoc('ok'); }).catch(() => setLoc('ok'));
    return () => { if (watching.current !== null) { navigator.geolocation.clearWatch(watching.current); watching.current = null; } };
  }, [signedIn, hasProfile]);
  // Report in every 40 seconds while the app is open. Three minutes at a venue counts me as there; walking away ends it.
  const posRef = useRef(pos); posRef.current = pos; const atRef = useRef(atVenue); atRef.current = atVenue;
  const report = async () => {
    const at = posRef.current; if (!L || !at || document.hidden) return;
    try {
      const r = await api.herePing(at); const now = r.state === 'here' ? r.venue_id ?? null : null;
      if (now !== atRef.current) {
        setAtVenue(now);
        if (now && !r.entry) setNote(`You're at ${r.venue}.`);   // an earned entry gets its own moment, from refresh()
        refresh();
      }
    } catch { /* try again on the next round */ }
  };
  useEffect(() => { if (!L || !signedIn || !hasProfile) return; const t = setInterval(report, 40000); const vis = () => { if (!document.hidden) report(); }; document.addEventListener('visibilitychange', vis); return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); }; }, [signedIn, hasProfile]);
  useEffect(() => { if (pos) report(); }, [!!pos]);
  const locate = () => { tap(); if (pos) setFocus(f => ({ ...pos, n: (f?.n ?? 0) + 1 })); else { setNote(loc === 'denied' ? 'Location is off for FOMO. Turn it on in your settings.' : 'Finding you…'); startLocation(); } };
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(''), 6000); return () => clearTimeout(t); }, [note]);
  // One idea, one action: checking in means "I plan to go", for today, tomorrow or any day, wherever the button is.
  // It goes on my calendar, every friend sees it, and walking in on that day earns the entry. Tapping again takes it back.
  const isIn = (id: string, o: number) => !!plans[`${id}@${o}`] || (o === 0 && hereAt === id);
  const perkAt = (v: Venue) => demo ? PERKS[v.id.length % 3 + (v.type === 'club' ? 0 : 1)] ?? PERKS[1] : undefined;
  const ticketFor = (v: Venue, o: number, e?: EventItem | null, ev?: EventItem | null): MomentInfo => ({ stage: 'going', venue: v.name, title: ev?.title, kind: v.kind, when: o, photo: e ? eventPhoto(e) : venuePhoto(v), perk: perkAt(v) });
  const checkIn = (v: Venue, o: number, ev?: EventItem | null) => {
    tap(); const on = !isIn(v.id, o), iso = api.localDay(o), key = `${v.id}@${o}`; const e = ev ?? events.find(x => x.venueId === v.id && x.day === iso);
    const celebrate = () => {
      if (o === 0 && atVenue === v.id) { setNote(`Checked in at ${v.name}.`); return; }
      setOpen(null); setMoment(ticketFor(v, o, e, ev));
    };
    if (L) {
      (async () => {
        try {
          if (on) { if (!o) await api.checkIn(v.id); await api.setPlan(v.id, iso, true); } else { await api.setPlan(v.id, iso, false); if (!o && hereAt === v.id) await api.leave(); }
          await refresh(); if (on) { celebrate(); if (!o) report(); }
        } catch (x) { setErr(x instanceof Error ? x.message : 'That did not go through. Try again.'); }
      })();
      return;
    }
    setPlans(m => ({ ...m, [key]: on })); if (!o) setHereAt(on ? v.id : hereAt === v.id ? null : hereAt); if (!on) return; celebrate();
    if (demo || o) return;
    setNightDays(d => { const t = iso + '|' + v.id; const next = d.includes(t) ? d : [...d, t]; save('entries', next); return next; });
    const line = `${v.name} · ${city.name} · ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
    setNights(n => { const next = [line, ...n.filter(x => x !== line)].slice(0, 30); save('nights', next); return next; });
  };
  const imIn = (e: EventItem) => { const v = allVenues.find(x => x.id === e.venueId); if (v) checkIn(v, Math.max(0, offsetOf(e.day)), e); };
  // Demo: walking in. The entry is counted here on this phone only.
  const arrive = () => { const id = hereAt; if (!id || !moment) return; setNightDays(d => { const t = api.localDay() + '|' + id; return d.includes(t) ? d : [...d, t]; }); setAtVenue(id); setVerified(true); setMoment({ ...moment, stage: 'in' }); };
  const tellFriends = async (text: string) => { tap(); try { if (navigator.share) { await navigator.share({ title: 'FOMO', text, url: SITE }); return; } } catch { return; } try { await navigator.clipboard.writeText(`${text} ${SITE}`); setNote('Copied. Paste it to your friends.'); } catch { setNote(text); } };
  // Demo: play the night forward, and say so when a made-up friend walks in somewhere.
  useEffect(() => { if (!demo || !playing) return; const t = setInterval(() => setHour(h => h >= END ? START : h + .125), 420); return () => clearInterval(t); }, [playing]);
  const wasHere = useRef<Record<string, string>>({});
  useEffect(() => { if (!demo) return; for (const f of friends) { const at = f.status === 'here' ? f.venueId! : ''; if (playing && at && wasHere.current[f.id] !== at) setNote(`${f.name} just walked into ${name(at)}`); wasHere.current[f.id] = at; } }, [friends]);
  const titleTaps = useRef<number[]>([]);
  const titleTap = () => { const t = Date.now(); titleTaps.current = [...titleTaps.current.filter(x => t - x < 3000), t]; if (titleTaps.current.length >= 5) { titleTaps.current = []; unlockDemo(); setSheet(null); setTimeout(() => setSheet('settings'), 60); } };
  const removeFriend = (f: Friend, block: boolean) => { if (L) run(() => block ? api.block(f.id) : api.removeFriend(f.id)); else setFriends(x => demo ? [...x, { ...f, id: '-' + f.id }] : x.filter(q => q.id !== f.id)); if (block) setBlocked(x => [...x, f]); close(); };
  const patchMe = (p: Parameters<typeof api.saveMe>[0]) => { if (L) run(() => api.saveMe(p)); };
  // Favorite spots: the heart on a bar or club. Five at most, so the list stays a real shortlist.
  const toggleFav = (v: Venue) => {
    tap(); const on = !favIds.has(v.id);
    if (on && favs.length >= MAX_FAVS) { setNote(`You can pick ${MAX_FAVS} favorites. Remove one to add ${v.name}.`); return; }
    const next = on ? [...favs, { id: v.id, name: v.name }] : favs.filter(f => f.id !== v.id);
    setFavs(next);
    if (L) api.setFavorite(v.id, on).catch(e => { setFavs(favs); setNote(/favorite_limit/.test(String(e?.message)) ? `You can pick ${MAX_FAVS} favorites. Remove one first.` : 'That did not save. Try again.'); });
    else save('favs', next);
  };
  // Profile photo: pick one, position it in the circle, save the small crop. The larger original stays on this phone so it can be re-adjusted.
  const pickPhoto = async (file?: File | null) => {
    if (!file) return;
    try { setCrop({ src: await readPhoto(file) }); } catch { setErr('That photo could not be read. Try another one.'); }
  };
  const adjustPhoto = () => { const src = load('avatarSrc', ''); setCrop(src ? { src, start: load<Crop | undefined>('avatarCrop', undefined) } : { src: avatar }); };
  const savePhoto = (data: string, c: Crop) => {
    if (crop && crop.src !== avatar) { try { save('avatarSrc', crop.src); save('avatarCrop', c); } catch { /* no room to keep the original; the crop itself is still saved */ } }
    setAvatar(data); save('avatar', data); patchMe({ avatar: data }); setCrop(null);
  };
  const inviteUrl = `${SITE}/${me.handle ? '?invite=' + encodeURIComponent(me.handle) : ''}`;
  const shareInvite = async () => {
    tap(); const text = 'Come find me on FOMO. See where everyone is going tonight.';
    try { if (navigator.share) { await navigator.share({ title: 'FOMO', text, url: inviteUrl }); return; } } catch { return; /* closed the share sheet */ }
    try { await navigator.clipboard.writeText(inviteUrl); setNote('Invite link copied.'); } catch { setNote(inviteUrl); }
  };
  const deleteAccount = async (erase = false) => { if (L) { try { if (erase) await api.deleteMe(); await signOut(); } catch (e) { if (erase) { setErr(e instanceof Error ? e.message : 'Could not delete the account. Try again.'); return; } } } KEYS.forEach(k => { try { localStorage.removeItem(k); } catch { /* ignore */ } }); window.location.reload(); };

  return (
    <div className="app">
      {tab === 'explore' && (
        <div className="explore">
          <MapView venues={venues} later={later} dark={dark} onPick={setOpen} friendsAt={friendsOnMap} city={city} eventInfo={kind === 'event' ? eventInfo : undefined} locked={locked} onLocked={n => setNote(`${n} is coming soon.`)} area={area} me={pos} focus={focus} favs={favIds} />
          <div className="controls">
            <div className="search">{Icon.search}<input className="grow searchin" type="search" enterKeyHint="search" aria-label={`Search places in ${city.name}`} placeholder={`Search ${city.name}`} value={q} onChange={e => setQ(e.target.value)} />{q ? <button className="citybtn" onClick={() => setQ('')}>Clear</button> : <button className="citybtn" onClick={() => setSheet('city')}>Change city</button>}</div>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div className="pill">
                <button className="seg" aria-pressed={!later} onClick={() => { setLater(false); setDay(0); }}>Now</button>
                <button className="seg" aria-pressed={later} onClick={() => setLater(true)}>{dayShort(day)}</button>
                <button className="seg" aria-label="Pick a date" onClick={() => setSheet('date')} style={{ padding: 0, width: 40, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{Icon.cal}</button>
              </div>
              <div className="pill">
                <button className="seg" aria-pressed={view === 'map'} onClick={() => setView('map')}>Map</button>
                <button className="seg" aria-pressed={view === 'list'} onClick={() => setView('list')}>List</button>
              </div>
            </div>
            <div className="row" style={{ gap: 8, overflowX: 'auto' }}>
              {KINDS.map(([id, label]) => <button key={id} className="chip filter" aria-pressed={kind === id} onClick={() => setKind(id)}>{label}</button>)}
            </div>
          </div>
          {q.trim() ? (
            <div className="list">
              {found.length === 0 && <p className="muted" style={{ fontSize: 14, padding: 16 }}>No place by that name in {city.name} yet.</p>}
              {found.map(v => (
                <button key={v.id} className="card vrow" onClick={() => { setOpen(v.id); setQ(''); }}>
                  <span className="row" style={{ justifyContent: 'space-between' }}><span className="col grow" style={{ gap: 3 }}><span className="serif" style={{ fontSize: 18, fontWeight: 600 }}>{v.name}</span><span className="muted" style={{ fontSize: 13 }}>{v.kind}{v.late ? ' · Open late' : ''}</span></span><span style={{ fontSize: 14, fontWeight: 600, color: levelFor(count(v)) === 'Quiet' ? 'var(--muted)' : 'var(--crowd)' }}>{levelFor(count(v))}</span></span>
                </button>
              ))}
            </div>
          ) : kind === 'event' && view === 'list' ? (
            <div className="list">
              {events.length === 0 && <p className="muted" style={{ fontSize: 14, padding: 16, lineHeight: 1.5 }}>No events listed in {city.name} yet. Festivals, live DJ sets, wellness events and parties will show up here.</p>}
              {events.length > 0 && <div className="row" style={{ gap: 8, overflowX: 'auto', flexShrink: 0, paddingBottom: 2 }}>
                {[['all', 'All'], ['music', 'Live & DJ'], ['festival', 'Festivals'], ['party', 'Parties'], ['run', 'Runs'], ['wellness', 'Wellness'], ['community', 'Community']].filter(([id]) => id === 'all' || events.some(e => evMatch(e.category, id))).map(([id, label]) => <button key={id} className="chip filter" aria-pressed={evCat === id} onClick={() => setEvCat(id)}>{label}</button>)}
              </div>}
              {events.filter(e => evMatch(e.category, evCat)).map(e => (
                <div key={e.id} className={'card evrow' + (e.featured ? ' featured' : '')}>
                  <button className="vrow" onClick={() => goTo(e.city, e.venueId, e.day, e.id)}>
                    <span className="row" style={{ gap: 8 }}><span className="tag">{CATS[e.category] ?? 'Event'}</span>{e.featured && <span className="tag">Featured</span>}<span className="muted" style={{ fontSize: 13, marginLeft: 'auto' }}>{dayShort(Math.max(0, offsetOf(e.day)))} · {e.time}</span></span>
                    <span className="serif" style={{ fontSize: 18, fontWeight: 600 }}>{e.title}</span>
                    <span className="muted" style={{ fontSize: 13 }}>{[e.venue, ...e.lineup].join(' · ')}</span>
                  </button>
                  {ticketed(e) && <button className="tix" onClick={() => { tap(); openLink(e.url!); }}>{Icon.ticket}<span>Get tickets</span><span className="muted">{host(e.url)}</span></button>}
                </div>
              ))}
            </div>
          ) : view === 'list' ? (
            <div className="list">
              <button className="sortline" aria-label={`Sorted by ${SORTS[sort]}. Tap to change.`} onClick={() => { tap(); setSort(s => s === 'busiest' ? 'nearest' : s === 'nearest' ? 'friends' : 'busiest'); }}>Sorted by <b className="sortpick">{SORTS[sort]}<svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M8 9l4-4 4 4M8 15l4 4 4-4" /></svg></b><span>Tap to change</span></button>
              {sorted.filter(v => v.tonight?.featured).map(v => (
                <button key={'f' + v.id} className="card vrow featured" onClick={() => setOpen(v.id)}>
                  <span className="tag">Featured</span>
                  <span className="serif" style={{ fontSize: 18, fontWeight: 600 }}>{v.tonight!.title}</span>
                  <span className="muted" style={{ fontSize: 13 }}>{v.name} · {v.tonight!.lineup.join(' · ')} · {v.tonight!.time}</span>
                </button>
              ))}
              {sorted.length === 0 && <p className="muted" style={{ fontSize: 14, padding: 16, lineHeight: 1.5 }}>Nothing of this kind here yet.</p>}
              {sorted.length > 120 && <p className="muted" style={{ fontSize: 13, padding: '0 4px' }}>Showing the top 120 of {sorted.length}. Search by name to find any spot.</p>}
              {sorted.slice(0, 120).map(v => {
                const level = levelFor(count(v)); const fs = friendsAt(v.id);
                return (
                  <button key={v.id} className="card vrow" onClick={() => setOpen(v.id)}>
                    <span className="row" style={{ justifyContent: 'space-between' }}>
                      <span className="col grow" style={{ gap: 3 }}><span className="serif" style={{ fontSize: 18, fontWeight: 600 }}>{v.name}{favIds.has(v.id) && <> <svg aria-hidden="true" className="favmark" width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M12 20.500s-7.500-4.600-7.500-10.100A4.300 4.300 0 0 1 12 7.600a4.300 4.300 0 0 1 7.500 2.800c0 5.500-7.500 10.100-7.500 10.100z" /></svg></>}</span><span className="muted" style={{ fontSize: 13 }}>{v.kind} · {v.miles} mi{v.late ? ' · Open late' : ''}</span>{v.tonight && <span style={{ fontSize: 13, fontWeight: 500 }}>{v.tonight.title} · {v.tonight.lineup[0]}{v.tonight.lineup.length > 1 ? ` +${v.tonight.lineup.length - 1}` : ''}</span>}</span>
                      <span className="col" style={{ alignItems: 'flex-end', gap: 7 }}><span style={{ fontSize: 14, fontWeight: 600, color: level === 'Quiet' ? 'var(--muted)' : 'var(--crowd)' }}>{later ? goingLabel(count(v)) : level}</span><Meter level={level} width={84} /></span>
                    </span>
                    {fs.length > 0 && <span className="row" style={{ gap: 8, fontSize: 13, fontWeight: 500, color: 'var(--friend)' }}><span className="row" style={{ gap: 0 }}>{fs.map((f, i) => <Avatar key={f.id} initials={f.initials} src={f.avatar} size={32} overlap={i > 0} />)}</span>{fs.map(f => f.name).join(' and ')} {fs.every(f => f.status === 'here') ? (fs.length > 1 ? 'are here' : 'is here') : fs[0].goingAt ? `going at ${fs[0].goingAt}` : (fs.length > 1 ? 'are going' : 'is going')}</span>}
                  </button>
                );
              })}
            </div>
          ) : null}
          {!q.trim() && view === 'map' && <button className={'locate' + (demo || (out.length > 0 && topSpot) ? ' up' : '')} onClick={locate} aria-label="Go to my location"><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20.5 3.5L3.8 10.4c-.6.3-.6 1.100 0 1.300l6.300 2.200 2.200 6.300c.2.6 1 .6 1.300 0L20.500 3.500z" /></svg></button>}
          {!q.trim() && view === 'map' && <button className={'balance' + (demo || (out.length > 0 && topSpot) ? ' up' : '')} onClick={() => setSheet('drawing')} aria-label={`${entries} entries in the ${month} drawing`}><svg aria-hidden="true" width="44" height="30" viewBox="0 0 44 30" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"><path d="M5 2h34a3 3 0 0 1 3 3v5.500a4.500 4.500 0 0 0 0 9V25a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3v-5.500a4.500 4.500 0 0 0 0-9V5a3 3 0 0 1 3-3z" /></svg><b>{entries}</b></button>}
          {demo && !q.trim() && view === 'map' && <div className="card demobar">
            <button className="play" aria-label={playing ? 'Pause the night' : 'Play the night'} onClick={() => { tap(); setDay(0); setLater(false); setPlaying(p => !p); }}><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor">{playing ? <path d="M7 5h3.500v14H7zM13.500 5H17v14h-3.500z" /> : <path d="M8 4.800v14.400L19.500 12z" />}</svg></button>
            <span className="col grow" style={{ gap: 3 }}><span className="row" style={{ justifyContent: 'space-between', gap: 8 }}><b className="serif" style={{ fontSize: 18 }}>{clockOf(hour)}</b><span className="muted" style={{ fontSize: 12 }}>Demo crowd</span></span>
              <input type="range" min={START} max={END} step={.125} value={hour} aria-label="Time of night" aria-valuetext={clockOf(hour)} onChange={e => { setPlaying(false); setDay(0); setLater(false); setHour(Number(e.target.value)); }} /></span>
          </div>}
          {!demo && !q.trim() && view === 'map' && out.length > 0 && topSpot && (
            <button className="card friends-card" onClick={() => setTab('friends')}>
              <span className="row" style={{ gap: 0 }}>{out.slice(0, 3).map((f, i) => <Avatar key={f.id} initials={f.initials} src={f.avatar} overlap={i > 0} />)}</span>
              <span className="col grow" style={{ gap: 2 }}><span style={{ fontSize: 15, fontWeight: 600 }}>{out.length} friend{out.length > 1 ? 's are' : ' is'} out</span><span style={{ fontSize: 13, fontWeight: 500, color: 'var(--friend)' }}>{friendsAt(topSpot.id).length} at {topSpot.name}</span></span>
              <span className="muted">{Icon.chev}</span>
            </button>
          )}
        </div>
      )}

      {tab === 'plans' && (
        <div className="screen">
          <h1 className="h1">Calendar</h1>
          {(() => {
            const now = new Date(); const first = new Date(now.getFullYear(), now.getMonth() + calMonth, 1);
            const iso = (n: number) => `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, '0')}-${String(n).padStart(2, '0')}`;
            const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate(); const today = api.localDay();
            const mine = new Set(myPlans.map(p => p.day)); const happening = new Set(events.map(e => e.day));
            const dayPlans = myPlans.filter(p => p.day === calDay); const dayAll = events.filter(e => e.day === calDay && !dayPlans.some(p => p.venue_id === e.venueId));
            // The kinds of event on this day, in a fixed order, each with how many there are. A kind with nothing on is not offered.
            const kinds = Object.keys(CATS).map(c => [c, dayAll.filter(e => (e.category in CATS ? e.category : 'other') === c).length] as const).filter(k => k[1] > 0);
            const cat = kinds.some(k => k[0] === calCat) ? calCat : 'all';
            const dayEvents = cat === 'all' ? dayAll : dayAll.filter(e => (e.category in CATS ? e.category : 'other') === cat);
            return (<>
              <div className="card col" style={{ padding: '14px 12px 12px', gap: 10 }}>
                <div className="row" style={{ justifyContent: 'space-between', padding: '0 6px' }}>
                  <button className="calnav" aria-label="Previous month" disabled={calMonth <= 0} onClick={() => setCalMonth(m => m - 1)}>‹</button>
                  <span className="serif" style={{ fontSize: 20, fontWeight: 600 }}>{first.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</span>
                  <button className="calnav" aria-label="Next month" disabled={calMonth >= 6} onClick={() => setCalMonth(m => m + 1)}>›</button>
                </div>
                <div className="calgrid" aria-hidden="true">{['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, k) => <span key={k} className="caldow">{d}</span>)}</div>
                <div className="calgrid">
                  {Array.from({ length: first.getDay() }, (_, k) => <span key={'b' + k} />)}
                  {Array.from({ length: days }, (_, k) => { const d = iso(k + 1); const past = d < today; return (
                    <button key={d} className={'calday' + (mine.has(d) ? ' mine' : '') + (d === calDay ? ' sel' : '') + (d === today ? ' today' : '')} disabled={past} aria-pressed={d === calDay}
                      aria-label={`${new Date(d + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}${mine.has(d) ? ', you have plans' : ''}${happening.has(d) ? ', events happening' : ''}`} onClick={() => setCalDay(d)}>
                      <span>{k + 1}</span>{happening.has(d) && !past && <i />}
                    </button>); })}
                </div>
                <div className="row muted" style={{ gap: 14, fontSize: 12, padding: '2px 6px 0' }}><span className="row" style={{ gap: 6 }}><span className="calkey mine" />You're going</span><span className="row" style={{ gap: 6 }}><span className="calkey" />Events in {city.name.split(',')[0]}</span></div>
              </div>
              <section className="col" style={{ gap: 8 }}>
                <h2 className="h2">{offsetOf(calDay) === 0 ? 'Today' : offsetOf(calDay) === 1 ? 'Tomorrow' : new Date(calDay + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}</h2>
                {kinds.length > 1 && <div className="chips calcats" role="group" aria-label="Kind of event">
                  <button className="chip filter" aria-pressed={cat === 'all'} onClick={() => { tap(); setCalCat('all'); }}>All<span>{dayAll.length}</span></button>
                  {kinds.map(([c, n]) => <button key={c} className="chip filter" aria-pressed={cat === c} onClick={() => { tap(); setCalCat(c); }}>{CATS[c]}<span>{n}</span></button>)}
                </div>}
                {dayPlans.length === 0 && dayEvents.length === 0 && <p className="muted" style={{ fontSize: 14, lineHeight: 1.5 }}>Nothing on this day yet. Pick a spot on the map and check in for that day.</p>}
                {dayPlans.map(p => { const e = events.find(x => x.venueId === p.venue_id && x.day === calDay); return (
                  <button key={'p' + p.venue_id} className="card vrow going" onClick={() => goTo(p.city, p.venue_id, calDay)}>
                    <span className="row" style={{ gap: 8 }}><span className="tag on">Going</span>{e && <span className="muted" style={{ fontSize: 13, marginLeft: 'auto' }}>{e.time}</span>}</span>
                    <span className="serif" style={{ fontSize: 18, fontWeight: 600 }}>{e ? e.title : p.name}</span>
                    <span className="muted" style={{ fontSize: 13 }}>{e ? [p.name, ...e.lineup].join(' · ') : 'You said you are going'}</span>
                  </button>); })}
                {dayEvents.map(e => (
                  <button key={'e' + e.id} className="card vrow" onClick={() => goTo(e.city, e.venueId, e.day, e.id)}>
                    <span className="row" style={{ gap: 8 }}><span className="tag">{CATS[e.category] ?? 'Event'}</span><span className="muted" style={{ fontSize: 13, marginLeft: 'auto' }}>{e.time}</span></span>
                    <span className="serif" style={{ fontSize: 18, fontWeight: 600 }}>{e.title}</span>
                    <span className="muted" style={{ fontSize: 13 }}>{[e.venue, ...e.lineup].join(' · ')}</span>
                  </button>))}
              </section>
              {myPlans.length > 0 && <h2 className="h2" style={{ marginBottom: -12 }}>All your plans</h2>}
            </>);
          })()}
          {[...new Set(myPlans.map(p => p.day))].map(d => (
            <section key={d} className="col" style={{ gap: 8 }}>
              <h2 className="h2">{offsetOf(d) <= 0 ? 'Tonight' : offsetOf(d) === 1 ? 'Tomorrow' : new Date(d + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })}</h2>
              {myPlans.filter(p => p.day === d).map(p => { const e = events.find(x => x.venueId === p.venue_id && x.day === d); return (
                <button key={p.venue_id + d} className="card vrow" onClick={() => goTo(p.city, p.venue_id, d)}>
                  <span className="serif" style={{ fontSize: 18, fontWeight: 600 }}>{e ? e.title : p.name}</span>
                  <span className="muted" style={{ fontSize: 13 }}>{e ? `${p.name} · ${e.time}${e.lineup.length ? ' · ' + e.lineup.join(' · ') : ''}` : 'You said you are going'}</span>
                </button>); })}
            </section>
          ))}
        </div>
      )}

      {tab === 'friends' && (
        <div className="screen">
          <div className="row" style={{ justifyContent: 'space-between' }}><h1 className="h1">Friends</h1><span className="row" style={{ gap: 8 }}><button className="chip" style={{ background: 'var(--surface)', color: 'var(--text)' }} onClick={() => setSheet('invite')}>Invite</button><button className="chip" style={{ background: 'var(--surface)', color: 'var(--text)' }} onClick={() => setSheet('add')}>Add</button></span></div>
          {(() => {
            // Live: the activity list from the database. Sample: the same picture built from the sample friends.
            const t = api.localDay(); const by = new Map(friends.map(f => [f.id, f]));
            type Row = { f: Friend; venueId: string; venue: string; city: string; day: string; here: boolean; plan?: string; at?: string };
            const rows: Row[] = L ? feed.flatMap(x => { const f = by.get(x.friendId); return f ? [{ f, venueId: x.venueId, venue: x.venue, city: x.city, day: x.day, here: x.status === 'here' }] : []; })
              : friends.filter(f => f.venueId && sees(f)).map(f => ({ f, venueId: f.venueId!, venue: name(f.venueId), city: CITIES.find(c => c.venues.some(v => v.id === f.venueId))?.id ?? '', day: t, here: f.status === 'here' && !f.plan, plan: f.plan, at: f.goingAt }));
            const tonight = rows.filter(r => !r.plan && (r.here || r.day <= t)).sort((x, y) => Number(y.here) - Number(x.here));
            const ahead = rows.filter(r => !!r.plan || (!r.here && r.day > t)).sort((x, y) => x.day.localeCompare(y.day));
            const dayName = (d: string) => offsetOf(d) === 1 ? 'Tomorrow' : new Date(d + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
            const line = (r: Row, k: string, right: string, sub: string) => (
              <button key={k} className="row" style={{ border: 0, background: 'none', padding: 0, textAlign: 'left', minHeight: 56, width: '100%' }} onClick={() => { setKind('all'); goTo(r.city, r.venueId, r.day); }}>
                <Avatar initials={r.f.initials} src={r.f.avatar} size={44} /><span className="col grow" style={{ gap: 2 }}><span style={{ fontSize: 16, fontWeight: 500 }}>{r.f.name}</span><span className="muted" style={{ fontSize: 13 }}>{sub}</span></span>
                <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--friend)', whiteSpace: 'nowrap' }}>{right}</span>
              </button>);
            return (<>
              <section className="col" style={{ gap: 8 }}>
                <h2 className="h2">Out tonight</h2>
                {tonight.length === 0 && <p className="muted" style={{ fontSize: 14, lineHeight: 1.5 }}>{friends.length ? 'Nobody is out yet.' : 'Add friends to see where they are going.'}</p>}
                {tonight.map((r, i) => line(r, 't' + i, r.here ? 'Here now' : r.at ? `Going at ${r.at}` : 'Going tonight', r.venue))}
              </section>
              {ahead.length > 0 && <section className="col" style={{ gap: 8 }}>
                <h2 className="h2">Coming up</h2>
                {ahead.map((r, i) => line(r, 'a' + i, 'Going', r.plan ? r.plan : `${r.venue} · ${dayName(r.day)}`))}
              </section>}
            </>);
          })()}
          {friends.filter(f => f.close && !iShare(f) && !laterAdds.includes(f.id)).map(f => (
            <div key={'c' + f.id} className="card col" style={{ padding: 16, gap: 12 }}>
              <div className="row"><Avatar initials={f.initials} src={f.avatar} size={44} /><span className="col grow" style={{ gap: 2 }}><span style={{ fontSize: 16, fontWeight: 500 }}>{f.name}</span><span className="muted" style={{ fontSize: 13, lineHeight: 1.4 }}>Added you as a close friend. You can see when they get somewhere. Add them back so they can see when you do.</span></span></div>
              <div className="row" style={{ gap: 8 }}>
                <button className="btn small" style={{ flex: 1 }} onClick={() => { tap(); if (L) run(() => api.setClose(f.id, true)); else setFriends(x => x.map(q => q.id === f.id ? { ...q, myClose: true } : q)); }}>Add back</button>
                <button className="btn small ghost" style={{ flex: 1 }} onClick={() => setLaterAdds(x => { const n = [...x, f.id]; save('laterAdds', n); return n; })}>Not now</button>
              </div>
            </div>
          ))}
          {requests.map(r => (
            <section key={r.id} className="card col" style={{ gap: 12, padding: 16 }}>
              <h2 className="h2">Friend request</h2>
              <div className="row"><Avatar initials={r.initials} src={r.avatar} size={44} /><span className="col grow" style={{ gap: 2 }}><span style={{ fontSize: 16, fontWeight: 500 }}>{r.name}</span><span className="muted" style={{ fontSize: 13 }}>@{r.handle}</span></span></div>
              <div className="row" style={{ gap: 10 }}>
                <button className="btn" style={{ height: 46 }} onClick={() => { tap(); if (L) run(() => api.acceptFriend(r.id)); else { setFriends(x => [...x, r]); setRequests(x => x.filter(q => q.id !== r.id)); } }}>Accept</button>
                <button className="btn ghost" style={{ height: 46 }} onClick={() => { if (L) run(() => api.declineFriend(r.id)); else setRequests(x => x.filter(q => q.id !== r.id)); }}>Decline</button>
              </div>
              <p className="muted" style={{ fontSize: 12, lineHeight: 1.5 }}>Friends see your profile and where you are going. Only close friends see when you are actually there.</p>
            </section>
          ))}
          <section className="col" style={{ gap: 4 }}>
            <h2 className="h2" style={{ marginBottom: 4 }}>All friends · {friends.length}</h2>
            {friends.map(f => (
              <button key={f.id} className="row" style={{ minHeight: 56, border: 0, background: 'none', padding: 0, textAlign: 'left' }} onClick={() => setSheet({ friend: f })}>
                <Avatar initials={f.initials} src={f.avatar} size={44} /><span className="col grow" style={{ gap: 2 }}><span style={{ fontSize: 16, fontWeight: 500 }}>{f.name}</span><span className="muted" style={{ fontSize: 13 }}>@{f.handle}{iShare(f) && !f.close ? ' · has not shared back yet' : !iShare(f) && f.close ? ' · shares with you' : ''}</span></span>
                {iShare(f) && <span className="tag" style={{ alignSelf: 'center', color: 'var(--friend)', borderColor: 'var(--friend)' }}>Close</span>}
                <span className="muted">{Icon.chev}</span>
              </button>
            ))}
          </section>
          {pending.length > 0 && <section className="col" style={{ gap: 8 }}>
            <h2 className="h2">Requests you sent</h2>
            {pending.map(p => <div key={p} className="row" style={{ minHeight: 48 }}><span className="grow" style={{ fontSize: 16, fontWeight: 500 }}>{p}</span><span className="muted" style={{ fontSize: 13 }}>Waiting</span></div>)}
          </section>}
        </div>
      )}

      {tab === 'you' && (
        <div className="screen">
          <div className="row" style={{ justifyContent: 'space-between' }}><h1 className="h1">You</h1><button className="gear" aria-label="Settings" onClick={() => { tap(); setSheet('settings'); }}>{Icon.gear}</button></div>
          <button className="card row" style={{ padding: 16, textAlign: 'left', width: '100%' }} onClick={() => { setDraft(me); setSheet('edit-profile'); }}>
            <Avatar initials={(me.name || 'You').slice(0, 2).toUpperCase()} src={avatar || undefined} size={56} />
            <span className="col grow" style={{ gap: 2 }}><span className="serif" style={{ fontSize: 22, fontWeight: 600 }}>{me.name || 'Add your name'}</span><span className="muted" style={{ fontSize: 14 }}>{me.handle ? '@' + me.handle : 'Choose a username'} · {friends.length} friends</span></span>
            <span className="muted" style={{ fontSize: 14 }}>Edit</span>
          </button>
          <button className="entries" onClick={() => setSheet('drawing')} aria-label={`${entries} of ${MAX_ENTRIES} entries in the ${month} drawing. How it works`}>
            <span className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <span className="col" style={{ gap: 2 }}><span className="eyebrow">{month} drawing</span><span className="row" style={{ gap: 10, alignItems: 'baseline' }}><span className="serif big">{entries}</span><span style={{ fontSize: 16, fontWeight: 600 }}>{entries === 1 ? 'entry' : 'entries'}</span></span></span>
              <span className="soon">Opening soon</span>
            </span>
            <span className="pips" aria-hidden="true">{Array.from({ length: MAX_ENTRIES }, (_, i) => <span key={i} className={i < entries ? 'on' : ''} />)}</span>
            <span style={{ fontSize: 13, lineHeight: 1.5, fontWeight: 500 }}>{entries >= MAX_ENTRIES ? `Maxed out for ${month}. See you out there.` : entries === 0 ? 'Every check-in is an entry. Your first one is a tap away.' : `Every check-in is an entry. ${MAX_ENTRIES - entries} more to max out.`}</span>
          </button>
          <button className="card row invite" onClick={() => setSheet('invite')}>
            <span className="invite-ic">{Icon.share}</span>
            <span className="col grow" style={{ gap: 2 }}><span style={{ fontSize: 16, fontWeight: 600 }}>Invite friends, earn entries</span><span className="muted" style={{ fontSize: 13, lineHeight: 1.4 }}>{invited > 0 ? `${invited} joined through your link this month.` : 'One entry for every friend who joins through your link.'}</span></span>
            <span className="muted">{Icon.chev}</span>
          </button>
          <section className="card col" style={{ gap: 10, padding: 18 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}><span style={{ fontSize: 18, fontWeight: 600 }}>Favorite spots</span><span className="muted" style={{ fontSize: 13 }}>{favs.length} of {MAX_FAVS}</span></div>
            {favs.length === 0 ? <p className="muted" style={{ fontSize: 14, lineHeight: 1.5 }}>Open a bar or club and tap the heart. Your friends see your favorites on your profile.</p>
              : <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>{favs.map(f => <button key={f.id} className="chip favchip" onClick={() => { const v = cityAll.find(x => x.id === f.id); if (v) { setTab('explore'); setOpen(v.id); } }}><svg aria-hidden="true" className="favmark" width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M12 20.500s-7.500-4.600-7.500-10.100A4.300 4.300 0 0 1 12 7.600a4.300 4.300 0 0 1 7.500 2.800c0 5.500-7.500 10.100-7.500 10.100z" /></svg>{f.name}</button>)}</div>}
          </section>
          <button className="btn ghost" onClick={() => setSheet('my-profile')}>See my profile as friends see it</button>
          <section className="card col" style={{ gap: 12, padding: 18 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <label htmlFor="ghost" style={{ fontSize: 18, fontWeight: 600 }}>Ghost mode</label>
              <button id="ghost" className="switch" role="switch" aria-checked={ghost} onClick={() => { tap(); setGhost(g => { save('ghost', !g); patchMe({ ghost: !g }); return !g; }); }}><span aria-hidden="true" /></button>
            </div>
            <p className="muted" style={{ fontSize: 14, lineHeight: 1.5 }}>{ghost ? 'On. Nobody sees your name, close friends included. You still count toward the crowd.' : (shareLive === 'close' ? 'Off. Your friends see where you are going. Close friends also see when you are there.' : 'Off. All your friends see where you are going and when you are there.') + ' Everyone else only sees the crowd.'}</p>
          </section>
        </div>
      )}

      {tab === 'discover' && <Discover isIn={e => isIn(e.venueId, Math.max(0, offsetOf(e.day)))} onIn={imIn} events={events} today={api.localDay()} ready={!L || !!liveEvents[city.id]} openLink={u => { tap(); openLink(u); }} onIdea={i => { tap(); setSheet({ idea: i }); }} onEvent={e => { tap(); goTo(e.city, e.venueId, e.day, e.id, true); }} />}

      <nav className="tabbar" aria-label="Main">
        {([['explore', 'Explore', Icon.map], ['discover', 'Discover', Icon.discover], ['plans', 'Calendar', Icon.plans], ['friends', 'Friends', Icon.friends], ['you', 'You', Icon.you]] as const).map(([id, label, icon]) => (
          <button key={id} className="tab" aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}><span className="tabic">{icon}{id === 'friends' && unseen > 0 && <i aria-label={`${unseen} new`} />}</span>{label}</button>
        ))}
      </nav>

      {venue && (() => {
        const level = levelFor(venue.hereNow); const fs = friendsAt(venue.id); const here = today && isIn(venue.id, 0); const going = isIn(venue.id, day);
        const ev = picked && picked.venue === venue.id ? events.find(e => e.id === picked.event) ?? null : null;
        const sameTonight = !!ev && !!venue.tonight && venue.tonight.title === ev.title && ev.day === api.localDay(day);
        return (<>
          <div className="scrim" onClick={() => setOpen(null)} />
          <div className="sheet venuesheet" ref={venueDrag} role="dialog" aria-label={venue.name}>
            <button className="handle" aria-label="Close" onClick={() => setOpen(null)} />
            {(() => { const ph = ev ? eventPhoto(ev) : venuePhoto(venue); return ph && <Pic key={ph.url} p={ph} eager className={'vpic' + (ph.ratio < 1 ? ' poster' : '')}><span /></Pic>; })()}
            <div className="vtitle"><h1>{ev ? ev.title : venue.name}</h1><p className="muted">{ev ? `${dayShort(Math.max(0, offsetOf(ev.day)))} · ${ev.time}` : `${venue.kind} · ${venue.miles} mi away${venue.closes !== 'late' ? ` · Open until ${venue.closes}` : ''}`}</p></div>
            <div className="col" style={{ gap: 10 }}>
              {today && L && atVenue === venue.id && <div className="stat herecard"><span className="heredot" aria-hidden="true" /><span className="col" style={{ gap: 2 }}><span style={{ fontSize: 15, fontWeight: 600 }}>You're here</span><span className="muted" style={{ fontSize: 13 }}>{verified && here ? 'Entry counted. You drop off the map when you leave.' : 'You drop off the map when you leave.'}</span></span></div>}
              <button className={'btn' + (going ? ' on' : '')} aria-pressed={going} onClick={() => checkIn(venue, day, ev)}>{going ? (today && atVenue === venue.id ? 'Checked in · tap to undo' : `You're going${today ? '' : ' ' + dayLong(day)} · tap to cancel`) : today ? "Check in · I'm going" : `Check in for ${dayLong(day).replace(/^on /, '')}`}</button>
              {going && perkAt(venue) && <button className="btn gold" onClick={() => { tap(); setMoment({ ...ticketFor(venue, day, ev ?? events.find(x => x.venueId === venue.id && x.day === api.localDay(day)), ev), seen: true }); }}>Show my code</button>}
              {!today && going && <p className="muted" style={{ fontSize: 13, lineHeight: 1.5, textAlign: 'center' }}>It's on your calendar. Show up that day, stay 3 minutes, and your entry counts.</p>}
              {today && L && here && atVenue !== venue.id && <p className="muted" style={{ fontSize: 13, lineHeight: 1.5, textAlign: 'center' }}>{loc === 'denied' || loc === 'none' ? "Your friends see you're going. Location is off, so FOMO cannot tell when you arrive and this check-in will not earn an entry." : "Your friends see you're going. Once you've been here 3 minutes you show as here, and your entry counts."}</p>}
              {today && L && here && atVenue !== venue.id && loc === 'denied' && <button className="btn ghost" onClick={() => { setLoc('checking'); startLocation(); }}>Turn on location</button>}
            </div>
            {ev ? (
              <div className="col" style={{ gap: 10 }}>
                <span className="row" style={{ gap: 8 }}><span className="tag">{CATS[ev.category] ?? 'Event'}</span>{ev.featured && <span className="tag">Featured</span>}</span>
                {ev.lineup.length > 0 && <span style={{ fontSize: 14, lineHeight: 1.5 }}>{ev.lineup.join(' · ')}</span>}
                <div className="stat placeline" style={{ position: 'relative' }}>{venue.type !== 'event' && <button className={'heart' + (favIds.has(venue.id) ? ' on' : '')} aria-pressed={favIds.has(venue.id)} aria-label={favIds.has(venue.id) ? `Remove ${venue.name} from favorites` : `Add ${venue.name} to favorites`} onClick={() => toggleFav(venue)}><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill={favIds.has(venue.id) ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinejoin="round"><path d="M12 20.500s-7.500-4.600-7.500-10.100A4.300 4.300 0 0 1 12 7.600a4.300 4.300 0 0 1 7.500 2.800c0 5.500-7.500 10.100-7.500 10.100z" /></svg></button>}<span className="muted" style={{ fontSize: 12 }}>Where</span><span style={{ fontSize: 17, fontWeight: 600, paddingRight: venue.type !== 'event' ? 52 : 0 }}>{venue.name}</span><span className="muted" style={{ fontSize: 13 }}>{venue.kind} · {venue.miles} mi away{venue.closes !== 'late' && ` · Open until ${venue.closes}`}</span></div>
                {ticketed(ev) && <button className="btn gold" onClick={() => { tap(); openLink(ev.url!); }}>{Icon.ticket}Get tickets</button>}
                {ticketed(ev) && <span className="muted" style={{ fontSize: 12, textAlign: 'center' }}>Opens {host(ev.url)}. Sold by the event, not by FOMO.</span>}
              </div>
            ) : (
            <>{venue.type !== 'event' && <button className={'heart' + (favIds.has(venue.id) ? ' on' : '')} aria-pressed={favIds.has(venue.id)} aria-label={favIds.has(venue.id) ? `Remove ${venue.name} from favorites` : `Add ${venue.name} to favorites`} onClick={() => toggleFav(venue)}><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill={favIds.has(venue.id) ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinejoin="round"><path d="M12 20.500s-7.500-4.600-7.500-10.100A4.300 4.300 0 0 1 12 7.600a4.300 4.300 0 0 1 7.500 2.800c0 5.500-7.500 10.100-7.500 10.100z" /></svg></button>}{venue.late && <span className="tag late">Open late</span>}</>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div className="stat"><span className="muted" style={{ fontSize: 12 }}>Right now</span><span style={{ fontSize: 20, fontWeight: 600, color: level === 'Quiet' ? 'var(--muted)' : 'var(--crowd)' }}>{level}</span><Meter level={level} /></div>
              <div className="stat"><span className="muted" style={{ fontSize: 12 }}>{today ? 'Later tonight' : dayShort(day)}</span><span style={{ fontSize: 20, fontWeight: 600 }}>{goingLabel(venue.goingTonight)}</span><span className="muted" style={{ fontSize: 12 }}>{venue.closes !== 'late' ? `Open until ${venue.closes}` : 'Plans made so far'}</span></div>
            </div>
            {(() => { const up = events.filter(e => e.venueId === venue.id && (ev ? e.id !== ev.id && !(venue.tonight && e.title === venue.tonight.title && e.day === api.localDay(day) && !sameTonight) : e.day !== api.localDay(day))).slice(0, 4); return up.length > 0 && (
              <div className="col" style={{ gap: 8 }}>
                <h2 className="h2">{ev ? `Also at ${venue.name}` : 'Coming up here'}</h2>
                {up.map(e => <div key={e.id} className="card evrow" style={{ background: 'var(--card)' }}>
                  <button className="vrow" onClick={() => goTo(e.city, e.venueId, e.day, e.id)}>
                    <span className="row" style={{ gap: 8 }}><span className="tag">{CATS[e.category] ?? 'Event'}</span><span className="muted" style={{ fontSize: 13, marginLeft: 'auto' }}>{dayShort(Math.max(0, offsetOf(e.day)))} · {e.time}</span></span>
                    <span style={{ fontSize: 16, fontWeight: 600 }}>{e.title}</span>
                  </button>
                  {ticketed(e) && <button className="tix" onClick={() => { tap(); openLink(e.url!); }}>{Icon.ticket}<span>Get tickets</span><span className="muted">{host(e.url)}</span></button>}
                </div>)}
              </div>); })()}
            {venue.tonight && !sameTonight && <div className="stat" style={{ gap: 6 }}>
              <span className="muted" style={{ fontSize: 12 }}>{today ? 'Tonight' : dayShort(day)} · {venue.tonight.time}</span>
              <span className="serif" style={{ fontSize: 20, fontWeight: 600 }}>{venue.tonight.title}</span>
              <span style={{ fontSize: 14, lineHeight: 1.5 }}>{venue.tonight.lineup.join(' · ')}</span>
              {venue.tonight.featured && <span className="tag" style={{ marginTop: 2 }}>Featured</span>}
              {venue.tonight.tickets && <button className="btn gold" style={{ marginTop: 8 }} onClick={() => { tap(); if (venue.tonight!.url) openLink(venue.tonight!.url); else setSheet('tickets'); }}>{Icon.ticket}Get tickets</button>}
              {venue.tonight.tickets && venue.tonight.url && <span className="muted" style={{ fontSize: 12, textAlign: 'center' }}>Opens {host(venue.tonight.url)}. Sold by the event, not by FOMO.</span>}
              {venue.tables && <button className="btn small ghost" style={{ marginTop: 2, flex: 'none' }} onClick={() => setSheet('table')}>Book a table</button>}
            </div>}
            {!today && !ev && <div className="stat"><span className="muted" style={{ fontSize: 13 }}>The lineup for this date has not been announced yet.</span></div>}
            {fs.length > 0 && <div className="col" style={{ gap: 12 }}>
              <h2 style={{ fontSize: 13, fontWeight: 600, color: 'var(--friend)' }}>Your friends</h2>
              {fs.map(f => <div key={f.id} className="row"><Avatar initials={f.initials} src={f.avatar} size={40} /><span className="grow" style={{ fontSize: 15, fontWeight: 500 }}>{f.name}</span><span className="muted" style={{ fontSize: 13 }}>{f.status === 'here' ? 'Here now' : f.goingAt ? `Going at ${f.goingAt}` : 'Going'}</span></div>)}
            </div>}
            <div className="col" style={{ gap: 10 }}>
              {tab !== 'explore' && <button className="btn ghost" onClick={() => { tap(); peeked.current = false; setFocus(f => ({ lat: venue.lat, lng: venue.lng, n: (f?.n ?? 0) + 1 })); setView('map'); setTab('explore'); setOpen(null); }}>See it on the map</button>}
              <p className="muted" style={{ fontSize: 12, lineHeight: 1.5, textAlign: 'center' }}>{ghost ? 'Ghost mode is on. Nobody sees your name; you only add to the crowd.' : L ? 'You only show as here while your phone is actually here. Friends see where you are going, close friends see when you are there, and everyone else just sees the crowd.' : 'Your friends see you are going. Everyone else only sees the crowd.'}</p>
              {(() => { const ph = ev ? eventPhoto(ev) : venuePhoto(venue); return <p className="muted" style={{ fontSize: 12, textAlign: 'center' }}>{credit(ph)}</p>; })()}
            </div>
          </div>
        </>);
      })()}

      {sheet === 'settings' && <Sheet title="Settings" onTitle={titleTap} sub="Location, privacy, notifications and your account." onClose={close}
        action={<button className="gear themebtn" aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} onClick={toggleDark}>{dark ? Icon.sun : Icon.moon}</button>}>
          <h2 className="h2 sethead">Location</h2>
          <section className="card col setgroup">
            <div className="setting"><span className="col" style={{ gap: 2 }}><span>Notice when I arrive</span><span className="muted setsub">{!nat ? 'Shows you at a venue without opening FOMO. Available in the FOMO iPhone app.' : nat.location === 'always' ? 'On. FOMO sees you arrive and leave venues with the app closed. Nothing in between.' : 'Off. FOMO only knows you arrived while the app is open. Turn this on for the best experience.'}</span></span>
              {!nat ? <span className="muted" style={{ fontSize: 14 }}>iPhone app</span> : nat.location === 'always' ? <span className="setok">On</span> : <button className="chip setact" onClick={async () => { tap(); if (nat.location === 'inuse' || nat.location === 'unset') { const st = await native.requestAlways(); if (st) setNat(st); if (st && st.location !== 'always') setNote('Choose "Change to Always Allow" when iOS asks, or set Location to Always in Settings.'); } else await native.openSettings(); }}>Turn on</button>}</div>
            <button className="setting" onClick={() => setSheet('location')}><span>How FOMO uses location</span>{Icon.chev}</button>
          </section>
          <h2 className="h2 sethead">Privacy</h2>
          <section className="card col setgroup">
            <button className="setting" onClick={() => setShareLive(v => { const n = v === 'close' ? 'friends' : 'close'; save('shareLive', n); patchMe({ share_live: n }); return n; })}><span className="col" style={{ gap: 2 }}><span>Who sees when I'm there</span><span className="muted" style={{ fontSize: 12, fontWeight: 400, lineHeight: 1.4 }}>All your friends see where you are going</span></span><span className="muted" style={{ fontSize: 14 }}>{ghost ? 'Nobody' : shareLive === 'close' ? 'Close friends' : 'All friends'}</span></button>
            <button className="setting" onClick={() => setProfileVis(v => { const n = v === 'friends' ? 'public' : 'friends'; save('profileVis', n); patchMe({ is_public: n === 'public' }); return n; })}><span className="col" style={{ gap: 2 }}><span>Who sees my profile</span><span className="muted" style={{ fontSize: 12, fontWeight: 400, lineHeight: 1.4 }}>Name, photo and favorite spots</span></span><span className="muted" style={{ fontSize: 14 }}>{profileVis === 'friends' ? 'Friends' : 'Everyone'}</span></button>
            <button className="setting" onClick={() => setHours(h => { const n = h === 0 ? 2 : h === 2 ? 3 : h === 3 ? 4 : 0; save('checkout', n); patchMe(n === 0 ? { checkout_mode: 'close' } : { checkout_mode: 'hours', checkin_hours: n }); return n; })}><span className="col" style={{ gap: 2 }}><span>Check-ins end</span><span className="muted" style={{ fontSize: 12, fontWeight: 400, lineHeight: 1.4 }}>When you stop showing at a venue</span></span><span className="muted" style={{ fontSize: 14 }}>{hours === 0 ? 'When it closes' : `After ${hours} hours`}</span></button>
            <button className="setting" onClick={() => setSheet('blocked')}><span>Blocked people</span><span className="muted" style={{ fontSize: 14 }}>{blocked.length || 'None'}</span></button>
          </section>
          {L && <>
          <h2 className="h2 sethead">Notifications</h2>
          <section className="card col setgroup">
            {nat ? <div className="setting"><span className="col" style={{ gap: 2 }}><span>On this phone</span><span className="muted setsub">{nat.push === 'on' ? 'FOMO can send you the notifications below.' : nat.push === 'denied' ? 'Turned off in iPhone Settings.' : 'Allow FOMO to send notifications.'}</span></span>
              {nat.push === 'on' ? <span className="setok">On</span> : <button className="chip setact" onClick={async () => { tap(); if (nat.push === 'denied') await native.openSettings(); else { const st = await native.enablePush(); if (st) setNat(st); } }}>{nat.push === 'denied' ? 'Open Settings' : 'Turn on'}</button>}</div>
              : <div className="setting"><span className="col" style={{ gap: 2 }}><span>On this phone</span><span className="muted setsub">Notifications arrive in the FOMO iPhone app. In a browser, updates show while FOMO is open.</span></span><span className="muted" style={{ fontSize: 14 }}>iPhone app</span></div>}
            {([['going', 'A friend is going out', 'When a friend checks in somewhere'], ['here', 'A close friend arrives', 'When they actually get there'], ['favorites', 'Your favorite spots', 'An event tonight, or a close friend there'], ['friends', 'Friend requests', 'Requests, and when someone adds you as a close friend']] as const).map(([k, t, d]) => (
              <div key={k} className="setting">
                <label htmlFor={'al-' + k} className="col" style={{ gap: 2 }}><span>{t}</span><span className="muted setsub">{d}</span></label>
                <button id={'al-' + k} className="switch" role="switch" aria-checked={alerts[k]} onClick={() => { tap(); setAlert(k); }}><span aria-hidden="true" /></button>
              </div>))}
          </section>
          </>}
          <h2 className="h2 sethead">Appearance</h2>
          <section className="card col setgroup">
            <div className="setting"><label htmlFor="darkmode" className="col" style={{ gap: 2 }}><span>Dark mode</span><span className="muted setsub">{dark ? 'On. Easier on the eyes at night.' : 'Off. FOMO is in light mode.'}</span></label>
              <button id="darkmode" className="switch" role="switch" aria-checked={dark} onClick={toggleDark}><span aria-hidden="true" /></button></div>
          </section>
          <h2 className="h2 sethead">Account</h2>
          <section className="card col setgroup">
            <button className="setting" onClick={() => setSheet('nights')}><span className="col" style={{ gap: 2 }}><span>My nights</span><span className="muted setsub">Where you have been. Only you see this.</span></span><span className="muted" style={{ fontSize: 14 }}>Private</span></button>
            <button className="setting" style={{ color: 'var(--danger)' }} onClick={() => setSheet('delete')}><span>{L ? 'Sign out or delete account' : 'Delete account'}</span></button>
          </section>
          {(demo || demoUnlocked()) && <><h2 className="h2 sethead">Testing</h2><section className="card col setgroup">
            <div className="setting"><span className="col" style={{ gap: 2 }}><span>Demo crowd</span><span className="muted setsub">Made-up people on this phone only, so you can try a full night. Nothing you do in it is saved or sent.</span></span><button className="switch" role="switch" aria-checked={demo} aria-label="Demo crowd" onClick={() => { tap(); setDemo(!demo); }}><span /></button></div>
          </section></>}
      </Sheet>}

      {sheet && typeof sheet === 'object' && 'idea' in sheet && (() => { const i = sheet.idea; return (<>
        <div className="scrim" onClick={close} />
        <div className="sheet venuesheet" ref={ideaDrag} role="dialog" aria-label={i.title}>
          <button className="handle" aria-label="Close" onClick={close} />
          {i.event && <Pic p={eventPhoto(i.event)} eager className={'vpic' + ((eventPhoto(i.event)?.ratio ?? 1) < 1 ? ' poster' : '')}><span /></Pic>}
          <div className="vtitle"><small className="ideamood">{i.mood}</small><h1>{i.title}</h1></div>
          <ol className="steps">{i.steps.map((x, k) => <li key={k}><i aria-hidden="true">{k + 1}</i><span>{x}</span></li>)}</ol>
          <button className="btn gold" onClick={() => tellFriends(`${i.title}. You in?`)}>{Icon.share}Send it to someone</button>
          {i.event ? <button className="btn ghost" onClick={() => { const e = i.event!; close(); goTo(e.city, e.venueId, e.day, e.id, true); }}>See {i.event.title.length < 26 ? i.event.title : 'the event'}</button> : <button className="btn ghost" onClick={() => { close(); setView('map'); setTab('explore'); }}>Open the map</button>}
        </div></>); })()}
      {moment && <Moment m={moment} entries={entries} quiet={ghost} onClose={() => { const v = moment.stage === 'in' ? allVenues.find(x => x.name === moment.venue) : null; setMoment(null); if (v) { setView('map'); setKind('all'); setTab('explore'); setFocus(f => ({ lat: v.lat, lng: v.lng, n: (f?.n ?? 0) + 1 })); } }} onArrive={demo && !moment.when ? arrive : undefined} day={moment.when ? dayLong(moment.when) : ''} />}

      {sheet === 'drawing' && <Sheet title={`${month} drawing`} sub="Go out, check in, and you are in the running. The first drawing opens soon." onClose={close}>
        <div className="stat" style={{ gap: 10 }}>
          <span className="row" style={{ gap: 10, alignItems: 'baseline' }}><span className="serif" style={{ fontSize: 40, fontWeight: 600, lineHeight: 1 }}>{entries}</span><span style={{ fontSize: 15, fontWeight: 600 }}>of {MAX_ENTRIES} entries this month</span></span>
          <span className="pips" aria-hidden="true">{Array.from({ length: MAX_ENTRIES }, (_, i) => <span key={i} className={i < entries ? 'on' : ''} />)}</span>
        </div>
        <div className="col" style={{ gap: 12, fontSize: 15, lineHeight: 1.5 }}>
          <p><b>One check-in, one entry.</b> Checking in means you plan to go: today, tomorrow or any day ahead. The entry counts once FOMO confirms you got there.</p>
          <p><b>Invite a friend, get an entry.</b> Each person who joins through your link counts as one more.{invited > 0 ? ` You have ${invited} from invites this month.` : ''}</p>
          <p><b>Up to {MAX_ENTRIES} a month.</b> Entries reset on the first.</p>
          <p><b>Free to enter.</b> No purchase is ever needed. Prize and official rules will be posted here before the first drawing.</p>
        </div>
        <button className="btn" onClick={() => setSheet('invite')}>Invite friends</button>
        <button className="btn ghost" onClick={close}>Got it</button>
      </Sheet>}

      {sheet === 'invite' && <Sheet title="Invite friends" sub="Send your link. When someone joins through it, you get one entry in this month's drawing and they land in your friend requests." onClose={close}>
        <div className="stat" style={{ gap: 6 }}><span className="muted" style={{ fontSize: 12 }}>Your link</span><span style={{ fontSize: 15, fontWeight: 600, wordBreak: 'break-all' }}>{inviteUrl.replace(/^https?:\/\//, '')}</span></div>
        <div className="stat" style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}><span className="serif" style={{ fontSize: 34, fontWeight: 600, lineHeight: 1 }}>{invited}</span><span style={{ fontSize: 15, fontWeight: 600 }}>{invited === 1 ? 'friend joined' : 'friends joined'} this month</span></div>
        <button className="btn" onClick={shareInvite}>Share my link</button>
        <button className="btn ghost" onClick={async () => { tap(); try { await navigator.clipboard.writeText(inviteUrl); setNote('Invite link copied.'); } catch { setNote(inviteUrl); } }}>Copy link</button>
        <p className="muted" style={{ fontSize: 12, lineHeight: 1.5, textAlign: 'center' }}>An invite counts once the person creates their profile. Entries count toward the {MAX_ENTRIES} a month limit.</p>
      </Sheet>}

      {sheet === 'city' && <Sheet title="Where to?" sub="FOMO is live in Tampa Bay first: Tampa, St. Pete and Clearwater. More cities unlock soon." onClose={close}>
        <div className="card col" style={{ overflow: 'hidden', background: 'var(--card)' }}>
          {CITIES.filter(c => c.live).map(c => <button key={c.id} className="setting" onClick={() => { goCity(c.id); setOpen(null); close(); }}><span>{c.name}</span><span className="livetag">Live now</span></button>)}
        </div>
        <h2 className="h2" style={{ marginBottom: -8 }}>More cities</h2>
        <div className="card col soonlist" style={{ overflow: 'hidden', background: 'var(--card)' }}>
          {locked.map(c => <div key={c.id} className="setting soon" aria-disabled="true"><span className="row" style={{ gap: 10 }}><span className="lockic">{Icon.lock}</span>{c.name}</span><span style={{ fontSize: 11, fontWeight: 600, letterSpacing: '.04em', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>Coming soon</span></div>)}
        </div>
      </Sheet>}

      {sheet === 'date' && <Sheet title="Pick a date" sub={`See who is planning to go out in ${city.name.split(',')[0]}.`} onClose={close}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
          {Array.from({ length: 12 }, (_, i) => (
            <button key={i} className="daybtn" aria-pressed={later && day === i} onClick={() => { setDay(i); setLater(true); close(); }}>
              <span style={{ fontSize: 12 }}>{i === 0 ? 'Today' : dayOf(i).toLocaleDateString('en-US', { weekday: 'short' })}</span>
              <span className="serif" style={{ fontSize: 20, fontWeight: 600 }}>{dayOf(i).getDate()}</span>
            </button>
          ))}
        </div>
      </Sheet>}

      {sheet === 'add' && <Sheet title="Add a friend" sub="They get a request. Once they accept, you see where each other is going. Add them as a close friend to let them see when you are actually there." onClose={close}>
        <form className="col" style={{ gap: 12 }} onSubmit={async e => { e.preventDefault(); const t = addText.trim(); if (!t) return; tap(); if (L) { try { const p = await api.findProfile(t); if (!p) { setErr('Nobody has that username.'); return; } await api.requestFriend(p.id); setPending(x => [...x, `${p.display_name} (@${p.handle})`]); } catch (e2) { setErr(/duplicate/i.test(String(e2)) ? 'You already sent them a request.' : 'Could not send the request.'); return; } } else setPending(p => [...p, t]); setAddText(''); close(); }}>
          <label htmlFor="addf" className="h2">{L ? 'Their username' : 'Phone number or username'}</label>
          <input id="addf" className="field" value={addText} onChange={e => setAddText(e.target.value)} placeholder={L ? 'e.g. maya.r' : 'e.g. 813 555 0142'} autoComplete="off" />
          <button className="btn" type="submit" disabled={!addText.trim()}>Send request</button>
        </form>
      </Sheet>}

      {sheet && typeof sheet === 'object' && 'friend' in sheet && (() => {
        const f = friends.find(x => x.id === sheet.friend.id) ?? sheet.friend;
        const mine = iShare(f);
        return (<Sheet title={f.name} sub={`@${f.handle} · ${mine ? 'Close friend' : 'Friend'}`} onClose={close}>
          {f.spots && f.spots.length > 0 && <div className="col" style={{ gap: 8 }}><span className="h2">Favorite spots</span><div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>{f.spots.map(s => <span key={s} className="chip" style={{ display: 'flex', alignItems: 'center', height: 40, background: 'var(--card)', color: 'var(--text)' }}>{s}</span>)}</div></div>}
          {f.plan && <div className="stat"><span className="muted" style={{ fontSize: 12 }}>Shared plan</span><span style={{ fontSize: 16, fontWeight: 600 }}>{f.plan}</span></div>}
          <div className="stat"><span className="muted" style={{ fontSize: 13, lineHeight: 1.5 }}>{sees(f) ? (f.venueId && !f.plan ? `Tonight: ${name(f.venueId) || 'out'}` : 'Not out right now.') : `Not going anywhere yet. When ${f.name} checks in, you will see it here.`}</span></div>
          <button className={'btn' + (mine ? ' ghost' : '')} onClick={() => { tap(); if (L) run(() => api.setClose(f.id, !mine)); else setFriends(x => demo ? [...x.filter(q => q.id !== f.id), { ...f, myClose: !mine }] : x.map(q => q.id === f.id ? { ...q, myClose: !mine } : q)); }}>{mine ? 'Remove from close friends' : 'Add to close friends'}</button>
          <p className="muted" style={{ fontSize: 12, lineHeight: 1.5, textAlign: 'center' }}>{mine ? (f.close ? `You and ${f.name} see when the other gets somewhere.` : `${f.name} can see when you are there. You will see the same once they add you back.`) : (f.close ? `${f.name} lets you see when they are there. Add them back so they can see when you are.` : `${f.name} sees where you are going. Close friends also see when you are actually there.`)}</p>
          <div className="card col" style={{ overflow: 'hidden', background: 'var(--card)' }}>
            <button className="setting" onClick={() => removeFriend(f, false)}><span>Remove friend</span></button>
            <button className="setting" onClick={() => removeFriend(f, true)}><span>Block</span></button>
            <button className="setting" style={{ color: 'var(--danger)' }} onClick={() => { if (L) run(() => api.report(f.id)); removeFriend(f, true); setSheet('report-sent'); }}><span>Report and block</span></button>
          </div>
          <p className="muted" style={{ fontSize: 12, lineHeight: 1.5, textAlign: 'center' }}>They are not told if you remove, block or report them.</p>
        </Sheet>);
      })()}

      {sheet === 'my-profile' && (() => {
        const spots = favs.map(f => f.name);
        const myPlans = Object.keys(plans).filter(k => plans[k]).map(k => { const [id, d] = k.split('@'); return `${name(id)} · ${dayShort(Number(d))}`; });
        const hereName = hereAt ? name(hereAt) : '';
        return (<Sheet title={me.name || 'Your name'} sub={`${me.handle ? '@' + me.handle : 'No username yet'} · This is what ${profileVis === 'friends' ? 'your friends' : 'anyone on FOMO'} can see.`} onClose={close}>
          <div className="col" style={{ gap: 8 }}><span className="h2">Favorite spots</span>{spots.length ? <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>{spots.map(s => <span key={s} className="chip" style={{ display: 'flex', alignItems: 'center', height: 40, background: 'var(--card)', color: 'var(--text)' }}>{s}</span>)}</div> : <p className="muted" style={{ fontSize: 14 }}>Tap the heart on a bar or club to add it here.</p>}</div>
          <div className="stat"><span className="muted" style={{ fontSize: 12 }}>Plans · {ghost ? 'hidden by ghost mode' : 'all friends'}</span>{myPlans.length ? myPlans.map(p => <span key={p} style={{ fontSize: 16, fontWeight: 600 }}>{p}</span>) : <span className="muted" style={{ fontSize: 14 }}>No plans yet. Check in anywhere, for any day.</span>}</div>
          <div className="stat"><span className="muted" style={{ fontSize: 12 }}>Where you are tonight · {ghost ? 'hidden by ghost mode' : shareLive === 'close' ? 'close friends only' : 'all friends'}</span><span style={{ fontSize: 16, fontWeight: 600 }}>{ghost ? 'Nobody can see this' : hereName ? hereName : 'Not checked in'}</span></div>
        </Sheet>);
      })()}

      {sheet === 'edit-profile' && <Sheet title="Your profile" sub={profileVis === 'friends' ? 'Only your friends can see this.' : 'Anyone on FOMO can see this.'} onClose={close}>
        <form className="col" style={{ gap: 12 }} onSubmit={e => { e.preventDefault(); const n = { name: draft.name.trim().slice(0, 40), handle: draft.handle.trim().toLowerCase().replace(/[^a-z0-9._]/g, '').slice(0, 20) }; setMe(n); save('me', n); patchMe({ display_name: n.name || 'You', handle: n.handle || null }); close(); }}>
          <div className="row" style={{ gap: 16 }}>
            <Avatar initials={(draft.name || 'You').slice(0, 2).toUpperCase()} src={avatar || undefined} size={76} />
            <span className="col" style={{ gap: 6, alignItems: 'flex-start' }}>
              <label className="chip photo-pick">{avatar ? 'Change photo' : 'Add a photo'}<input type="file" accept="image/*" onChange={e => { pickPhoto(e.target.files?.[0]); e.target.value = ''; }} /></label>
              {avatar && <span className="row" style={{ gap: 14 }}><button type="button" className="citybtn" style={{ padding: '0 4px', height: 32 }} onClick={adjustPhoto}>Adjust</button><button type="button" className="citybtn" style={{ padding: '0 4px', height: 32 }} onClick={() => { setAvatar(''); save('avatar', ''); save('avatarSrc', ''); patchMe({ avatar: null }); }}>Remove</button></span>}
            </span>
          </div>
          <label htmlFor="pname" className="h2">Name</label>
          <input id="pname" className="field" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} autoComplete="off" />
          <label htmlFor="phandle" className="h2">Username</label>
          <input id="phandle" className="field" value={draft.handle} onChange={e => setDraft({ ...draft, handle: e.target.value })} autoComplete="off" autoCapitalize="none" />
          <button className="btn" type="submit">Save</button>
        </form>
      </Sheet>}

      {sheet === 'tickets' && venue?.tonight && <Sheet title="Tickets" sub={`${venue.tonight.title} at ${venue.name}. Tickets are sold by the event's ticket seller, not by FOMO.`} onClose={close}>
        <div className="stat" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <span className="col" style={{ gap: 2 }}><span className="muted" style={{ fontSize: 12 }}>Promo code (sample)</span><span className="serif" style={{ fontSize: 22, fontWeight: 600, letterSpacing: 1 }}>{SAMPLE_PROMO}</span></span>
          <button className="chip" style={{ background: 'var(--surface)', color: 'var(--text)' }} onClick={() => { try { navigator.clipboard?.writeText(SAMPLE_PROMO).catch(() => {}); } catch { /* not allowed here */ } tap(); }}>Copy</button>
        </div>
        <button className="btn" onClick={close}>Continue to ticket seller</button>
        <p className="muted" style={{ fontSize: 12, lineHeight: 1.5, textAlign: 'center' }}>The link tells the seller you came from FOMO. FOMO may earn a fee when you buy.</p>
      </Sheet>}

      {sheet === 'table' && venue && <Sheet title="Book a table" sub={`${venue.name} · ${today ? 'Tonight' : dayShort(day)}. Your request goes to the venue, and they confirm with you directly.`} onClose={close}>
        <div className="col" style={{ gap: 10 }}>
          <span className="h2">How many people</span>
          <div className="row" style={{ gap: 8 }}>{[2, 4, 6, 8, 10].map(n => <button key={n} className="daybtn" style={{ flex: 1, minHeight: 52 }} aria-pressed={party === n} onClick={() => setParty(n)}><span className="serif" style={{ fontSize: 18, fontWeight: 600 }}>{n === 10 ? '10+' : n}</span></button>)}</div>
        </div>
        <button className="btn" onClick={() => { tap(); if (L && venue) run(() => api.requestTable(venue.id, api.localDay(day), party)); setSheet('table-sent'); }}>Send request</button>
      </Sheet>}

      {sheet === 'table-sent' && <Sheet title="Request sent" sub="The venue will reach out to confirm your table. Nothing is charged through FOMO." onClose={close}><button className="btn" onClick={close}>Done</button></Sheet>}

      {sheet === 'report-sent' && <Sheet title="Report sent" sub="Thank you. They have been blocked and cannot see you or send you requests." onClose={close}><button className="btn" onClick={close}>Done</button></Sheet>}

      {sheet === 'blocked' && <Sheet title="Blocked people" sub={blocked.length ? 'Blocked people cannot see you or send you requests.' : 'You have not blocked anyone.'} onClose={() => setSheet('settings')}>
        {blocked.length > 0 && <div className="card col" style={{ overflow: 'hidden', background: 'var(--card)' }}>
          {blocked.map(f => <div key={f.id} className="setting"><span>{f.name}</span><button className="chip" style={{ height: 40 }} onClick={() => setBlocked(x => x.filter(q => q.id !== f.id))}>Unblock</button></div>)}
        </div>}
      </Sheet>}

      {sheet === 'nights' && <Sheet title="My nights" sub="Only you can see this. It stays on this phone." onClose={() => setSheet('settings')}>
        {nights.length === 0 ? <p className="muted" style={{ fontSize: 14 }}>Places you check in will show up here.</p> : <div className="card col" style={{ overflow: 'hidden', background: 'var(--card)' }}>{nights.map(n => <div key={n} className="setting"><span style={{ fontSize: 15 }}>{n}</span></div>)}</div>}
        {nights.length > 0 && <button className="btn ghost" onClick={() => { setNights([]); save('nights', []); }}>Clear history</button>}
      </Sheet>}

      {sheet === 'location' && <Sheet title="How FOMO uses location" onClose={() => setSheet('settings')}>
        <div className="col" style={{ gap: 14, fontSize: 15, lineHeight: 1.5 }}>
          <p><b>Only at venues.</b> Your location is used to notice when you get to a bar, club or event and when you leave. Nothing is shared at home or anywhere else.</p>
          {nat?.location === 'always'
            ? <p><b>With the app closed, too.</b> "Notice when I arrive" is on, so your phone tells FOMO when you reach a venue and when you leave it, without you opening the app. FOMO does not follow you in between.</p>
            : nat
              ? <p><b>With the app closed, if you choose.</b> Right now FOMO only knows you arrived while the app is open. Turn on "Notice when I arrive" in Settings and your phone tells FOMO when you reach a venue and when you leave, without opening the app. It does not follow you in between.</p>
              : <p><b>With the app closed, in the iPhone app.</b> In a browser FOMO only knows you arrived while it is open. The FOMO iPhone app can notice you arrive and leave a venue without being opened, if you turn on "Notice when I arrive". It does not follow you in between.</p>}
          <p><b>You stop showing by yourself.</b> You drop off the map when you leave, {hours === 0 ? 'when the venue closes' : `after ${hours} hours`}, or when you check in somewhere else.</p>
          <p><b>Never your exact spot.</b> Friends see the place you are going to, and close friends see when you are there. Everyone else sees a crowd level.</p>
          <p><b>Never sold.</b> Your location is not kept after a check-in ends and is never sold.</p>
        </div>
      </Sheet>}

      {sheet === 'delete' && <Sheet title={L ? 'Sign out or delete' : 'Delete your account?'} sub={L ? 'Signing out keeps your account. Deleting removes your profile, friends, plans, check-ins and drawing entries for good.' : 'This removes your profile, close friends, plans and history. It cannot be undone.'} onClose={() => setSheet('settings')}>
        {L && <button className="btn" onClick={() => deleteAccount(false)}>Sign out</button>}
        <button className="btn" style={{ background: 'var(--danger)', borderColor: 'var(--danger)', color: 'var(--surface)' }} onClick={() => deleteAccount(true)}>Delete my account</button>
        <button className="btn ghost" onClick={close}>Keep my account</button>
      </Sheet>}

      {err && <button className="toast" role="alert" onClick={() => setErr('')}>{err}</button>}
      {note && !err && <button className="toast ok" role="status" onClick={() => setNote('')}>{note}</button>}
      {crop && <PhotoCrop src={crop.src} start={crop.start} onSave={savePhoto} onCancel={() => setCrop(null)} />}
      {L && signedIn && hasProfile && loc === 'denied' && !locLater && <div className="gate" role="dialog" aria-modal="true" aria-label="Turn on location">
        <span className="gate-ic"><svg aria-hidden="true" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 21s-7-6.200-7-11.500a7 7 0 0 1 14 0C19 14.800 12 21 12 21z" /><circle cx="12" cy="9.500" r="2.500" /></svg></span>
        <h1 className="serif" style={{ fontSize: 30, fontWeight: 600, lineHeight: 1.15 }}>FOMO works best with location on</h1>
        <p className="muted" style={{ fontSize: 15, lineHeight: 1.55 }}>It is how FOMO knows you actually showed up. Without it you can still browse and check in, but you will not show as here and your check-ins cannot earn drawing entries.</p>
        <div className="stat col" style={{ gap: 8, textAlign: 'left', fontSize: 14, lineHeight: 1.5 }}>
          <p><b>Only at venues.</b> Nobody sees you at home, at work or on the way.</p>
          <p><b>Never your exact spot.</b> Friends see the place. Everyone else sees a crowd level.</p>
          <p><b>Never stored or sold.</b> Your position is checked against venue addresses and thrown away.</p>
        </div>
        <button className="btn" onClick={() => { setLoc('checking'); startLocation(); }}>Turn on location</button>
        <button className="btn ghost" onClick={() => { save('locLater', Date.now()); setLocLater(true); }}>Not now</button>
        <p className="muted" style={{ fontSize: 13, lineHeight: 1.5 }}>If the button does nothing, location was turned off for FOMO earlier. On iPhone: Settings → Privacy & Security → Location Services → FOMO (or Safari) → While Using.</p>
      </div>}
      {L && signedIn === false && <SignIn />}
      {L && signedIn && hasProfile === false && <Onboard onDone={refresh} />}
      {!L && !welcomed && (
        <div className="welcome">
          <h1 className="serif" style={{ fontSize: 64, fontWeight: 600, letterSpacing: -2, lineHeight: 1 }}>fomo</h1>
          <p style={{ fontSize: 20, lineHeight: 1.4 }}>See where the night is.</p>
          <div className="col" style={{ gap: 22, marginTop: 80 }}>
            {[['A live map of the crowd', 'Venues glow as they fill up, tonight or on any date you pick.'], ['Find your friends', 'See which friends are out and where, and meet them there.'], ['Private by design', 'Only your friends ever see your name. Everyone else sees a crowd.']].map(([t, d]) => <div key={t} className="col" style={{ gap: 4 }}><span style={{ fontSize: 16, fontWeight: 600 }}>{t}</span><span className="muted" style={{ fontSize: 14, lineHeight: 1.5 }}>{d}</span></div>)}
          </div>
          <div className="col" style={{ gap: 12, marginTop: 'auto' }}>
            <button className="btn" onClick={() => { save('welcomed', true); setWelcomed(true); }}>Continue</button>
            <p className="muted" style={{ fontSize: 12, textAlign: 'center' }}>For ages 18 and over.</p>
          </div>
        </div>
      )}
    </div>
  );
}
