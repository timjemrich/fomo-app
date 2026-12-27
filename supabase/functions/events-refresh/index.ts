import { createHash } from 'node:crypto';
import { createClient } from 'npm:@supabase/supabase-js@2';
// Collects what is on around Tampa Bay from calendars that venues and local organizers publish for other sites to read
// (event feeds and schema.org listings), and files it in FOMO with the organizer's own picture and link.
// Reads only public listings. Running it twice changes nothing twice. It will not run more than once an hour.
const FEEDS = ['sunkengardens.org', 'stpetepier.org', 'tampamuseum.org', 'thedali.org', 'glazermuseum.org', 'tampabayhistorycenter.org', 'www.fmopa.org', 'mfastpete.org', 'zootampa.org', 'www.hydeparkvillage.com', 'www.midtowntampa.com', 'skipperssmokehouse.com', 'www.rumfishgrill.com', 'www.savoironcentral.com', 'coastalcreativetv.com', '1920yborcity.com', 'ilovetheburg.com', 'thatssotampa.com'];
const PAGES = ['https://www.3dbrewing.com/events/?location=st-pete', 'https://www.rickytsbarandgrille.com/calendar/', 'https://www.clearwatercomedyclub.com', 'https://www.sunshinecitycomedyclub.com', 'https://www.petesplacenorth.com', 'https://lavidtampa.com', 'https://wyneirb.com', 'https://floridacraftart.org/events-calendar/', 'https://www.blackleaflounge.com', 'https://www.skybeach-resort.com/happenings', 'https://floridaavebrewing.com', 'https://www.dancefactorytampabay.com/events', 'https://www.tampasdowntown.com/events/'];
// Where a calendar's events are when the listing does not say.
const HOME: Record<string, string> = { 'tampamuseum.org': 'Tampa Museum of Art', 'thedali.org': 'The Dalí Museum', 'glazermuseum.org': "Glazer Children's Museum", 'tampabayhistorycenter.org': 'Tampa Bay History Center', 'fmopa.org': 'Florida Museum of Photographic Arts', 'mfastpete.org': 'Museum of Fine Arts, St. Petersburg', 'zootampa.org': 'ZooTampa', 'hydeparkvillage.com': 'Hyde Park Village', 'midtowntampa.com': 'Midtown Tampa', 'skipperssmokehouse.com': "Skipper's Smokehouse", 'rumfishgrill.com': 'RumFish Beach Resort', '3dbrewing.com': '3 Daughters Brewing', 'rickytsbarandgrille.com': "Ricky T's Bar & Grille", 'savoironcentral.com': 'Savoir On Central', 'sunkengardens.org': 'Sunken Gardens', 'stpetepier.org': 'St. Pete Pier', 'coastalcreativetv.com': 'Coastal Creative', '1920yborcity.com': '1920 Ybor City', 'sunshinecitycomedyclub.com': 'Sunshine City Comedy Club', 'clearwatercomedyclub.com': 'Clearwater Comedy Club', 'floridacraftart.org': 'Florida CraftArt', 'wyneirb.com': 'WYNE', 'lavidtampa.com': 'La Vid Wine Bar', 'blackleaflounge.com': 'Black Leaf Cigar and Wine Lounge', 'petesplacenorth.com': "Pete's Place North", 'skybeach-resort.com': 'SkyBeach Resort', 'floridaavebrewing.com': 'Florida Avenue Brewing Wesley Chapel' };
const ONE = new Set(['3dbrewing.com', 'zootampa.org', 'hydeparkvillage.com', 'floridaavebrewing.com', 'tampamuseum.org', 'thedali.org', 'mfastpete.org', 'fmopa.org', 'sunkengardens.org', 'savoironcentral.com', 'skipperssmokehouse.com', 'rickytsbarandgrille.com', 'wyneirb.com', 'floridacraftart.org', 'petesplacenorth.com', 'blackleaflounge.com']);   // calendars for a single place
const AT: Record<string, [number, number]> = { 'Tampa Museum of Art': [27.9495, -82.4630], 'The Dalí Museum': [27.7659, -82.6316], 'Tampa Bay History Center': [27.9423, -82.4501], 'Florida Museum of Photographic Arts': [27.9604, -82.4407], 'Museum of Fine Arts, St. Petersburg': [27.7745, -82.6320], 'ZooTampa': [28.0131, -82.4696], "Ricky T's Bar & Grille": [27.7684, -82.7686], 'WYNE': [27.8813, -82.8502], 'Florida CraftArt': [27.7715, -82.6404], "Pete's Place North": [28.0296, -82.5044], 'Black Leaf Cigar and Wine Lounge': [27.7697, -82.6366], 'Hyde Park Village': [27.9367, -82.4761], 'Midtown Tampa': [27.9531, -82.5020], 'St. Pete Pier': [27.7737, -82.6220], 'Curtis Hixon Waterfront Park': [27.9487, -82.4617], 'RumFish Beach Resort': [27.7325, -82.7458], 'Straz Center for the Performing Arts': [27.9548, -82.4653], 'MOSI': [28.0534, -82.4056], 'St Pete Shuffle': [27.7755, -82.6413], 'Westshore Marina District': [27.8887, -82.5300], 'Morean Arts Center': [27.7713, -82.6443], 'Chihuly Collection': [27.7711, -82.6442], 'Central Park Performing Arts Center': [27.9143, -82.7846], 'Imagine Museum': [27.7712, -82.6590], 'Lykes Gaslight Square Park': [27.9480, -82.4585], 'Che Vita': [27.9459, -82.4581], 'Sunken Gardens': [27.7898, -82.6382], 'Funny Bone Comedy Club': [27.9609, -82.4419], 'Beacon Tampa Rooftop Lounge': [27.9427, -82.4493], '3 Daughters Brewing': [27.7691, -82.6627], 'Florida Avenue Brewing Wesley Chapel': [28.1864, -82.3672], 'SkyBeach Resort': [27.7050, -82.6779], "Hollander Hotel St. Petersburg / Downtown": [27.7766, -82.6391], "The Beach Theatre": [27.7427, -82.7493], "Great Explorations Children’s Museum": [27.7903, -82.6379], "FloridaRAMA": [27.7633, -82.6689], "Rococo Steak": [27.7696, -82.6426], "Oystercatchers": [27.9663, -82.5498], "The Don Cesar": [27.7093, -82.7372], "Palmette Brasserie and Bar at The Westin Tampa Bay": [27.9682, -82.5658], "TradeWinds Resort": [27.7431, -82.7496], "Brenda McMahon Gallery": [27.7409, -82.708], "Saturday Morning Market": [27.7697, -82.6335], "John R. Lawrence Pioneer Park": [28.0121, -82.7873], "Spitfire Comedy House": [27.7701, -82.6594], "Sacred Lands": [27.7875, -82.7535], "Hotel Haya": [27.9606, -82.444], "Perry Harvey Park": [27.9565, -82.4484], "Coachman Park": [27.9673, -82.8032], "Tabellas at Delaney Creek": [27.9232, -82.3876], "Cathedral Church of Saint Peter": [27.7733, -82.639], "The Floridian Social": [27.7714, -82.6434], "Museum of the American Arts and Crafts Movement": [27.7759, -82.6378], "Shore Acres Recreation Center": [27.8108, -82.6094], "O'Maddy's Bar & Grille": [27.7379, -82.7067], "C. Blythe Andrews Jr. Public Library": [27.9812, -82.4304], "St Petersburg Chess Club": [27.7762, -82.6411], "La Union Marti Maceo": [27.9604, -82.4459], "Shuffle": [27.9675, -82.4611], "Reverie Room": [27.7638, -82.676], "New World Brewery": [27.9608, -82.4449], "Tampa Bay Automobile Museum": [27.8525, -82.6791], "Corner Club Tampa": [28.0107, -82.4428] };
const NO = /closed\b|closes at|members?[- ]|member (offer|recip|excl|mixer)|camp\b|homeschool|toddler|sensory|stroller|kids winter|happy hour|\bvs\b|\bpbr\b|stakes|basketball|buccaneers|lightning|horse (circuit|show)|meeting|hearing|military monday|teacher tuesday|gallery chats|studio 55|youth council|senior expo|symposium|speaker series|butterfly garden|regular menu|taco$|weekend brunch|free play monday|game day special|exhibition|for sale|giveaway day|live it up challenge|fit4mom|newport|private event|vip tables|kids rave|puppy pals|omakase|peking duck|preview night|slbe|council|art on the spectrum|house tour on|ceramics|members book|mayoral|gingerbread|soldier.s lens|railroad to river|apollo beach|ruskin|fundrais|job fair|webinar/i;
const UA = { 'user-agent': 'FOMO-events/1.0 (+https://fomo-app-black.vercel.app)', accept: '*/*' };
type Raw = { src: string; title: string; start: string; end: string; allday: boolean; url: string; venue: string; lat?: number; lng?: number; img?: string; ratio?: number; desc: string };
type Row = { title: string; desc: string; start: string; end: string; cat: string; url: string; place: string; lat?: number; lng?: number; img: string | null; src: string };

const ENT: Record<string, string> = { amp: '&', quot: '"', apos: "'", nbsp: ' ', lt: '<', gt: '>', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', hellip: '…', eacute: 'é' };
const text = (s: unknown) => String(s ?? '').replace(/<[^>]+>/g, ' ').replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => String.fromCodePoint(parseInt(n, x ? 16 : 10))).replace(/&(\w+);/g, (m, n) => ENT[n] ?? m).replace(/\s+/g, ' ').trim();
const key = (s: string) => s.normalize('NFKD').toLowerCase().replace(/^the /, '').replace(/[^a-z0-9]/g, '');
const base = (h: string) => h.toLowerCase().replace(/^www\./, '');
const get = async (u: string) => { try { const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(20000) }); return r.ok ? await r.text() : ''; } catch { return ''; } };
const pad = (n: number) => String(n).padStart(2, '0');
// "2026-12-27 19:00:00" as wall-clock time, or with an offset turned into Tampa's clock.
const wall = (s: string): string | null => {
  const m = /^(\d{4}-\d\d-\d\d)[ T](\d\d):(\d\d)(?::\d\d(?:\.\d+)?)?\s*(Z|[+-]\d\d:?\d\d)?$/.exec(s.trim()); if (!m) return null; if (!m[4]) return `${m[1]}T${m[2]}:${m[3]}`;
  const d = new Date(`${m[1]}T${m[2]}:${m[3]}:00${m[4] === 'Z' ? 'Z' : m[4].slice(0, 3) + ':' + m[4].slice(-2)}`); const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(d).map(x => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
};
const add = (w: string, min: number) => { const d = new Date(w + ':00Z'); d.setUTCMinutes(d.getUTCMinutes() + min); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
const mins = (a: string, b: string) => (Date.parse(b + ':00Z') - Date.parse(a + ':00Z')) / 60000;

async function feed(h: string, from: string, to: string): Promise<Raw[]> {
  const out: Raw[] = [];
  for (let p = 1; p <= 6; p++) {
    let d; try { d = JSON.parse(await get(`https://${h}/wp-json/tribe/events/v1/events?per_page=50&page=${p}&start_date=${from}&end_date=${to}`)); } catch { break; }
    for (const e of d.events ?? []) { const v = Array.isArray(e.venue) ? e.venue[0] ?? {} : e.venue ?? {}, i = e.image || {}, s = i.sizes?.large ?? i.sizes?.medium_large ?? i; out.push({ src: base(h), title: text(e.title), start: e.start_date, end: e.end_date, allday: !!e.all_day, url: e.url, venue: text(v.venue), lat: Number(v.geo_lat) || undefined, lng: Number(v.geo_lng) || undefined, img: s.url, ratio: s.width && s.height ? s.width / s.height : undefined, desc: text(e.excerpt || e.description) }); }
    if (p >= (d.total_pages ?? 1)) break;
  }
  return out;
}
async function page(u: string, deep = true): Promise<Raw[]> {
  const t = await get(u), src = base(new URL(u).hostname), out: Raw[] = [];
  for (const m of t.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let d; try { d = JSON.parse(m[1].trim()); } catch { continue; } const st = [d];
    while (st.length) { const x = st.pop(); if (Array.isArray(x)) { st.push(...x); continue; } if (!x || typeof x !== 'object') continue;
      if (/Event/.test(String(x['@type'])) && x.startDate && x.name) { const l = (Array.isArray(x.location) ? x.location[0] : x.location) ?? {}, g = l.geo ?? {}; let i = Array.isArray(x.image) ? x.image[0] : x.image; if (i && typeof i === 'object') i = i.url; out.push({ src, title: text(x.name), start: String(x.startDate), end: String(x.endDate ?? ''), allday: String(x.startDate).length <= 10, url: x.url ? new URL(x.url, u).href : u, venue: text(l.name), lat: Number(g.latitude) || undefined, lng: Number(g.longitude) || undefined, img: typeof i === 'string' ? i : undefined, desc: text(x.description) }); }
      for (const v of Object.values(x)) if (v && typeof v === 'object') st.push(v); }
  }
  // Some sites list each event only on its own page: open those, a dozen at most.
  if (!out.length && deep) { const more = [...new Set([...t.matchAll(/href=["']([^"'#?]*\/event-details[^"'#?]*)/gi)].map(m => new URL(m[1], u).href))].slice(0, 12); return (await Promise.all(more.map(x => page(x, false)))).flat(); }
  return out;
}
const category = (t: string, all: string, src: string) =>
  /rickyts|petesplace/.test(src) ? (/\bdj\b/i.test(t) ? 'dj' : 'live')
  : /hiit|zumba|yoga|pilates|barre\b|bootcamp|f45|sound bath|sun salut|kirtan|tarot|aura|massage|kayak|pickleball|workout/i.test(t) ? 'wellness'
  : /trivia|comedy|open mic|magical new|musical\b|film/i.test(t) && !/new years? eve/i.test(t) ? 'other'
  : /run club|\b5k\b|10k|morning run/i.test(t) ? 'run'
  : /(?<!meat )market|artwalk|parade|swap|food truck|cars & coffee|mural tour|walking tour|art after|craft fest|first friday/i.test(t) ? 'community'
  : /fest\b|festival|fair\b/i.test(t) ? 'festival' : /\bdj\b|hip hop in/i.test(t) ? 'dj' : /new year|\bnye\b|party|gala|masquerade|countdown|toast/i.test(t) ? 'party'
  : /skippers/.test(src) || /live music|\bband\b|\btour\b|concert|tribute|candlelight|acoustic|karaoke|jazz|orchestra|music of|music collective/i.test(t) || /live music|in concert/i.test(all) ? 'live' : 'other';

async function collect(days: number): Promise<Row[]> {
  const today = wall(new Date().toISOString())!.slice(0, 10), to = add(today + 'T12:00', days * 1440).slice(0, 10);
  const raw = (await Promise.all([...FEEDS.map(h => feed(h, today, to)), ...PAGES.map(u => page(u))])).flat(); const out: Row[] = [];
  for (const r of raw) {
    if (NO.test(r.title) || r.allday || /resort guests only|included in your resort fee|complimentary for resort g/i.test(r.desc)) continue;
    let s = wall(r.start), e = wall(r.end); if (!s) continue;
    if (r.src === 'tampasdowntown.com') { s = add(wall(r.start.replace(/(Z|[+-]\d\d:?\d\d)$/, ''))!, 300); e = add(s, 60); }   // this calendar writes its times five hours early
    if (Number(s.slice(11, 13)) < 6 || s.slice(0, 10) < today || s.slice(0, 10) > to) continue;
    if (!e || mins(s, e) <= 0 || mins(s, e) > 840) e = add(s, 180);
    const home = HOME[r.src]; let place = r.venue || home || '';
    if (r.src === 'rumfishgrill.com') place = home; if (ONE.has(r.src)) place = home;
    if (/^duke energy center/i.test(place)) place = 'Mahaffey Theater'; if (/dal[ií].*museum|the dal[ií]/i.test(place)) place = 'The Dalí Museum'; if (/^the dog bar/i.test(place)) place = 'Dog Bar St. Pete'; if (/gathering at armature/i.test(place)) place = 'Armature Works'; if (/^straz/i.test(place)) place = 'Straz Center for the Performing Arts'; if (/floridarama/i.test(place)) place = 'FloridaRAMA'; if (/beacon tampa/i.test(place)) place = 'Beacon Tampa Rooftop Lounge'; if (/^che vita/i.test(place)) place = 'Che Vita'; if (/^lykes/i.test(place)) place = 'Lykes Gaslight Square Park'; if (/^museum of fine arts/i.test(place)) place = 'Museum of Fine Arts, St. Petersburg'; if (/^family park|^spa beach/i.test(place)) place = 'St. Pete Pier'; if (/^zootampa/i.test(place)) place = 'ZooTampa';
    if (!place || (/^\d/.test(place) && place !== home)) continue;
    let t = r.title.replace(/[\u{1F000}-\u{1FAFF}\u2600-\u27BF\uFE0F\u200D]/gu, '').trim().replace(/^(mon|tues|wednes|thurs|fri|satur|sun)day,? \w+ \d+\w*\s*[|–-]\s*/i, '').replace(/\s*[–-]\s*(\d+(:\d+)?\s*(am|pm)|\$).*$/i, '').replace(/\s*@ (rumfish|sandbar|cabana|grassroots).*$/i, '').replace(/\s+(at|in) (grassroots|savoir).*$/i, '').replace(/ live at Pete's Place.*$/i, '').replace(/\s+at Sunshine City Comedy Club!?$/i, '').replace(/^FREE /, '').replace(/\s+/g, ' ').replace(/^[\s|–&!-]+|[\s|–&!-]+$/g, '');
    if (t.length < 3) continue; if (t === t.toUpperCase() && t.length > 12) t = t.toLowerCase().replace(/(^|[\s(+-])\p{L}/gu, c => c.toUpperCase());
    const known = AT[place] ?? AT[Object.keys(AT).find(k => key(k) === key(place)) ?? '']; let d = r.desc.split(/(?<=[.!?])\s/)[0] ?? ''; if (d.length > 150) d = d.slice(0, 147).replace(/\s\S*$/, '') + '…';
    let img = (r.img ?? '').replace(/^http:/, 'https:'); if (!img.startsWith('https://') || /logo|placeholder|default|\.svg|facebook|fbcdn|instagram/i.test(img)) img = ''; if (/squarespace/.test(img)) img = img.split('?')[0] + '?format=1000w';
    const base0 = { title: t.slice(0, 118), desc: d, cat: category(t, r.desc, r.src), url: r.url, place: place.slice(0, 78), lat: known?.[0] ?? r.lat, lng: known?.[1] ?? r.lng, img: img ? img.split('#')[0].slice(0, 980) + (r.ratio ? `#r=${r.ratio.toFixed(2)}` : '') : null, src: r.src };
    out.push({ ...base0, start: s, end: e });
    if (r.src === 'tampasdowntown.com' && /^(Yoga|HIIT) in the Park$/.test(t)) for (let k = 1; k * 7 < days; k++) out.push({ ...base0, start: add(s, k * 10080), end: add(e, k * 10080) });   // "every Sunday", "every Monday"
  }
  return out;
}

type Place = { id: string; name: string; lat: number; lng: number };
type Have = { id: number; title: string; venue_id: string; starts_at: string; image_url: string | null };
const md5 = (t: string) => createHash('md5').update(t).digest('hex');
const inArea = (a?: number, b?: number) => !!a && !!b && a > 27.62 && a < 28.2 && b > -82.88 && b < -82.28;
const utc = (w: string) => { let d = new Date(w + ':00Z').getTime(); for (let i = 0; i < 2; i++) d += mins(wall(new Date(d).toISOString())!, w) * 60000; return new Date(d).toISOString(); };
const PLAIN = new Set('with from live night year years party tampa pete petersburg featuring music tour'.split(' '));
const words = (t: string) => new Set((t.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter(w => !PLAIN.has(w)));
const alike = (a: string, b: string) => { const x = words(a), y = words(b); if (!x.size || !y.size) return false; let n = 0; x.forEach(w => { if (y.has(w)) n++; }); return n / Math.min(x.size, y.size) >= .6; };

// Puts each event at a place FOMO knows (or adds the place), and leaves out anything already there.
function merge(rows: Row[], venues: Place[], have: Have[]) {
  const byKey = new Map<string, Place[]>(); for (const v of venues) byKey.set(key(v.name), [...(byKey.get(key(v.name)) ?? []), v]);
  const at = new Map(venues.map(v => [v.id, v])); const added = new Map<string, Place>(); const lost: Record<string, number> = {};
  const near = (a: Place, b: Place) => Math.abs(a.lat - b.lat) < .004 && Math.abs(a.lng - b.lng) < .004;
  const find = (r: Row): Place | null => {
    const k = key(r.place); let c = byKey.get(k) ?? []; if (!c.length && k.length > 7) for (const [q, l] of byKey) if (q.length > 7 && (q.startsWith(k) || k.startsWith(q))) c = [...c, ...l];
    if (r.lat && r.lng) { c = c.filter(v => Math.abs(v.lat - r.lat!) + Math.abs(v.lng - r.lng!) < .03).sort((x, y) => Math.abs(x.lat - r.lat!) + Math.abs(x.lng - r.lng!) - Math.abs(y.lat - r.lat!) - Math.abs(y.lng - r.lng!)); if (c.length) return c[0]; }
    else if (c.length && c.every(v => near(v, c[0]))) return c[0];
    if (!inArea(r.lat, r.lng)) return null;
    const id = 'ev-' + md5('tampa' + k + r.lat!.toFixed(3) + r.lng!.toFixed(3)).slice(0, 20); if (!added.has(id)) added.set(id, { id, name: r.place, lat: r.lat!, lng: r.lng! }); return added.get(id)!;
  };
  const days = new Map<string, { title: string; p: Place; start: string; old?: Have; row?: Record<string, unknown> }[]>();
  for (const h of have) { const p = at.get(h.venue_id), s = wall(new Date(h.starts_at).toISOString())!; if (p) days.set(s.slice(0, 10), [...(days.get(s.slice(0, 10)) ?? []), { title: h.title, p, start: s, old: h }]); }
  const fills = new Map<number, string>(), out: Record<string, unknown>[] = [], per: Record<string, number> = {}; const guide = (x: string) => /thatssotampa|ilovetheburg/.test(x);
  for (const r of [...rows].sort((a, b) => a.start.localeCompare(b.start) || Number(guide(a.src)) - Number(guide(b.src)) || Number(!a.img) - Number(!b.img))) {
    const p = find(r); if (!p) { lost[r.place] = (lost[r.place] ?? 0) + 1; continue; }
    const day = r.start.slice(0, 10), k = key(r.title), list = days.get(day) ?? [];
    const twin = list.find(q => { const t = key(q.title), same = q.p.id === p.id || near(q.p, p), gap = Math.abs(mins(q.start, r.start)); return (same && (t === k || t.slice(0, 12) === k.slice(0, 12) || (Math.min(t.length, k.length) > 6 && (t.includes(k) || k.includes(t))) || (q.old && q.p.id === p.id && gap <= 60) || (alike(q.title, r.title) && gap <= 120))) || (k.length > 10 && t.length > 10 && (t.includes(k) || k.includes(t))); });
    if (twin) { if (r.img) { if (twin.old && !twin.old.image_url) fills.set(twin.old.id, r.img); if (twin.row && !twin.row.image_url) twin.row.image_url = r.img; } continue; }
    const slot = r.src + day; per[slot] = (per[slot] ?? 0) + 1; if (!guide(r.src) && per[slot] > 4) continue;   // no single place floods a day
    const row = { venue_id: p.id, title: r.title, lineup: r.desc ? [r.desc] : [], starts_at: utc(r.start), ends_at: utc(r.end), featured: false, category: r.cat, source_id: 'in-' + md5('tampa' + r.title.toLowerCase().trim() + day), source_url: r.url, checked_at: new Date().toISOString(), image_url: r.img };
    out.push(row); days.set(day, [...list, { title: r.title, p, start: r.start, row }]);
  }
  const used = new Set(out.map(o => o.venue_id)); return { out: [...new Map(out.map(o => [o.source_id, o])).values()], places: [...added.values()].filter(p => used.has(p.id)), fills, lost };
}

async function run(dry: boolean) {
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!); const must = <T,>(r: { data: T | null; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data as T; };
  const venues: Place[] = []; for (let f = 0; ; f += 1000) { const p = must(await db.from('venues').select('id, name, lat, lng').eq('city', 'tampa').order('id').range(f, f + 999)) as Place[]; venues.push(...p); if (p.length < 1000) break; }
  const have = must(await db.from('events').select('id, title, venue_id, starts_at, image_url').gte('ends_at', new Date().toISOString()).limit(1000)) as Have[];
  const rows = await collect(35), m = merge(rows, venues, have);
  if (!dry) {
    if (m.places.length) must(await db.from('venues').upsert(m.places.map(p => ({ ...p, type: 'event', city: 'tampa', source: 'inbox', tz: 'America/New_York' })), { onConflict: 'id', ignoreDuplicates: true }));
    for (let i = 0; i < m.out.length; i += 100) must(await db.from('events').upsert(m.out.slice(i, i + 100), { onConflict: 'source_id' }));
    for (const [id, image_url] of m.fills) must(await db.from('events').update({ image_url }).eq('id', id));
  }
  return { read: rows.length, events: m.out.length, new_places: m.places.length, pictures_added: m.fills.size, no_location: m.lost, dry };
}
Deno.serve(async req => {
  const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json' } });
  try {
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!); const { count } = await db.from('events').select('id', { count: 'exact', head: true }).not('image_url', 'is', null).gte('checked_at', new Date(Date.now() - 3600e3).toISOString());
    if ((count ?? 0) > 20) return json({ skipped: 'ran within the last hour' });
    return json(await run(new URL(req.url).searchParams.has('dry')));
  } catch (e) { console.error(e); return json({ error: 'could not finish' }, 500); }
});
