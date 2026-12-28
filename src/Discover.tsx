// Discover: flick through a day, one thing at a time, from the first coffee to last call. Each picture fills the screen and
// the next one slides over it. Jump by Morning, Afternoon or Night, swipe sideways for another day, or let "Pick for me" spin.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './ui';
import type { EventItem } from './data';
import { evergreen, ideaFrom, type Idea } from './ideas';
import { hash } from './scenes';
import { eventPhoto, isPoster, type Photo } from './photos';
import { Pic } from './Pic';
import { ticketed } from './data';

const stem = (t: string) => t.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
// The same show listed twice, or at three times the same day, is one tile.
export function tidy(list: EventItem[]): { e: EventItem; times: string }[] {
  const out: { e: EventItem; times: string[]; key: string }[] = [];
  for (const e of list) {
    const k = stem(e.title); const same = out.find(o => o.e.venueId === e.venueId && o.e.day === e.day && (o.key.startsWith(k) || k.startsWith(o.key)));
    if (!same) { out.push({ e, times: [e.time], key: k }); continue; }
    if (!same.times.includes(e.time)) same.times.push(e.time);
    if (!same.e.url && e.url) same.e = { ...same.e, url: e.url };
  }
  return out.map(o => { const t = o.times.filter(x => x !== 'Time TBA'); return { e: o.e, times: t.length > 1 ? t.map(x => x.replace(':00', '')).join(', ') : t[0]?.replace(':00', '') ?? 'Time TBA' }; });
}
const names = (iso: string, today: string) => { const n = Math.round((+new Date(iso + 'T00:00') - +new Date(today + 'T00:00')) / 864e5); const d = new Date(iso + 'T00:00'); const wd = d.toLocaleDateString('en-US', { weekday: 'short' }); return { big: n <= 0 ? 'Today' : n === 1 ? 'Tomorrow' : /-12-31$/.test(iso) ? "New Year's Eve" : /-01-01$/.test(iso) ? "New Year's Day" : d.toLocaleDateString('en-US', { weekday: 'long' }), chip: n <= 0 ? 'Today' : n === 1 ? 'Tomorrow' : /-12-31$/.test(iso) ? 'NYE' : `${wd} ${d.getDate()}`, date: d.toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) }; };
const DAYS = 21;
const IDEAS = false;   // date nights and other plans of our own between the events: off for now (Dec 27)
let kept = { day: '', at: -1 };   // the day and card I was on, so coming back lands there

type One = { e: EventItem; times: string; h: number };
type Card = { kind: 'event'; id: string; h: number; one: One } | { kind: 'pair'; id: string; h: number; two: [One, One] } | { kind: 'idea'; id: string; h: number; i: Idea } | { kind: 'end'; id: string; h: number };
const hourOf = (t: string) => { const m = /^(\d+):(\d\d) ([AP])M/.exec(t); if (!m) return 20; const h = Number(m[1]) % 12 + (m[3] === 'P' ? 12 : 0) + Number(m[2]) / 60; return h < 5 ? h + 24 : h; };

const PARTS: [string, number, number][] = [['Morning', 0, 12], ['Afternoon', 12, 17], ['Night', 17, 99]];
const part = (h: number) => PARTS.findIndex(p => h < p[2]);

const DICE = <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round"><rect x="4" y="4" width="16" height="16" rx="4.500" /><g fill="currentColor" stroke="none"><circle cx="8.700" cy="8.700" r="1.500" /><circle cx="15.300" cy="8.700" r="1.500" /><circle cx="12" cy="12" r="1.500" /><circle cx="8.700" cy="15.300" r="1.500" /><circle cx="15.300" cy="15.300" r="1.500" /></g></svg>;
const CHECK = <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.600" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.500l4.500 4.500L19 7.500" /></svg>;

export default function Discover({ events, today, onEvent, onIdea, openLink, ready, isIn, onIn }: { events: EventItem[]; today: string; onEvent: (e: EventItem) => void; onIdea: (i: Idea) => void; openLink: (u: string) => void; ready: boolean; isIn: (e: EventItem) => boolean; onIn: (e: EventItem) => void }) {
  const feed = useRef<HTMLDivElement>(null), bar = useRef<HTMLDivElement>(null);
  const days = useMemo(() => Array.from({ length: DAYS }, (_, i) => { const d = new Date(today + 'T12:00'); d.setDate(d.getDate() + i); return d.toLocaleDateString('en-CA'); }), [today]);
  const [day, setDay] = useState(() => days.includes(kept.day) ? kept.day : today);
  const [at, setAt] = useState(() => days.includes(kept.day) ? Math.max(0, kept.at) : 0);
  const [dir, setDir] = useState(0), [won, setWon] = useState(-1), [spinning, setSpinning] = useState(false);
  const run = useRef(0);
  const has = useMemo(() => new Set(events.map(e => e.day < today ? today : e.day)), [events, today]);
  const dayAt = days.indexOf(day), next = days[dayAt + 1];

  const cards = useMemo<Card[]>(() => {
    // Order is start time only. Paid places are labeled and never moved up.
    const list: One[] = tidy(events.filter(e => (e.day < today ? today : e.day) === day)).map(x => ({ ...x, h: hourOf(x.e.time) })).sort((a, b) => a.h - b.h);
    const out: Card[] = [], all = evergreen(day), k = hash(day), light = all.filter(i => i.mood === 'Easy day' || i.id === 'hall'), spare = all.filter(i => !light.includes(i)); const wide = (x: One) => { const p = eventPhoto(x.e); return isPoster(p) && p.ratio >= 1.3; };
    // Wide pictures come two to a screen, one above the other, so both are shown whole and nothing is left empty.
    const left = [...list]; while (left.length) {
      const a = left.shift()!; if (wide(a)) { const k = left.findIndex((b, i) => i < 5 && wide(b) && b.h - a.h <= 3 && part(b.h) === part(a.h)); if (k >= 0) { const [b] = left.splice(k, 1); out.push({ kind: 'pair', id: 'p' + a.e.id, h: a.h, two: [a, b] }); continue; } }
      out.push({ kind: 'event', id: 'e' + a.e.id, h: a.h, one: a });
    }
    // A plan of your own in between: one for the daytime, one built from tonight's events, more when little is on.
    const put = (i: Idea, h: number) => { let n = out.findIndex(c => c.h > h); if (n < 0) n = out.length; out.splice(n, 0, { kind: 'idea', id: 'i' + i.id, h, i }); };
    if (IDEAS) { if (list.length > 6 || !list.length) put(light[k % light.length], 14.5); const mine = ideaFrom(list.filter(x => x.h >= 17).map(x => x.e), day); if (mine) put(mine, hourOf(mine.event!.time) - .01); if (list.length < 8 || list.length > 14) put(spare[k % spare.length], 20.2); if (!list.length) put(spare[(k + 3) % spare.length], 22); }
    if (ready || list.length) out.push({ kind: 'end', id: 'end', h: Math.max(23.5, out.length ? out[out.length - 1].h : 0) }); return out;
  }, [events, day, today, ready]);
  const count = useMemo(() => cards.reduce((n, c) => n + (c.kind === 'event' ? 1 : c.kind === 'pair' ? 2 : 0), 0), [cards]);
  const cur = cards[Math.min(at, cards.length - 1)], hour = cur?.h ?? 12, step = () => (feed.current?.firstElementChild as HTMLElement | null)?.offsetHeight || 1;

  // Today opens on what is still ahead; scroll back up for what already started.
  const soon = () => { const d = new Date(), h = d.getHours() + d.getMinutes() / 60, n = h < 5 ? h + 24 : h; const i = cards.findIndex(c => c.h >= n - .75); return i < 0 ? Math.max(0, cards.length - 1) : i; };

  // The one you leave stays put and dims while the next slides over it; the words of the next one rise into place.
  const pose = () => { const f = feed.current; if (!f) return; const H = step(), y = f.scrollTop; const near = Math.round(y / H); [...f.children].forEach((el, i) => { const c = el.firstElementChild as HTMLElement | null; if (!c || Math.abs(i - near) > 2) return; const p = Math.max(-1, Math.min(1, y / H - i)); c.style.transform = p > 0 ? `translate3d(0,${p * H}px,0) scale(${1 - p * .07})` : ''; c.style.visibility = p >= .995 ? 'hidden' : ''; c.style.setProperty('--dim', p > 0 ? String(p * .6) : '0'); c.style.setProperty('--rise', p < 0 ? String(-p) : '0'); }); if (near !== atNow.current) { atNow.current = near; kept = { day, at: near }; setAt(near); } };
  const atNow = useRef(at); const frame = useRef(0); const onScroll = () => { if (!frame.current) frame.current = requestAnimationFrame(() => { frame.current = 0; pose(); }); };
  const jump = (i: number, smooth = true) => feed.current?.scrollTo({ top: i * step(), behavior: smooth ? 'smooth' : 'instant' as ScrollBehavior });
  useLayoutEffect(() => { const f = feed.current; if (!f) return; const i = kept.day === day && kept.at >= 0 ? Math.min(kept.at, cards.length - 1) : day === today ? soon() : 0; f.scrollTop = Math.max(0, i) * step(); atNow.current = Math.max(0, i); setAt(Math.max(0, i)); setWon(-1); pose(); }, [day, cards.length > 0]);
  useEffect(() => () => { cancelAnimationFrame(run.current); }, []);
  useEffect(() => { const b = bar.current?.querySelector<HTMLElement>('[aria-pressed="true"]'); if (b && bar.current) bar.current.scrollTo({ left: b.offsetLeft - 90, behavior: 'smooth' }); }, [day]);
  const go = (d: string) => { if (d === day) { jump(0); return; } cancelAnimationFrame(run.current); setSpinning(false); setDir(days.indexOf(d) > dayAt ? 1 : -1); kept = { day: d, at: -1 }; setDay(d); };
  const t0 = useRef<{ x: number; y: number } | null>(null);
  const swipe = { onTouchStart: (e: React.TouchEvent) => { t0.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }, onTouchEnd: (e: React.TouchEvent) => { const s = t0.current; t0.current = null; if (!s || spinning) return; const dx = e.changedTouches[0].clientX - s.x, dy = e.changedTouches[0].clientY - s.y; if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 2) { const d = days[dayAt + (dx < 0 ? 1 : -1)]; if (d) go(d); } } };
  // Pick for me: the deck itself spins and slows down on one card.
  const spin = () => {
    const f = feed.current; const pool = cards.map((c, i) => c.kind === 'event' && i !== at ? i : -1).filter(i => i >= 0); if (!f || !pool.length || spinning) return;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches; const to = pool[Math.floor(Math.random() * pool.length)], H = step(), from = f.scrollTop, end = to * H; setWon(-1);
    if (calm) { jump(to, false); setWon(to); return; }
    // short decks wind back first, so there is always a proper spin
    const far = Math.abs(to - from / H), via = far >= 6 ? from : to > (cards.length - 1) / 2 ? 0 : (cards.length - 1) * H; setSpinning(true); f.style.scrollSnapType = 'none'; const t1 = performance.now(), wind = via === from ? 0 : 380, T = 2300; let seen = -1;
    const go = (t: number) => { const a = t - t1; if (a < wind) { const u = a / wind; f.scrollTop = from + (via - from) * u * u * (3 - 2 * u); } else { const u = Math.min(1, (a - wind) / T); f.scrollTop = via + (end - via) * (1 - (1 - u) ** 4); const i = Math.round(f.scrollTop / H); if (i !== seen) { seen = i; try { navigator.vibrate?.(4); } catch { /* no haptics */ } } if (u >= 1) { f.scrollTop = end; f.style.scrollSnapType = ''; setSpinning(false); setWon(to); try { navigator.vibrate?.(30); } catch { /* no haptics */ } return; } } run.current = requestAnimationFrame(go); }; run.current = requestAnimationFrame(go);
  };
  const title = (e: EventItem) => e.title.replace(/\s*\((early|late|noon|\d+ ?[ap]m)[^)]*\)\s*$/i, '');
  const size = (t: string) => t.length < 18 ? ' xl' : t.length > 48 ? ' s' : '';
  // Four ways to fill the screen without stretching or cropping words: a tall photo covers it, a wide photo takes the top and
  // melts into its own colours, artwork with words is always shown whole over a soft copy of itself.
  const look = (p: Photo) => isPoster(p) ? p.ratio < 1.3 ? 'poster' : 'wide' : p.ratio < .95 ? 'tall' : 'photo';
  const art = (e: EventItem, i: number) => { const p = eventPhoto(e), k = look(p), off = Math.abs(i - at); if (off > 2) return null; return <><span className="wash" aria-hidden="true">{off < 2 && k !== 'tall' && <Pic p={p} eager className="pic blur" />}</span><span className="frame"><Pic p={p} eager={off < 2} className={'pic shot'} ratio={k === 'poster' ? p.ratio : k === 'wide' ? Math.min(1.35, p.ratio) : undefined} /></span></>; };
  const first = useMemo(() => next ? events.filter(e => e.day === next) : [], [events, next]); const teaser = first.find(e => !!e.image && look(eventPhoto(e)) !== 'wide') ?? first[0];
  const show = (c: Card, i: number) => {
    if (c.kind === 'end') return <div className={'thing end' + (teaser ? ' ' + look(eventPhoto(teaser)) : '')}><div className="open">{teaser && art(teaser, i)}<div className="foot"><p>{count ? `That's all for ${n.big === 'Today' || n.big === 'Tomorrow' ? n.big.toLowerCase() : n.big}.` : 'Nothing listed yet.'}</p>{next && <span>{first.length > 1 ? `${first.length} more things on ${names(next, today).big === 'Tomorrow' ? 'tomorrow' : names(next, today).big}` : ''}</span>}</div></div>{next && <span className="acts"><button className="inbtn" onClick={() => go(next)}>See {names(next, today).big === 'Tomorrow' ? 'tomorrow' : names(next, today).big}{Icon.chev}</button></span>}</div>;
    if (c.kind === 'idea') return <button className="thing plan" onClick={() => onIdea(c.i)}><span className="foot"><small>{c.i.mood}</small><b className="ttl">{c.i.title}</b><ol>{c.i.steps.map((s, k) => <li key={k}><i>{k + 1}</i><span>{s}</span></li>)}</ol></span></button>;
    if (c.kind === 'pair') return <div className="thing pair">{c.two.map(({ e, times }) => { const p = eventPhoto(e), off = Math.abs(i - at), mine = isIn(e), t = title(e); return <div key={e.id} className="half">
      {off < 2 && <span className="wash" aria-hidden="true"><Pic p={p} eager className="pic blur" /></span>}
      <button className="open" aria-label={`${t}, ${times}, ${e.venue}`} onClick={() => onEvent(e)}><span className="shotbox">{off <= 2 && <Pic p={p} eager={off < 2} className="pic full" />}</span><span className="foot"><small>{times}{e.featured ? ' · Featured' : ''}</small><b className="ttl">{t}</b><span className="at">{e.venue}</span></span></button>
      <button className={'inbtn' + (mine ? ' on' : '')} aria-pressed={mine} aria-label={mine ? `You're in for ${t}. Tap to cancel` : `I'm in for ${t}`} onClick={() => onIn(e)}>{mine ? CHECK : "I'm in"}</button></div>; })}</div>;
    const { e, times } = c.one, mine = isIn(e), t = title(e);
    return <div className={'thing ' + look(eventPhoto(e)) + (won === i ? ' won' : '')}>
      <button className="open" aria-label={`${t}, ${times}, ${e.venue}`} onClick={() => onEvent(e)}>{art(e, i)}<span className="foot"><small>{times}{e.featured ? ' · Featured' : ''}</small><b className={'ttl' + size(t)}>{t}</b><span>{e.venue}</span></span></button>
      <span className="acts"><button className={'inbtn' + (mine ? ' on' : '')} aria-pressed={mine} onClick={() => onIn(e)}>{mine ? <>{CHECK}You're in</> : "I'm in"}</button>{ticketed(e) && <button className="inbtn glass" onClick={() => openLink(e.url!)}>{Icon.ticket}Get tickets</button>}</span>
    </div>;
  };
  const n = names(day, today), here = part(hour), firstOf = PARTS.map((_, k) => cards.findIndex(c => c.kind !== 'end' && part(c.h) === k));
  return (
    <div className="screen disc">
      <h1 className="sr">{n.big}, {n.date}. {count} things on.</h1>
      <div key={day} className={'feed' + (dir > 0 ? ' fwd' : dir < 0 ? ' back' : '')} ref={feed} onScroll={onScroll} {...swipe}>
        {cards.map((c, i) => <section key={c.id} className="slide">{show(c, i)}</section>)}
      </div>
      <div className="dhead">
        <div className="daychips" ref={bar}>{days.map(d => <button key={d} aria-pressed={d === day} className={has.has(d) ? 'has' : ''} onClick={() => go(d)}>{names(d, today).chip}</button>)}</div>
        <div className="parts">{PARTS.map(([name], k) => firstOf[k] >= 0 && <button key={name} aria-pressed={k === here && cur?.kind !== 'end'} onClick={() => jump(firstOf[k])}>{name}</button>)}<button className="pickme" aria-label="Pick for me" onClick={spin} disabled={spinning || count < 2}>{DICE}<span>Pick<span className="forme"> for me</span></span></button></div>
      </div>
    </div>
  );
}
