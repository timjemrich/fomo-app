import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import MapView from './MapView';
import { Avatar, Icon, Meter } from './ui';
import * as api from './backend';
import { outline } from './area';
import { Onboard, SignIn } from './live';
import { CITIES, FRIENDS, REQUESTS, SAMPLE_PROMO, fetchRealVenues, goingLabel, levelFor, type EventItem, type FeedItem, type Friend, type Venue } from './data';

type Tab = 'explore' | 'plans' | 'friends' | 'you';
type Kind = 'all' | 'bar' | 'club' | 'event';
type SheetId = null | 'city' | 'date' | 'add' | 'location' | 'delete' | 'blocked' | 'nights' | 'report-sent' | 'edit-profile' | 'my-profile' | 'invite' | 'tickets' | 'table' | 'table-sent' | 'drawing' | { friend: Friend };
const KEYS = ['welcomed', 'ghost', 'theme', 'city', 'nights', 'checkout', 'me', 'profileVis', 'shareLive', 'avatar', 'seenFeed', 'invite'];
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

function Sheet({ title, sub, onClose, children }: { title: string; sub?: string; onClose: () => void; children: ReactNode }) {
  return (<>
    <div className="scrim" onClick={onClose} />
    <div className="sheet" role="dialog" aria-label={title}>
      <button className="handle" aria-label="Close" onClick={onClose} />
      <div className="col" style={{ gap: 6 }}><h1 className="serif" style={{ fontSize: 26, fontWeight: 600 }}>{title}</h1>{sub && <p className="muted" style={{ fontSize: 14, lineHeight: 1.5 }}>{sub}</p>}</div>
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
  const [hereAt, setHereAt] = useState<string | null>(null);            // venue I am checked in at
  const [plans, setPlans] = useState<Record<string, boolean>>({});      // "venueId@day" I said I am going to
  const [ghost, setGhost] = useState(() => load('ghost', false));
  // 0 = a check-in lasts until the venue closes (default). 2, 3 or 4 = it ends after that many hours.
  const [hours, setHours] = useState<number>(() => load('checkout', 0));
  const [nights, setNights] = useState<string[]>(() => load('nights', []));
  // With a live backend everything below starts empty and is filled from the database; otherwise it is sample data.
  const L = api.live;
  const [friends, setFriends] = useState<Friend[]>(L ? [] : FRIENDS);
  const [requests, setRequests] = useState<Friend[]>(L ? [] : REQUESTS);
  const [signedIn, setSignedIn] = useState<boolean | null>(L ? null : true);
  const [hasProfile, setHasProfile] = useState<boolean | null>(L ? null : true);
  const [liveVenues, setLiveVenues] = useState<Record<string, Venue[]>>({});
  const [err, setErr] = useState('');
  const [evCat, setEvCat] = useState('all');                             // which kind of event the Events list shows
  const [calMonth, setCalMonth] = useState(0);                          // months ahead of the current one shown on the calendar
  const [calDay, setCalDay] = useState(() => api.localDay());           // the day picked on the calendar
  const [liveNights, setLiveNights] = useState(0);
  const [liveInvites, setLiveInvites] = useState(0);                    // people who joined through my link this month
  const [avatar, setAvatar] = useState<string>(() => load('avatar', ''));
  const [feed, setFeed] = useState<FeedItem[]>([]);                     // activity from people who share with me
  const [unseen, setUnseen] = useState(0);                              // new activity since I last opened Friends
  const firstFeed = useRef(true);
  const [verified, setVerified] = useState(false);   // has my current check-in been confirmed at the venue?
  const [note, setNote] = useState('');
  const [nightDays, setNightDays] = useState<string[]>(() => load('entries', []));   // sample mode: "day|venue" I checked in at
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
  const sees = (f: Friend) => f.close || !!f.shareLive; // can I see where this friend is tonight? (they marked me close, or share with all friends)
  const iShare = (f: Friend) => f.myClose ?? f.close;   // have I marked them close, so they can see me?
  const city = CITIES.find(c => c.id === cityId && c.live) ?? CITIES[0];
  const [real, setReal] = useState<Record<string, Venue[]>>({});
  useEffect(() => { let on = true; if (!real[city.id]) fetchRealVenues(city).then(v => { if (on && v.length) setReal(r => ({ ...r, [city.id]: v })); }); return () => { on = false; }; }, [city.id]);

  // Light mode only for now. The dark palette is kept in theme.css so it can be switched back on later.
  const dark = false;
  useEffect(() => { document.documentElement.dataset.theme = 'light'; }, []);

  // My own check-in and plans count toward the crowd, with or without ghost mode.
  const cityAll = useMemo<Venue[]>(() => {
    // Live: levels and counts come from the database as they are. Sample: my own check-in and plans are added locally.
    if (L) return liveVenues[`${city.id}@${day}`] ?? [];
    return [...city.venues, ...(real[city.id] ?? [])].map(v => ({
      ...v, tonight: day === 0 ? v.tonight : undefined, hereNow: v.hereNow + (hereAt === v.id ? 1 : 0),
      goingTonight: Math.round(v.goingTonight * dayFactor(day, v.id)) + (plans[`${v.id}@${day}`] ? 1 : 0),
    }));
  }, [hereAt, plans, city, day, real, liveVenues]);
  // Upcoming events: from the database when live; in the sample data, tonight's parties.
  const events = useMemo<EventItem[]>(() => L ? (liveEvents[city.id] ?? []) : city.venues.filter(v => v.tonight).map(v => ({ id: v.id, venueId: v.id, venue: v.name, city: city.id, title: v.tonight!.title, lineup: v.tonight!.lineup, day: api.localDay(0), time: v.tonight!.time, category: 'party', featured: v.tonight!.featured })), [liveEvents, city]);
  // On the map, the Events filter shows every place with something coming up, labelled with the date of its next event.
  const eventInfo = useMemo(() => { const m: Record<string, string> = {}; const t = api.localDay(); for (const e of events) if (e.day >= t && !m[e.venueId]) m[e.venueId] = e.day === t ? 'Today' : new Date(e.day + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); return m; }, [events]);
  const venues = useMemo<Venue[]>(() => cityAll.filter(v => kind === 'all' || (kind === 'event' ? !!eventInfo[v.id] || !!v.tonight : kind === 'club' ? v.type === 'club' || v.type === 'afters' : v.type === kind)), [cityAll, kind, eventInfo]);
  const found = useMemo(() => { const t = q.trim().toLowerCase(); return t ? cityAll.filter(v => v.name.toLowerCase().includes(t)).sort((a, b) => Number(b.name.toLowerCase().startsWith(t)) - Number(a.name.toLowerCase().startsWith(t)) || a.name.localeCompare(b.name)).slice(0, 40) : []; }, [q, cityAll]);
  const offsetOf = (iso: string) => Math.round((new Date(iso + 'T00:00:00').getTime() - new Date(api.localDay() + 'T00:00:00').getTime()) / 864e5);
  const goTo = (cityOf: string, venueId: string, iso: string) => { const o = Math.max(0, offsetOf(iso)); const dest = CITIES.find(c => c.id === cityOf); if (dest && !dest.live) { setNote(`${dest.name.split(',')[0]} is coming soon.`); return; } if (dest && cityOf !== city.id) goCity(cityOf); setDay(o); setLater(o > 0); setTab('explore'); setQ(''); setOpen(venueId); };
  // My calendar: everything I said I am going to, soonest first.
  const myPlans = useMemo(() => L ? planList : Object.keys(plans).filter(k => plans[k]).map(k => { const [id, o] = k.split('@'); const c = CITIES.find(x => x.venues.some(v => v.id === id)); return { venue_id: id, day: api.localDay(Number(o)), name: c?.venues.find(v => v.id === id)?.name ?? '', city: c?.id ?? '' }; }).sort((a, b) => a.day.localeCompare(b.day)), [planList, plans]);
  const MAX_ENTRIES = 30;
  const month = new Date().toLocaleDateString('en-US', { month: 'long' });
  const invited = L ? liveInvites : 0;
  const entries = Math.min(MAX_ENTRIES, L ? liveNights + liveInvites : nightDays.filter(d => d.slice(0, 7) === api.localDay().slice(0, 7)).length);
  const count = (v: Venue) => later ? v.goingTonight : v.hereNow;
  const today = day === 0;
  // Friends' live spots only apply to today; other dates show who has a plan for that date (none in the sample data).
  const friendsAt = (id: string) => today ? friends.filter(f => f.venueId === id && sees(f)) : [];
  const sorted = useMemo(() => [...venues].sort((a, b) => sort === 'nearest' ? a.miles - b.miles : sort === 'friends' ? friendsAt(b.id).length - friendsAt(a.id).length || count(b) - count(a) : count(b) - count(a)), [venues, sort, later, friends, day]);
  const allVenues = L ? Object.values(liveVenues).flat() : CITIES.flatMap(c => c.venues);
  const goCity = (id: string) => { if (!CITIES.some(c => c.id === id && c.live)) return; setCityId(id); save('city', id); };
  const out = today ? friends.filter(f => f.venueId && sees(f) && (L ? venues : city.venues).some(v => v.id === f.venueId)) : [];
  const topSpot = [...venues].sort((x, y) => friendsAt(y.id).length - friendsAt(x.id).length)[0];
  const friendsOnMap = useMemo(() => { const m: Record<string, { i: string; a?: string }[]> = {}; out.forEach(f => { (m[f.venueId!] ??= []).push({ i: f.initials, a: f.avatar }); }); return m; }, [friends, city, day, venues]);
  const locked = useMemo(() => CITIES.filter(c => !c.live), []);
  // The open part of the map follows where the bars and clubs actually are (places that only host events do not stretch it).
  const spots = cityAll.filter(v => v.type !== 'event');
  const area = useMemo(() => outline(spots), [city.id, spots.length]);
  const venue = cityAll.find(v => v.id === open) ?? null;
  const name = (id?: string) => allVenues.find(v => v.id === id)?.name ?? '';
  const KINDS = [['all', 'All'], ['bar', 'Bars'], ['club', 'Clubs'], ['event', 'Events']] as const;
  const SORTS = { busiest: 'Busiest', nearest: 'Nearest', friends: 'Friends there' } as const;
  const close = () => setSheet(null);
  // ---- Live backend sync ----
  const miles = (v: { lat: number; lng: number }) => { const dy = (v.lat - city.lat) * 69, dx = (v.lng - city.lng) * 69 * Math.cos(city.lat * Math.PI / 180); return Math.round(Math.hypot(dx, dy) * 10) / 10; };
  const STEP = { Quiet: 0, Lively: 10, Busy: 30, Packed: 70 } as const; // the database only gives a level, never a small number
  const refresh = async () => {
    if (!L || !signedIn) return;
    try {
      const prof = await api.loadMe();
      if (!prof && !(await api.accountExists())) { await api.signOut(); return; } // stale sign-in from a removed account: back to the sign-in screen
      setHasProfile(!!prof);
      if (!prof) return;
      setMe({ name: prof.display_name, handle: prof.handle ?? '' }); setAvatar(prof.avatar ?? ''); setGhost(prof.ghost); setShareLive(prof.share_live); setProfileVis(prof.is_public ? 'public' : 'friends'); setHours(prof.checkout_mode === 'close' ? 0 : prof.checkin_hours);
      // Joined through someone's link: credit them once, now that the profile exists.
      const inv = load('invite', ''); if (inv) { save('invite', ''); try { await api.claimInvite(inv); } catch { /* the link was not valid; nothing to credit */ } }
      const dayIso = api.localDay(day);
      const [vs, fl, rq, here, pl, ev, nm, iv] = await Promise.all([api.loadCity(city.id, dayIso), api.listFriends(dayIso), api.incomingRequests(), api.myCheckin(), api.myPlans(), api.loadEvents(city.id), api.entriesThisMonth(), api.invitesThisMonth()]);
      const fr = fl.friends;
      setLiveNights(nm); setLiveInvites(iv); noticeFeed(fl.feed);
      setLiveEvents(m => ({ ...m, [city.id]: ev })); setPlanList(pl);
      setLiveVenues(m => ({ ...m, [`${city.id}@${day}`]: vs.map(v => ({ ...v, miles: miles(v), hereNow: STEP[v.level], goingTonight: v.going ?? 0, tonight: v.tonight })) }));
      setFriends(fr); setRequests(rq); setHereAt(here?.venueId ?? null); setVerified(!!here?.verified);
      if (here && !here.verified) arrive(false);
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
      if (!firstFeed.current) { const x = fresh[0]; setNote(fresh.length > 1 ? `${fresh.length} updates from your close friends` : x.status === 'here' ? `${x.name} just checked in at ${x.venue}` : `${x.name} is going to ${x.venue} ${x.day === t ? 'tonight' : 'on ' + new Date(x.day + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}`); }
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

  // The phone's position, read once. Used only to confirm a check-in at its venue, never stored.
  // ask = false reads it only if location is already allowed, so the app never nags with a permission prompt on its own.
  const position = async (ask: boolean): Promise<{ lat: number; lng: number } | null> => {
    if (!navigator.geolocation) return null;
    if (!ask) { try { const st = await navigator.permissions?.query({ name: 'geolocation' as PermissionName }); if (st?.state !== 'granted') return null; } catch { return null; } }
    return new Promise(done => navigator.geolocation.getCurrentPosition(p => done({ lat: p.coords.latitude, lng: p.coords.longitude }), () => done(null), { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 }));
  };
  // When I have checked in ahead, confirm it once I am actually there.
  const arriving = useRef(false);
  const arrive = async (ask: boolean) => {
    if (arriving.current) return; arriving.current = true;
    try { const at = await position(ask); if (at && await api.verifyCheckin(at)) { setVerified(true); setLiveNights(await api.entriesThisMonth()); setNote("You made it. Entry counted."); } else if (ask) setNote(at ? 'Not there yet. Your entry counts once you arrive.' : 'Turn on location so FOMO can confirm you made it.'); }
    catch { /* try again on the next refresh */ }
    arriving.current = false;
  };
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(''), 6000); return () => clearTimeout(t); }, [note]);
  const checkIn = (v: Venue) => {
    tap();
    if (L) {
      if (hereAt === v.id) { run(() => api.leave()); return; }
      (async () => {
        try {
          const at = await position(true);
          const ok = await api.checkIn(v.id, at ?? undefined); await refresh();
          setNote(ok ? `You're at ${v.name}. Entry counted.` : `Checked in at ${v.name}. Open FOMO when you get there and your entry will count.`);
        } catch (e) { setErr(e instanceof Error ? e.message : 'That did not go through. Try again.'); }
      })();
    }
    else if (hereAt === v.id) { setHereAt(null); return; }
    if (!L) { setHereAt(v.id); setNightDays(d => { const t = api.localDay() + '|' + v.id; const next = d.includes(t) ? d : [...d, t]; save('entries', next); return next; }); }
    const line = `${v.name} · ${city.name} · ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
    setNights(n => { const next = [line, ...n.filter(x => x !== line)].slice(0, 30); save('nights', next); return next; });
  };
  const removeFriend = (f: Friend, block: boolean) => { if (L) run(() => block ? api.block(f.id) : api.removeFriend(f.id)); else setFriends(x => x.filter(q => q.id !== f.id)); if (block) setBlocked(x => [...x, f]); close(); };
  const patchMe = (p: Parameters<typeof api.saveMe>[0]) => { if (L) run(() => api.saveMe(p)); };
  // A profile photo is cropped to a small square on the phone before it is saved, so the original never leaves the device.
  const pickPhoto = (file?: File | null) => {
    if (!file) return;
    const url = URL.createObjectURL(file); const img = new Image();
    img.onload = () => {
      const size = 160, c = document.createElement('canvas'); c.width = c.height = size; const k = Math.min(img.width, img.height);
      c.getContext('2d')!.drawImage(img, (img.width - k) / 2, (img.height - k) / 2, k, k, 0, 0, size, size); URL.revokeObjectURL(url);
      const data = c.toDataURL('image/jpeg', 0.82); setAvatar(data); save('avatar', data); patchMe({ avatar: data });
    };
    img.onerror = () => { URL.revokeObjectURL(url); setErr('That photo could not be read. Try another one.'); };
    img.src = url;
  };
  const inviteUrl = `${SITE}/${me.handle ? '?invite=' + encodeURIComponent(me.handle) : ''}`;
  const shareInvite = async () => {
    tap(); const text = 'Come find me on FOMO. See where everyone is going tonight.';
    try { if (navigator.share) { await navigator.share({ title: 'FOMO', text, url: inviteUrl }); return; } } catch { return; /* closed the share sheet */ }
    try { await navigator.clipboard.writeText(inviteUrl); setNote('Invite link copied.'); } catch { setNote(inviteUrl); }
  };
  const deleteAccount = async (erase = false) => { if (L) { try { if (erase) await api.deleteMe(); await api.signOut(); } catch (e) { if (erase) { setErr(e instanceof Error ? e.message : 'Could not delete the account. Try again.'); return; } } } KEYS.forEach(k => { try { localStorage.removeItem(k); } catch { /* ignore */ } }); window.location.reload(); };

  return (
    <div className="app">
      {tab === 'explore' && (
        <div className="explore">
          <MapView venues={venues} later={later} dark={dark} onPick={setOpen} friendsAt={friendsOnMap} city={city} eventInfo={kind === 'event' ? eventInfo : undefined} locked={locked} onLocked={n => setNote(`${n} is coming soon.`)} area={area} />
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
                <button key={e.id} className={'card vrow' + (e.featured ? ' featured' : '')} onClick={() => goTo(e.city, e.venueId, e.day)}>
                  <span className="row" style={{ gap: 8 }}><span className="tag">{CATS[e.category] ?? 'Event'}</span>{e.featured && <span className="tag">Featured</span>}<span className="muted" style={{ fontSize: 13, marginLeft: 'auto' }}>{dayShort(Math.max(0, offsetOf(e.day)))} · {e.time}</span></span>
                  <span className="serif" style={{ fontSize: 18, fontWeight: 600 }}>{e.title}</span>
                  <span className="muted" style={{ fontSize: 13 }}>{[e.venue, ...e.lineup].join(' · ')}</span>
                </button>
              ))}
            </div>
          ) : view === 'list' ? (
            <div className="list">
              <button className="sortline" onClick={() => setSort(s => s === 'busiest' ? 'nearest' : s === 'nearest' ? 'friends' : 'busiest')}>Sorted by <b>{SORTS[sort]}</b> · change</button>
              {sorted.filter(v => v.tonight?.featured).map(v => (
                <button key={'f' + v.id} className="card vrow featured" onClick={() => setOpen(v.id)}>
                  <span className="tag">Featured</span>
                  <span className="serif" style={{ fontSize: 18, fontWeight: 600 }}>{v.tonight!.title}</span>
                  <span className="muted" style={{ fontSize: 13 }}>{v.name} · {v.tonight!.lineup.join(' · ')} · {v.tonight!.time}</span>
                </button>
              ))}
              {sorted.length === 0 && <p className="muted" style={{ fontSize: 14, padding: 16 }}>Nothing of this kind here yet.</p>}
              {sorted.length > 120 && <p className="muted" style={{ fontSize: 13, padding: '0 4px' }}>Showing the top 120 of {sorted.length}. Search by name to find any spot.</p>}
              {sorted.slice(0, 120).map(v => {
                const level = levelFor(count(v)); const fs = friendsAt(v.id);
                return (
                  <button key={v.id} className="card vrow" onClick={() => setOpen(v.id)}>
                    <span className="row" style={{ justifyContent: 'space-between' }}>
                      <span className="col grow" style={{ gap: 3 }}><span className="serif" style={{ fontSize: 18, fontWeight: 600 }}>{v.name}</span><span className="muted" style={{ fontSize: 13 }}>{v.kind} · {v.miles} mi{v.late ? ' · Open late' : ''}</span>{v.tonight && <span style={{ fontSize: 13, fontWeight: 500 }}>{v.tonight.title} · {v.tonight.lineup[0]}{v.tonight.lineup.length > 1 ? ` +${v.tonight.lineup.length - 1}` : ''}</span>}</span>
                      <span className="col" style={{ alignItems: 'flex-end', gap: 7 }}><span style={{ fontSize: 14, fontWeight: 600, color: level === 'Quiet' ? 'var(--muted)' : 'var(--crowd)' }}>{later ? goingLabel(count(v)) : level}</span><Meter level={level} width={84} /></span>
                    </span>
                    {fs.length > 0 && <span className="row" style={{ gap: 8, fontSize: 13, fontWeight: 500, color: 'var(--friend)' }}><span className="row" style={{ gap: 0 }}>{fs.map((f, i) => <Avatar key={f.id} initials={f.initials} src={f.avatar} size={32} overlap={i > 0} />)}</span>{fs.map(f => f.name).join(' and ')} {fs.every(f => f.status === 'here') ? (fs.length > 1 ? 'are here' : 'is here') : fs[0].goingAt ? `going at ${fs[0].goingAt}` : (fs.length > 1 ? 'are going' : 'is going')}</span>}
                  </button>
                );
              })}
            </div>
          ) : null}
          {!q.trim() && view === 'map' && <button className={'balance' + (out.length > 0 && topSpot ? ' up' : '')} onClick={() => setSheet('drawing')} aria-label={`${entries} entries in the ${month} drawing`}><svg aria-hidden="true" width="44" height="30" viewBox="0 0 44 30" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"><path d="M5 2h34a3 3 0 0 1 3 3v5.500a4.500 4.500 0 0 0 0 9V25a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3v-5.500a4.500 4.500 0 0 0 0-9V5a3 3 0 0 1 3-3z" /></svg><b>{entries}</b></button>}
          {!q.trim() && view === 'map' && out.length > 0 && topSpot && (
            <button className="card friends-card" onClick={() => setTab('friends')}>
              <span className="row" style={{ gap: 0 }}>{out.slice(0, 3).map((f, i) => <Avatar key={f.id} initials={f.initials} src={f.avatar} overlap={i > 0} />)}</span>
              <span className="col grow" style={{ gap: 2 }}><span style={{ fontSize: 15, fontWeight: 600 }}>{out.length} close friend{out.length > 1 ? 's are' : ' is'} out</span><span style={{ fontSize: 13, fontWeight: 500, color: 'var(--friend)' }}>{friendsAt(topSpot.id).length} at {topSpot.name}</span></span>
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
            const dayPlans = myPlans.filter(p => p.day === calDay); const dayEvents = events.filter(e => e.day === calDay && !dayPlans.some(p => p.venue_id === e.venueId));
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
                {dayPlans.length === 0 && dayEvents.length === 0 && <p className="muted" style={{ fontSize: 14, lineHeight: 1.5 }}>Nothing on this day yet. Pick a spot on the map and tap "I'm going".</p>}
                {dayPlans.map(p => { const e = events.find(x => x.venueId === p.venue_id && x.day === calDay); return (
                  <button key={'p' + p.venue_id} className="card vrow going" onClick={() => goTo(p.city, p.venue_id, calDay)}>
                    <span className="row" style={{ gap: 8 }}><span className="tag on">Going</span>{e && <span className="muted" style={{ fontSize: 13, marginLeft: 'auto' }}>{e.time}</span>}</span>
                    <span className="serif" style={{ fontSize: 18, fontWeight: 600 }}>{e ? e.title : p.name}</span>
                    <span className="muted" style={{ fontSize: 13 }}>{e ? [p.name, ...e.lineup].join(' · ') : 'You said you are going'}</span>
                  </button>); })}
                {dayEvents.map(e => (
                  <button key={'e' + e.id} className="card vrow" onClick={() => goTo(e.city, e.venueId, e.day)}>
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
                {tonight.length === 0 && <p className="muted" style={{ fontSize: 14, lineHeight: 1.5 }}>{friends.some(sees) ? 'Nobody is out yet.' : 'When a friend adds you as a close friend, you will see where they are going here.'}</p>}
                {tonight.map((r, i) => line(r, 't' + i, r.here ? 'Here now' : r.at ? `Going at ${r.at}` : 'Going tonight', r.venue))}
              </section>
              {ahead.length > 0 && <section className="col" style={{ gap: 8 }}>
                <h2 className="h2">Coming up</h2>
                {ahead.map((r, i) => line(r, 'a' + i, 'Going', r.plan ? r.plan : `${r.venue} · ${dayName(r.day)}`))}
              </section>}
            </>);
          })()}
          {requests.map(r => (
            <section key={r.id} className="card col" style={{ gap: 12, padding: 16 }}>
              <h2 className="h2">Friend request</h2>
              <div className="row"><Avatar initials={r.initials} src={r.avatar} size={44} /><span className="col grow" style={{ gap: 2 }}><span style={{ fontSize: 16, fontWeight: 500 }}>{r.name}</span><span className="muted" style={{ fontSize: 13 }}>@{r.handle}</span></span></div>
              <div className="row" style={{ gap: 10 }}>
                <button className="btn" style={{ height: 46 }} onClick={() => { tap(); if (L) run(() => api.acceptFriend(r.id)); else { setFriends(x => [...x, r]); setRequests(x => x.filter(q => q.id !== r.id)); } }}>Accept</button>
                <button className="btn ghost" style={{ height: 46 }} onClick={() => { if (L) run(() => api.declineFriend(r.id)); else setRequests(x => x.filter(q => q.id !== r.id)); }}>Decline</button>
              </div>
              <p className="muted" style={{ fontSize: 12, lineHeight: 1.5 }}>Friends see your profile. Only the people you add as close friends see where you are and where you are going.</p>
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
          <h1 className="h1">You</h1>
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
          <button className="btn ghost" onClick={() => setSheet('my-profile')}>See my profile as friends see it</button>
          <section className="card col" style={{ gap: 12, padding: 18 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <label htmlFor="ghost" style={{ fontSize: 18, fontWeight: 600 }}>Ghost mode</label>
              <button id="ghost" className="switch" role="switch" aria-checked={ghost} onClick={() => { tap(); setGhost(g => { save('ghost', !g); patchMe({ ghost: !g }); return !g; }); }}><span aria-hidden="true" /></button>
            </div>
            <p className="muted" style={{ fontSize: 14, lineHeight: 1.5 }}>{ghost ? 'On. Nobody sees your name, close friends included. You still count toward the crowd.' : (shareLive === 'close' ? 'Off. The people you added as close friends see where you are and where you are going.' : 'Off. All your friends see where you are and where you are going.') + ' Everyone else only sees the crowd.'}</p>
          </section>
          <section className="card col" style={{ overflow: 'hidden' }}>
            <button className="setting" onClick={() => setShareLive(v => { const n = v === 'close' ? 'friends' : 'close'; save('shareLive', n); patchMe({ share_live: n }); return n; })}><span className="col" style={{ gap: 2 }}><span>Who sees where I am</span><span className="muted" style={{ fontSize: 12, fontWeight: 400 }}>Your check-ins and the plans you make</span></span><span className="muted" style={{ fontSize: 14 }}>{ghost ? 'Nobody' : shareLive === 'close' ? 'Close friends' : 'All friends'}</span></button>
            <button className="setting" onClick={() => setProfileVis(v => { const n = v === 'friends' ? 'public' : 'friends'; save('profileVis', n); patchMe({ is_public: n === 'public' }); return n; })}><span className="col" style={{ gap: 2 }}><span>Who sees my profile</span><span className="muted" style={{ fontSize: 12, fontWeight: 400 }}>Name, photo and favorite spots</span></span><span className="muted" style={{ fontSize: 14 }}>{profileVis === 'friends' ? 'Friends' : 'Everyone'}</span></button>
            <button className="setting" onClick={() => setHours(h => { const n = h === 0 ? 2 : h === 2 ? 3 : h === 3 ? 4 : 0; save('checkout', n); patchMe(n === 0 ? { checkout_mode: 'close' } : { checkout_mode: 'hours', checkin_hours: n }); return n; })}><span className="col" style={{ gap: 2 }}><span>Check-ins end</span><span className="muted" style={{ fontSize: 12, fontWeight: 400 }}>When you stop showing at a venue</span></span><span className="muted" style={{ fontSize: 14 }}>{hours === 0 ? 'When it closes' : `After ${hours} hours`}</span></button>
            <button className="setting" onClick={() => setSheet('nights')}><span>My nights</span><span className="muted" style={{ fontSize: 14 }}>Private</span></button>
            <button className="setting" onClick={() => setSheet('blocked')}><span>Blocked people</span><span className="muted" style={{ fontSize: 14 }}>{blocked.length || ''}</span></button>
          </section>
          <section className="card col" style={{ overflow: 'hidden' }}>
            <button className="setting" onClick={() => setSheet('location')}><span>How FOMO uses location</span></button>
            <button className="setting" style={{ color: 'var(--danger)' }} onClick={() => setSheet('delete')}><span>{L ? 'Sign out or delete account' : 'Delete account'}</span></button>
          </section>
        </div>
      )}

      <nav className="tabbar" aria-label="Main">
        {([['explore', 'Explore', Icon.map], ['plans', 'Calendar', Icon.plans], ['friends', 'Friends', Icon.friends], ['you', 'You', Icon.you]] as const).map(([id, label, icon]) => (
          <button key={id} className="tab" aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}><span className="tabic">{icon}{id === 'friends' && unseen > 0 && <i aria-label={`${unseen} new`} />}</span>{label}</button>
        ))}
      </nav>

      {venue && (() => {
        const level = levelFor(venue.hereNow); const fs = friendsAt(venue.id); const here = hereAt === venue.id; const key = `${venue.id}@${day}`; const going = !!plans[key];
        return (<>
          <div className="scrim" onClick={() => setOpen(null)} />
          <div className="sheet" role="dialog" aria-label={venue.name}>
            <button className="handle" aria-label="Close" onClick={() => setOpen(null)} />
            <div className="col" style={{ gap: 6 }}><h1 className="serif" style={{ fontSize: 30, fontWeight: 600, letterSpacing: -0.4 }}>{venue.name}</h1><p className="muted" style={{ fontSize: 14 }}>{venue.kind} · {venue.miles} mi away{venue.closes !== 'late' && ` · Open until ${venue.closes}`}</p>{venue.late && <span className="tag late">Open late</span>}</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div className="stat"><span className="muted" style={{ fontSize: 12 }}>Right now</span><span style={{ fontSize: 20, fontWeight: 600, color: level === 'Quiet' ? 'var(--muted)' : 'var(--crowd)' }}>{level}</span><Meter level={level} /></div>
              <div className="stat"><span className="muted" style={{ fontSize: 12 }}>{today ? 'Later tonight' : dayShort(day)}</span><span style={{ fontSize: 20, fontWeight: 600 }}>{goingLabel(venue.goingTonight)}</span><span className="muted" style={{ fontSize: 12 }}>{venue.closes !== 'late' ? `Open until ${venue.closes}` : 'Plans made so far'}</span></div>
            </div>
            {(() => { const up = events.filter(e => e.venueId === venue.id && e.day !== api.localDay(day)).slice(0, 4); return up.length > 0 && (
              <div className="col" style={{ gap: 8 }}>
                <h2 className="h2">Coming up here</h2>
                {up.map(e => <button key={e.id} className="card vrow" style={{ background: 'var(--card)' }} onClick={() => goTo(e.city, e.venueId, e.day)}>
                  <span className="row" style={{ gap: 8 }}><span className="tag">{CATS[e.category] ?? 'Event'}</span><span className="muted" style={{ fontSize: 13, marginLeft: 'auto' }}>{dayShort(Math.max(0, offsetOf(e.day)))} · {e.time}</span></span>
                  <span style={{ fontSize: 16, fontWeight: 600 }}>{e.title}</span>
                </button>)}
              </div>); })()}
            {venue.tonight && <div className="stat" style={{ gap: 6 }}>
              <span className="muted" style={{ fontSize: 12 }}>{today ? 'Tonight' : dayShort(day)} · {venue.tonight.time}</span>
              <span className="serif" style={{ fontSize: 20, fontWeight: 600 }}>{venue.tonight.title}</span>
              <span style={{ fontSize: 14, lineHeight: 1.5 }}>{venue.tonight.lineup.join(' · ')}</span>
              {venue.tonight.featured && <span className="tag" style={{ marginTop: 2 }}>Featured</span>}
              {(venue.tonight.tickets || venue.tables) && <div className="row" style={{ gap: 8, marginTop: 6 }}>
                {venue.tonight.tickets && <button className="btn small" onClick={() => setSheet('tickets')}>Get tickets</button>}
                {venue.tables && <button className="btn small ghost" onClick={() => setSheet('table')}>Book a table</button>}
              </div>}
            </div>}
            {!today && <div className="stat"><span className="muted" style={{ fontSize: 13 }}>The lineup for this date has not been announced yet.</span></div>}
            {fs.length > 0 && <div className="col" style={{ gap: 12 }}>
              <h2 style={{ fontSize: 13, fontWeight: 600, color: 'var(--friend)' }}>Close friends here</h2>
              {fs.map(f => <div key={f.id} className="row"><Avatar initials={f.initials} src={f.avatar} size={40} /><span className="grow" style={{ fontSize: 15, fontWeight: 500 }}>{f.name}</span><span className="muted" style={{ fontSize: 13 }}>{f.status === 'here' ? 'Here now' : f.goingAt ? `Going at ${f.goingAt}` : 'Going'}</span></div>)}
            </div>}
            <div className="col" style={{ gap: 10 }}>
              {today && <button className={'btn' + (here ? ' on' : '')} aria-pressed={here} onClick={() => checkIn(venue)}>{here ? `${L && !verified ? 'Checked in' : "You're here"} · ${hours === 0 ? (venue.closes !== 'late' ? `until it closes at ${venue.closes}` : 'until it closes') : `for ${hours} hours`} · tap to leave` : 'Check in'}</button>}
              {today && here && L && !verified && <button className="btn ghost" onClick={() => arrive(true)}>I'm here now · count my entry</button>}
              <button className={'btn' + (today ? ' ghost' : going ? ' on' : '')} aria-pressed={going} onClick={() => { tap(); if (L) run(() => api.setPlan(venue.id, api.localDay(day), !going)); else setPlans(p => ({ ...p, [key]: !going })); }}>{going ? `You're going ${dayLong(day)} · tap to cancel` : today ? "I'm going later" : `I'm going ${dayLong(day)}`}</button>
              <p className="muted" style={{ fontSize: 12, lineHeight: 1.5, textAlign: 'center' }}>{ghost ? 'Ghost mode is on. Nobody sees your name; you only add to the crowd.' : 'The people you added as close friends see your name. Everyone else only sees the crowd.'}</p>
            </div>
          </div>
        </>);
      })()}

      {sheet === 'drawing' && <Sheet title={`${month} drawing`} sub="Go out, check in, and you are in the running. The first drawing opens soon." onClose={close}>
        <div className="stat" style={{ gap: 10 }}>
          <span className="row" style={{ gap: 10, alignItems: 'baseline' }}><span className="serif" style={{ fontSize: 40, fontWeight: 600, lineHeight: 1 }}>{entries}</span><span style={{ fontSize: 15, fontWeight: 600 }}>of {MAX_ENTRIES} entries this month</span></span>
          <span className="pips" aria-hidden="true">{Array.from({ length: MAX_ENTRIES }, (_, i) => <span key={i} className={i < entries ? 'on' : ''} />)}</span>
        </div>
        <div className="col" style={{ gap: 12, fontSize: 15, lineHeight: 1.5 }}>
          <p><b>One check-in, one entry.</b> Check in whenever you like, even on the way. The entry counts once FOMO confirms you got there.</p>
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

      {sheet === 'add' && <Sheet title="Add a friend" sub="They get a request. Once they accept, you can see each other's profiles. Add them as a close friend to let them see where you are going." onClose={close}>
        <form className="col" style={{ gap: 12 }} onSubmit={async e => { e.preventDefault(); const t = addText.trim(); if (!t) return; tap(); if (L) { try { const p = await api.findProfile(t); if (!p) { setErr('Nobody has that username.'); return; } await api.requestFriend(p.id); setPending(x => [...x, `${p.display_name} (@${p.handle})`]); } catch (e2) { setErr(/duplicate/i.test(String(e2)) ? 'You already sent them a request.' : 'Could not send the request.'); return; } } else setPending(p => [...p, t]); setAddText(''); close(); }}>
          <label htmlFor="addf" className="h2">{L ? 'Their username' : 'Phone number or username'}</label>
          <input id="addf" className="field" value={addText} onChange={e => setAddText(e.target.value)} placeholder={L ? 'e.g. maya.r' : 'e.g. 813 555 0142'} autoComplete="off" />
          <button className="btn" type="submit" disabled={!addText.trim()}>Send request</button>
        </form>
      </Sheet>}

      {sheet && typeof sheet === 'object' && (() => {
        const f = friends.find(x => x.id === sheet.friend.id) ?? sheet.friend;
        const mine = iShare(f);
        return (<Sheet title={f.name} sub={`@${f.handle} · ${mine ? 'Close friend' : 'Friend'}`} onClose={close}>
          {f.spots && f.spots.length > 0 && <div className="col" style={{ gap: 8 }}><span className="h2">Favorite spots</span><div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>{f.spots.map(s => <span key={s} className="chip" style={{ display: 'flex', alignItems: 'center', height: 40, background: 'var(--card)', color: 'var(--text)' }}>{s}</span>)}</div></div>}
          {f.plan && <div className="stat"><span className="muted" style={{ fontSize: 12 }}>Shared plan</span><span style={{ fontSize: 16, fontWeight: 600 }}>{f.plan}</span></div>}
          <div className="stat"><span className="muted" style={{ fontSize: 13, lineHeight: 1.5 }}>{sees(f) ? (f.venueId && !f.plan ? `Tonight: ${name(f.venueId) || 'out'}` : 'Not out right now.') : `You will see where ${f.name} is going once they add you as a close friend.`}</span></div>
          <button className={'btn' + (mine ? ' ghost' : '')} onClick={() => { tap(); if (L) run(() => api.setClose(f.id, !mine)); else setFriends(x => x.map(q => q.id === f.id ? { ...q, myClose: !mine } : q)); }}>{mine ? 'Remove from close friends' : 'Add to close friends'}</button>
          <p className="muted" style={{ fontSize: 12, lineHeight: 1.5, textAlign: 'center' }}>{mine ? (f.close ? `${f.name} sees where you are going, and you see them.` : `${f.name} can see where you are going. You will see them once they add you back.`) : (f.close ? `${f.name} shares with you. Add them back so they can see where you are going.` : `Close friends see where you are and where you are going. Adding ${f.name} does not show you where they are until they add you back.`)}</p>
          <div className="card col" style={{ overflow: 'hidden', background: 'var(--card)' }}>
            <button className="setting" onClick={() => removeFriend(f, false)}><span>Remove friend</span></button>
            <button className="setting" onClick={() => removeFriend(f, true)}><span>Block</span></button>
            <button className="setting" style={{ color: 'var(--danger)' }} onClick={() => { if (L) run(() => api.report(f.id)); removeFriend(f, true); setSheet('report-sent'); }}><span>Report and block</span></button>
          </div>
          <p className="muted" style={{ fontSize: 12, lineHeight: 1.5, textAlign: 'center' }}>They are not told if you remove, block or report them.</p>
        </Sheet>);
      })()}

      {sheet === 'my-profile' && (() => {
        const spots = [...new Set(nights.map(n => n.split(' · ')[0]))].slice(0, 4);
        const myPlans = Object.keys(plans).filter(k => plans[k]).map(k => { const [id, d] = k.split('@'); return `${name(id)} · ${dayShort(Number(d))}`; });
        const hereName = hereAt ? name(hereAt) : '';
        return (<Sheet title={me.name || 'Your name'} sub={`${me.handle ? '@' + me.handle : 'No username yet'} · This is what ${profileVis === 'friends' ? 'your friends' : 'anyone on FOMO'} can see.`} onClose={close}>
          <div className="col" style={{ gap: 8 }}><span className="h2">Favorite spots</span>{spots.length ? <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>{spots.map(s => <span key={s} className="chip" style={{ display: 'flex', alignItems: 'center', height: 40, background: 'var(--card)', color: 'var(--text)' }}>{s}</span>)}</div> : <p className="muted" style={{ fontSize: 14 }}>Places you check in to most will show here.</p>}</div>
          <div className="stat"><span className="muted" style={{ fontSize: 12 }}>Plans · {ghost ? 'hidden by ghost mode' : shareLive === 'close' ? 'close friends only' : 'all friends'}</span>{myPlans.length ? myPlans.map(p => <span key={p} style={{ fontSize: 16, fontWeight: 600 }}>{p}</span>) : <span className="muted" style={{ fontSize: 14 }}>No plans yet. Tap "I'm going" on a venue.</span>}</div>
          <div className="stat"><span className="muted" style={{ fontSize: 12 }}>Where you are tonight · {ghost ? 'hidden by ghost mode' : shareLive === 'close' ? 'close friends only' : 'all friends'}</span><span style={{ fontSize: 16, fontWeight: 600 }}>{ghost ? 'Nobody can see this' : hereName ? hereName : 'Not checked in'}</span></div>
        </Sheet>);
      })()}

      {sheet === 'edit-profile' && <Sheet title="Your profile" sub={profileVis === 'friends' ? 'Only your friends can see this.' : 'Anyone on FOMO can see this.'} onClose={close}>
        <form className="col" style={{ gap: 12 }} onSubmit={e => { e.preventDefault(); const n = { name: draft.name.trim().slice(0, 40), handle: draft.handle.trim().toLowerCase().replace(/[^a-z0-9._]/g, '').slice(0, 20) }; setMe(n); save('me', n); patchMe({ display_name: n.name || 'You', handle: n.handle || null }); close(); }}>
          <div className="row" style={{ gap: 16 }}>
            <Avatar initials={(draft.name || 'You').slice(0, 2).toUpperCase()} src={avatar || undefined} size={76} />
            <span className="col" style={{ gap: 6, alignItems: 'flex-start' }}>
              <label className="chip photo-pick">{avatar ? 'Change photo' : 'Add a photo'}<input type="file" accept="image/*" onChange={e => { pickPhoto(e.target.files?.[0]); e.target.value = ''; }} /></label>
              {avatar && <button type="button" className="citybtn" style={{ padding: '0 4px', height: 32 }} onClick={() => { setAvatar(''); save('avatar', ''); patchMe({ avatar: null }); }}>Remove photo</button>}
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

      {sheet === 'blocked' && <Sheet title="Blocked people" sub={blocked.length ? 'Blocked people cannot see you or send you requests.' : 'You have not blocked anyone.'} onClose={close}>
        {blocked.length > 0 && <div className="card col" style={{ overflow: 'hidden', background: 'var(--card)' }}>
          {blocked.map(f => <div key={f.id} className="setting"><span>{f.name}</span><button className="chip" style={{ height: 40 }} onClick={() => setBlocked(x => x.filter(q => q.id !== f.id))}>Unblock</button></div>)}
        </div>}
      </Sheet>}

      {sheet === 'nights' && <Sheet title="My nights" sub="Only you can see this. It stays on this phone." onClose={close}>
        {nights.length === 0 ? <p className="muted" style={{ fontSize: 14 }}>Places you check in will show up here.</p> : <div className="card col" style={{ overflow: 'hidden', background: 'var(--card)' }}>{nights.map(n => <div key={n} className="setting"><span style={{ fontSize: 15 }}>{n}</span></div>)}</div>}
        {nights.length > 0 && <button className="btn ghost" onClick={() => { setNights([]); save('nights', []); }}>Clear history</button>}
      </Sheet>}

      {sheet === 'location' && <Sheet title="How FOMO uses location" onClose={close}>
        <div className="col" style={{ gap: 14, fontSize: 15, lineHeight: 1.5 }}>
          <p><b>Only at venues.</b> Your location is used to confirm you are at the venue you check in to. Nothing is shared at home or anywhere else.</p>
          <p><b>Only while the app is open.</b> FOMO does not track you in the background. Check-ins end by themselves {hours === 0 ? 'when the venue closes' : `after ${hours} hours`}, when you check in somewhere else, or when you tap to leave.</p>
          <p><b>Never your exact spot.</b> The people you add as close friends see the venue name. Everyone else sees a crowd level.</p>
          <p><b>Never sold.</b> Your location is not kept after a check-in ends and is never sold.</p>
        </div>
      </Sheet>}

      {sheet === 'delete' && <Sheet title={L ? 'Sign out or delete' : 'Delete your account?'} sub={L ? 'Signing out keeps your account. Deleting removes your profile, friends, plans, check-ins and drawing entries for good.' : 'This removes your profile, close friends, plans and history. It cannot be undone.'} onClose={close}>
        {L && <button className="btn" onClick={() => deleteAccount(false)}>Sign out</button>}
        <button className="btn" style={{ background: 'var(--danger)', borderColor: 'var(--danger)', color: 'var(--surface)' }} onClick={() => deleteAccount(true)}>Delete my account</button>
        <button className="btn ghost" onClick={close}>Keep my account</button>
      </Sheet>}

      {err && <button className="toast" role="alert" onClick={() => setErr('')}>{err}</button>}
      {note && !err && <button className="toast ok" role="status" onClick={() => setNote('')}>{note}</button>}
      {L && signedIn === false && <SignIn />}
      {L && signedIn && hasProfile === false && <Onboard onDone={refresh} />}
      {!L && !welcomed && (
        <div className="welcome">
          <h1 className="serif" style={{ fontSize: 64, fontWeight: 600, letterSpacing: -2, lineHeight: 1 }}>fomo</h1>
          <p style={{ fontSize: 20, lineHeight: 1.4 }}>See where the night is.</p>
          <div className="col" style={{ gap: 22, marginTop: 80 }}>
            {[['A live map of the crowd', 'Venues glow as they fill up, tonight or on any date you pick.'], ['Find your close friends', 'See which friends are out and where, and meet them there.'], ['Private by design', 'Only close friends ever see your name. Everyone else sees a crowd.']].map(([t, d]) => <div key={t} className="col" style={{ gap: 4 }}><span style={{ fontSize: 16, fontWeight: 600 }}>{t}</span><span className="muted" style={{ fontSize: 14, lineHeight: 1.5 }}>{d}</span></div>)}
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
