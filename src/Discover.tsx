// Discover: flick through a day. One thing at a time, from the first coffee to last call, and the sun crosses the sky as
// you go. Drag the sun to jump to an hour, swipe sideways for another day, or let "Pick for me" spin the whole deck.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './ui';
import type { EventItem } from './data';
import { evergreen, ideaFrom, type Idea } from './ideas';
import { hash } from './scenes';
import { eventPhoto, isPoster } from './photos';
import { Pic } from './Pic';
import { ticketed } from './data';
import { Folk } from './Folk';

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
const clock = (h: number) => { const m = Math.round((h % 1) * 60), x = Math.floor(h) % 24; return `${x % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''} ${x < 12 ? 'AM' : 'PM'}`; };

// The sky behind the cards: top and bottom colour by the hour.
const SKY: [number, string, string][] = [[6, '#F6C9A0', '#FBE9CF'], [9, '#CFE4E4', '#FBF1DC'], [13, '#A9D3DB', '#F7EBCB'], [16.5, '#F3C98B', '#F8DDB0'], [18, '#EE9A5B', '#F6C27E'], [19.2, '#A44A4B', '#E98B57'], [20.5, '#3C2B45', '#8A4650'], [22.5, '#1D1A26', '#3A2A33'], [26, '#121016', '#241C22']];
const mix = (a: string, b: string, t: number) => { const n = (s: string, i: number) => parseInt(s.slice(i, i + 2), 16); return '#' + [1, 3, 5].map(i => Math.round(n(a, i) + (n(b, i) - n(a, i)) * t).toString(16).padStart(2, '0')).join(''); };
const sky = (h: number) => { const x = Math.min(26, Math.max(6, h)); let i = SKY.findIndex(s => s[0] >= x); if (i < 1) i = 1; const [a, t0, b0] = SKY[i - 1], [b, t1, b1] = SKY[i], t = (x - a) / (b - a); return { top: mix(t0, t1, t), low: mix(b0, b1, t), night: x >= 19 }; };
// Every card is a painted wall with the poster stuck on it. Neighbours never share a colour.
const WALLS: [string, string][] = [['#C8401F', '#FFF6EA'], ['#FCF6E8', '#26241D'], ['#E3B764', '#26241D'], ['#3F5B3F', '#FBF6EA'], ['#F0A98F', '#2B1A14'], ['#1F4E57', '#F6F1E2'], ['#F4DE9E', '#26241D'], ['#6B2E3E', '#FFEFE4']];

const DICE = <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round"><rect x="4" y="4" width="16" height="16" rx="4.500" /><g fill="currentColor" stroke="none"><circle cx="8.700" cy="8.700" r="1.500" /><circle cx="15.300" cy="8.700" r="1.500" /><circle cx="12" cy="12" r="1.500" /><circle cx="8.700" cy="15.300" r="1.500" /><circle cx="15.300" cy="15.300" r="1.500" /></g></svg>;
const CHECK = <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.600" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.500l4.500 4.500L19 7.500" /></svg>;

export default function Discover({ events, today, onEvent, onIdea, openLink, ready, isIn, onIn }: { events: EventItem[]; today: string; onEvent: (e: EventItem) => void; onIdea: (i: Idea) => void; openLink: (u: string) => void; ready: boolean; isIn: (e: EventItem) => boolean; onIn: (e: EventItem) => void }) {
  const feed = useRef<HTMLDivElement>(null), bar = useRef<HTMLDivElement>(null), arc = useRef<HTMLDivElement>(null);
  const days = useMemo(() => Array.from({ length: DAYS }, (_, i) => { const d = new Date(today + 'T12:00'); d.setDate(d.getDate() + i); return d.toLocaleDateString('en-CA'); }), [today]);
  const [day, setDay] = useState(() => days.includes(kept.day) ? kept.day : today);
  const [at, setAt] = useState(() => days.includes(kept.day) ? Math.max(0, kept.at) : 0);
  const [dir, setDir] = useState(0), [won, setWon] = useState(-1), [spinning, setSpinning] = useState(false), [chosen, setChosen] = useState('');
  const run = useRef(0), dragging = useRef(false);
  const has = useMemo(() => new Set(events.map(e => e.day < today ? today : e.day)), [events, today]);
  const dayAt = days.indexOf(day), next = days[dayAt + 1];

  const cards = useMemo<Card[]>(() => {
    // Order is start time only. Paid places are labeled and never moved up.
    const list: One[] = tidy(events.filter(e => (e.day < today ? today : e.day) === day)).map(x => ({ ...x, h: hourOf(x.e.time) })).sort((a, b) => a.h - b.h);
    const out: Card[] = [], all = evergreen(day), k = hash(day), light = all.filter(i => i.mood === 'Easy day' || i.id === 'hall'), spare = all.filter(i => !light.includes(i)); const fits = (e: EventItem) => { const p = eventPhoto(e); return !isPoster(p) || p.ratio < 1.25; }; const every = list.length > 24 ? 2 : 4; let since = 0;
    for (let i = 0; i < list.length;) {
      // Now and then two at once: this or that? Busy days get more of these, so the deck never drags.
      const a = list[i], b = list[i + 1];
      if (since >= every && b && fits(a.e) && fits(b.e) && Math.abs(a.h - b.h) < 3 && a.e.venueId !== b.e.venueId) { out.push({ kind: 'pair', id: 'p' + a.e.id, h: a.h, two: [a, b] }); i += 2; since = 0; } else { out.push({ kind: 'event', id: 'e' + a.e.id, h: a.h, one: a }); i++; since++; }
    }
    // A plan of your own in between: one for the daytime, one built from tonight's events, more when little is on.
    const put = (i: Idea, h: number) => { let n = out.findIndex(c => c.h > h); if (n < 0) n = out.length; out.splice(n, 0, { kind: 'idea', id: 'i' + i.id, h, i }); };
    if (IDEAS) { if (list.length > 6 || !list.length) put(light[k % light.length], 14.5); const mine = ideaFrom(list.filter(x => x.h >= 17).map(x => x.e), day); if (mine) put(mine, hourOf(mine.event!.time) - .01); if (list.length < 8 || list.length > 14) put(spare[k % spare.length], 20.2); if (!list.length) put(spare[(k + 3) % spare.length], 22); }
    if (ready || list.length) out.push({ kind: 'end', id: 'end', h: Math.max(23.5, out.length ? out[out.length - 1].h : 0) }); return out;
  }, [events, day, today, ready]);
  const count = useMemo(() => cards.reduce((n, c) => n + (c.kind === 'event' ? 1 : c.kind === 'pair' ? 2 : 0), 0), [cards]);
  const cur = cards[Math.min(at, cards.length - 1)], hour = cur?.h ?? 12, air = sky(hour), step = () => (feed.current?.firstElementChild as HTMLElement | null)?.offsetHeight || 1;

  // Today opens on what is still ahead; scroll back up for what already started.
  const soon = () => { const d = new Date(), h = d.getHours() + d.getMinutes() / 60, n = h < 5 ? h + 24 : h; const i = cards.findIndex(c => c.h >= n - .75); return i < 0 ? Math.max(0, cards.length - 1) : i; };

  // The card you leave sinks back while the next one slides over it.
  const pose = () => { const f = feed.current; if (!f) return; const H = step(), y = f.scrollTop; const near = Math.round(y / H); [...f.children].forEach((el, i) => { const c = el.firstElementChild as HTMLElement | null; if (!c || Math.abs(i - near) > 2) return; const p = y / H - i; c.style.transform = p > 0 ? `translateY(${p * H * .62}px) scale(${1 - p * .1}) rotate(${(i % 2 ? 1 : -1) * p * 3}deg)` : ''; c.style.visibility = p >= .98 ? 'hidden' : ''; }); if (near !== atNow.current) { atNow.current = near; kept = { day, at: near }; setAt(near); } };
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
  // Drag the sun.
  const x01 = (h: number) => Math.min(1, Math.max(0, (h - 6) / 20));
  const scrub = (e: React.PointerEvent) => { const r = arc.current!.getBoundingClientRect(); const h = 6 + 20 * Math.min(1, Math.max(0, (e.clientX - r.left - 14) / (r.width - 28))); let best = 0; cards.forEach((c, i) => { if (Math.abs(c.h - h) < Math.abs(cards[best].h - h) - .001) best = i; }); if (best !== atNow.current) jump(best, false); };
  const scrubs = { onPointerDown: (e: React.PointerEvent) => { if (!cards.length) return; dragging.current = true; e.currentTarget.setPointerCapture(e.pointerId); if (feed.current) feed.current.style.scrollSnapType = 'none'; scrub(e); }, onPointerMove: (e: React.PointerEvent) => { if (dragging.current) scrub(e); }, onPointerUp: () => { dragging.current = false; if (feed.current) feed.current.style.scrollSnapType = ''; }, onPointerCancel: () => { dragging.current = false; if (feed.current) feed.current.style.scrollSnapType = ''; }, onTouchStart: (e: React.TouchEvent) => e.stopPropagation(), onTouchEnd: (e: React.TouchEvent) => e.stopPropagation() };

  const title = (e: EventItem) => e.title.replace(/\s*\((early|late|noon|\d+ ?[ap]m)[^)]*\)\s*$/i, '');
  const size = (t: string) => t.length < 16 ? ' xl' : t.length < 34 ? ' l' : t.length > 64 ? ' s' : '';
  const art = (e: EventItem, live: boolean, eager: boolean) => { const p = eventPhoto(e), poster = isPoster(p) && p.ratio < 1.15, wide = isPoster(p) && !poster; return { p, poster, wide, el: live ? <Pic p={p} eager={eager} className={'pic ' + (poster ? 'stuck' : wide ? 'wide' : 'full')} ratio={poster ? p.ratio : wide ? Math.min(1.7, p.ratio) : undefined} /> : null }; };
  const show = (c: Card, i: number) => {
    const live = Math.abs(i - at) <= 2, [wall, ink] = WALLS[(i + hash(day)) % WALLS.length], look = { background: wall, color: ink };
    if (c.kind === 'end') return <div className="thing end" style={look}><p>{count ? `${names(day, today).big === 'Today' ? "That's today" : `That's ${names(day, today).big}`}.` : 'Nothing listed yet.'}</p>{next && <button className="endgo" onClick={() => go(next)} style={{ background: ink, color: wall }}><span>Keep going</span><b>{names(next, today).big}</b>{Icon.chev}</button>}</div>;
    if (c.kind === 'idea') return <button className="thing plan" style={look} onClick={() => onIdea(c.i)}><span className="what"><small>{c.i.mood}</small><b className={size(c.i.title)}>{c.i.title}</b></span><Folk n={c.i.mood === 'With the crew' ? 5 : c.i.mood === 'Date night' ? 2 : 3} /><ol>{c.i.steps.map((s, n) => <li key={n}><i style={{ background: ink, color: wall }}>{n + 1}</i><span>{s}</span></li>)}</ol></button>;
    if (c.kind === 'pair') return <div className={'thing pair' + (chosen.startsWith(c.id) ? ' chose' : '')} style={look}><h2>This or that?</h2>{c.two.map((o, n) => { const a = art(o.e, live, i === at); return <button key={n} className={'half' + (chosen === c.id + n ? ' yes' : '')} onClick={() => { setChosen(c.id + n); try { navigator.vibrate?.(12); } catch { /* no haptics */ } window.setTimeout(() => { setChosen(''); onEvent(o.e); }, 420); }}><span className={'halfart' + (a.poster ? ' p' : '')}>{a.el}</span><span className="halfsay"><b>{title(o.e)}</b><span>{o.e.venue}</span><span>{o.times}{o.e.featured ? ' · Featured' : ''}</span></span></button>; })}<em style={{ background: ink, color: wall }}>or</em></div>;
    const { e, times } = c.one, a = art(e, live, Math.abs(i - at) < 2), mine = isIn(e), t = title(e);
    return <div className={'thing' + (a.poster ? ' poster' : a.wide ? ' broad' : '') + (won === i ? ' won' : '')} style={look}>
      <button className="open" onClick={() => onEvent(e)}>
        <span className="art">{a.el}{mine && <i className="stamp">I'm in</i>}</span>
        <span className="say"><b className={size(t)}>{t}</b><span>{e.venue}{e.featured ? ' · Featured' : ''}</span>{times.includes(',') && <span>{times}</span>}</span>
      </button>
      <span className="acts"><button className={'inbtn' + (mine ? ' on' : '')} aria-pressed={mine} style={mine ? { background: 'transparent', color: ink, boxShadow: `inset 0 0 0 2px ${ink}` } : { background: ink, color: wall }} onClick={() => onIn(e)}>{mine ? <>{CHECK}You're in</> : "I'm in"}</button>{ticketed(e) && <button className="inbtn" style={{ background: 'transparent', color: ink, boxShadow: `inset 0 0 0 2px ${ink}` }} onClick={() => openLink(e.url!)}>{Icon.ticket}Get tickets</button>}</span>
    </div>;
  };
  const n = names(day, today), night = hour >= 18.8, sx = x01(hour);
  return (
    <div className={'screen disc' + (air.night ? ' night' : '')} style={{ backgroundColor: air.low }}>
      <div className="skytop" style={{ backgroundColor: air.top }} aria-hidden="true" />
      <h1 className="sr">{n.big}, {n.date}. {count} things on.</h1>
      <div className="daychips" ref={bar}>{days.map(d => <button key={d} aria-pressed={d === day} className={has.has(d) ? 'has' : ''} onClick={() => go(d)}>{names(d, today).chip}</button>)}</div>
      <div className="dial">
        <div className="arc" ref={arc} {...scrubs} role="slider" tabIndex={0} aria-label="Time of day" aria-valuemin={6} aria-valuemax={26} aria-valuenow={Math.round(hour)} aria-valuetext={clock(hour)} onKeyDown={e => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) jump(Math.min(cards.length - 1, Math.max(0, at + d))); }}>
          <svg viewBox="0 0 200 56" preserveAspectRatio="none" aria-hidden="true"><path d="M8 50 Q100 -26 192 50" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="1 7" strokeLinecap="round" vectorEffect="non-scaling-stroke" /></svg>
          <span className={'orb' + (night ? ' moon' : '')} style={{ left: `calc(${(4 + sx * 92).toFixed(2)}%)`, top: 50 - 76 * 2 * sx * (1 - sx) }} />
          <b className="now">{cur && cur.kind !== 'end' ? cur.kind === 'idea' ? 'Any time' : clock(hour) : hour > 23 ? 'Late' : ''}</b>
        </div>
        <button className="pickme" onClick={spin} disabled={spinning || count < 2}>{DICE}Pick for me</button>
      </div>
      <div key={day} className={'feed' + (dir > 0 ? ' fwd' : dir < 0 ? ' back' : '')} ref={feed} onScroll={onScroll} {...swipe}>
        {cards.map((c, i) => <section key={c.id} className="slide">{show(c, i)}</section>)}
      </div>
    </div>
  );
}
