// Discover: one page per day. Pick the day at the top (or swipe sideways) and see everything on, with ideas mixed in.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './ui';
import type { EventItem } from './data';
import { evergreen, ideaFrom, type Idea } from './ideas';
import { hash } from './scenes';
import { eventPhoto } from './photos';
import { Pic } from './Pic';
import { ticketed } from './data';

type Tile = { kind: 'event'; id: string; e: EventItem; times: string } | { kind: 'idea'; id: string; i: Idea };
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
const names = (iso: string, today: string) => { const n = Math.round((+new Date(iso + 'T00:00') - +new Date(today + 'T00:00')) / 864e5); const d = new Date(iso + 'T00:00'); return { big: n <= 0 ? 'Today' : n === 1 ? 'Tomorrow' : /-12-31$/.test(iso) ? "New Year's Eve" : /-01-01$/.test(iso) ? "New Year's Day" : d.toLocaleDateString('en-US', { weekday: 'long' }), date: d.toLocaleDateString('en-US', { month: 'long', day: 'numeric' }), wd: d.toLocaleDateString('en-US', { weekday: 'short' }), num: d.getDate() }; };
const DAYS = 21;
let kept = { day: '', top: 0 };   // the day and spot I was on, so coming back lands there

export default function Discover({ events, today, onEvent, onIdea, openLink, ready }: { events: EventItem[]; today: string; onEvent: (e: EventItem) => void; onIdea: (i: Idea) => void; openLink: (u: string) => void; ready: boolean }) {
  const box = useRef<HTMLDivElement>(null), bar = useRef<HTMLDivElement>(null);
  const days = useMemo(() => Array.from({ length: DAYS }, (_, i) => { const d = new Date(today + 'T12:00'); d.setDate(d.getDate() + i); return d.toLocaleDateString('en-CA'); }), [today]);
  const [day, setDay] = useState(() => days.includes(kept.day) ? kept.day : today);
  const [dir, setDir] = useState(0);
  const [roll, setRoll] = useState<{ tile: Tile; done: boolean } | null>(null); const timer = useRef(0);
  const has = useMemo(() => new Set(events.map(e => e.day < today ? today : e.day)), [events, today]);
  const at = days.indexOf(day);
  const go = (d: string) => { if (d === day) { box.current?.scrollTo({ top: 0, behavior: 'smooth' }); return; } setDir(days.indexOf(d) > at ? 1 : -1); kept = { day: d, top: 0 }; setDay(d); box.current?.scrollTo(0, 0); };
  const page = useMemo(() => {
    const list = tidy(events.filter(e => (e.day < today ? today : e.day) === day));
    // The day in three parts, so there is something from breakfast to last call. Order inside each is start time only;
    // paid places are labeled and never moved up. Each part opens with its first event that has a wide picture.
    const ev = (x: { e: EventItem; times: string }): Tile => ({ kind: 'event', id: 'e' + x.e.id, e: x.e, times: x.times });
    const spare = evergreen(day), k = hash(day) % spare.length; let used = 0;
    const hourOf = (t: string) => { const m = /^(\d+):(\d\d) ([AP])M/.exec(t); return m ? Number(m[1]) % 12 + (m[3] === 'P' ? 12 : 0) : 20; };
    const parts = [['Morning', 0, 12], ['Afternoon', 12, 17], ['Night', 17, 24]] .map(([name, a, b]) => {
      const mineNow = list.filter(x => { const h = hourOf(x.e.time); return h >= Number(a) && h < Number(b); }); const lead = mineNow.length > 2 ? mineNow.find(x => { const p = eventPhoto(x.e); return !p.mood && p.ratio > 1.25; }) : undefined;
      const mine = name === 'Night' ? ideaFrom(mineNow.map(x => x.e), day) : null;
      const rest: Tile[] = mineNow.filter(x => x !== lead).map(ev);
      const ideas = name === 'Night' ? [...(mine ? [mine] : []), spare[k], ...(mineNow.length > 8 ? [spare[(k + 4) % spare.length]] : [])] : mineNow.length < 3 ? [spare[(k + 6 + used++) % spare.length]] : [];
      ideas.forEach((i, n) => rest.splice(Math.min(rest.length, 1 + n * 5), 0, { kind: 'idea', id: 'i' + name + i.id, i }));
      // Two columns, each tile going to the shorter one, so the page stays even however tall the posters are.
      const cols: [Tile[], Tile[]] = [[], []]; const h = [0, 0];
      for (const t of rest) { const c = h[0] <= h[1] ? 0 : 1; cols[c].push(t); h[c] += t.kind === 'event' ? 1 / shape(eventPhoto(t.e).ratio) + .42 : .72; }
      return { name: String(name), n: mineNow.length, lead: lead ? ev(lead) : null, cols, all: [...(lead ? [ev(lead)] : []), ...rest] };
    }).filter(p => p.all.length && (p.n || list.length === 0 || p.name === 'Night'));
    return { list, parts, all: parts.flatMap(p => p.all) };
  }, [events, day, today]);

  useEffect(() => { if (box.current && kept.day === day && kept.top) box.current.scrollTop = kept.top; return () => window.clearTimeout(timer.current); }, []);
  useEffect(() => { const b = bar.current?.querySelector<HTMLElement>('[aria-pressed="true"]'); if (b && bar.current) bar.current.scrollTo({ left: b.offsetLeft - 78, behavior: 'smooth' }); }, [day]);
  // Swipe sideways for the next or previous day.
  const t0 = useRef<{ x: number; y: number } | null>(null);
  const swipe = { onTouchStart: (e: React.TouchEvent) => { t0.current = bar.current?.contains(e.target as Node) ? null : { x: e.touches[0].clientX, y: e.touches[0].clientY }; }, onTouchEnd: (e: React.TouchEvent) => { const s = t0.current; t0.current = null; if (!s || roll) return; const dx = e.changedTouches[0].clientX - s.x, dy = e.changedTouches[0].clientY - s.y; if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 2) { const d = days[at + (dx < 0 ? 1 : -1)]; if (d) go(d); } } };
  // "Pick for me": flicks through the day and lands on one thing.
  const spin = () => {
    const pool = page.all; if (!pool.length) return; window.clearTimeout(timer.current);
    let i = 0, prev = -1; const step = () => { let r = Math.floor(Math.random() * pool.length); if (r === prev && pool.length > 1) r = (r + 1) % pool.length; prev = r; const done = i >= 13; setRoll({ tile: pool[r], done }); try { navigator.vibrate?.(done ? 30 : 5); } catch { /* no haptics */ } if (!done) { i++; timer.current = window.setTimeout(step, 60 + i * i * 1.5); } }; step();
  };
  const open = (t: Tile) => t.kind === 'event' ? onEvent(t.e) : onIdea(t.i);
  const title = (e: EventItem) => e.title.replace(/\s*\((early|late|noon|\d+ ?[ap]m)[^)]*\)\s*$/i, '');
  const card = (t: Tile, lead = false, big = false) => {
    if (t.kind === 'idea') return <button key={t.id} className={'dcard idea' + (big ? ' big' : '')} onClick={() => open(t)}><small>{t.i.mood}</small><b>{t.i.title}</b></button>;
    const p = eventPhoto(t.e), say = <><b>{title(t.e)}</b><span>{t.e.venue}</span><span>{t.times}{t.e.featured ? ' · Featured' : ''}</span></>;
    return <div key={t.id} className={'dcard ev' + (lead ? ' lead' : '') + (big ? ' big' : '')}>
      <button className="dbtn" onClick={() => open(t)}>
        <Pic p={p} eager={lead || big} ratio={lead ? Math.min(1.6, p.ratio) : big ? Math.max(.8, shape(p.ratio)) : shape(p.ratio)}><span className={'nopic k' + (hash(t.e.title) % 3)}><b>{title(t.e)}</b></span></Pic>
        <span className="dsay">{say}</span>
      </button>
      {lead && ticketed(t.e) && <button className="dtix" onClick={() => openLink(t.e.url!)}>{Icon.ticket}Get tickets</button>}
    </div>;
  };
  const n = names(day, today), next = days[at + 1];
  return (
    <div className="screen discover" ref={box} onScroll={() => { if (box.current) kept = { day, top: box.current.scrollTop }; }} {...swipe}>
      <div className="daybar" ref={bar}>{days.map(d => { const x = names(d, today); return <button key={d} aria-pressed={d === day} aria-label={`${x.big}, ${x.date}`} className={has.has(d) ? 'has' : ''} onClick={() => go(d)}><small>{x.wd}</small><b>{x.num}</b></button>; })}</div>
      <div key={day} className={'daypage' + (dir > 0 ? ' fwd' : dir < 0 ? ' back' : '')}>
        <header className="dayhead"><div><h1>{n.big}</h1><p className="muted">{n.date}{page.list.length > 0 && ` · ${page.list.length} ${page.list.length === 1 ? 'thing' : 'things'} on`}</p></div>
          {page.all.length > 1 && <button className="pickme" onClick={spin}>Pick for me</button>}</header>
        {page.list.length === 0 && ready && <p className="muted" style={{ fontSize: 15, lineHeight: 1.5 }}>Nothing listed for this day yet. A few ways to make your own plan:</p>}
        {page.parts.map(p => <section key={p.name} className="part">
          <h2>{p.name}</h2>
          {p.lead && card(p.lead, true)}
          <div className="cols">{p.cols.map((c, k) => <div key={k}>{c.map(t => card(t))}</div>)}</div>
        </section>)}
        {next && <button className="nextday" onClick={() => go(next)}><span className="muted">Next</span><b>{names(next, today).big}</b>{Icon.chev}</button>}
      </div>
      {roll && <div className="rollwrap" role="dialog" aria-label="Pick for me">
        <button className="scrim" aria-label="Close" style={{ border: 0, width: '100%' }} onClick={() => { window.clearTimeout(timer.current); setRoll(null); }} />
        <div className={'rollcard' + (roll.done ? ' done' : '')} aria-live={roll.done ? 'polite' : 'off'}>{card(roll.tile, false, true)}</div>
        <div className="rollbtns" style={{ visibility: roll.done ? 'visible' : 'hidden' }}><button className="btn gold" onClick={() => { const t = roll.tile; setRoll(null); open(t); }}>Let's do it</button><button className="btn ghost" onClick={spin}>Pick again</button></div>
      </div>}
    </div>
  );
}
// Posters keep their shape; only extreme ones are trimmed.
function shape(r: number) { return Math.min(1.5, Math.max(.7, r)); }
