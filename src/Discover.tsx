// Discover: a page to scroll when you do not know what you want yet. Real events day by day, with ideas mixed in.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './ui';
import type { EventItem } from './data';
import { evergreen, ideaFrom, type Idea } from './ideas';
import { framing, sceneFor, sceneUrl, type Scene } from './scenes';

type Tile = { kind: 'event'; id: string; e: EventItem; times: string; scene: Scene; size: Size } | { kind: 'idea'; id: string; i: Idea; size: Size };
type Size = 'wide' | 'tall' | 'half';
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
  return out.map(o => { const t = o.times.filter(x => x !== 'Time TBA'); return { e: o.e, times: t.length > 1 ? t.map(x => x.replace(':00', '')).join(' · ') : t[0] ?? 'Time TBA' }; });
}
const headline = (iso: string, today: string) => { const n = Math.round((+new Date(iso + 'T00:00') - +new Date(today + 'T00:00')) / 864e5); const d = new Date(iso + 'T00:00'); return { short: n <= 0 ? 'Tonight' : n === 1 ? 'Tomorrow' : `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${d.getDate()}`, big: n <= 0 ? 'Tonight' : n === 1 ? 'Tomorrow' : /-12-31$/.test(iso) ? "New Year's Eve" : d.toLocaleDateString('en-US', { weekday: 'long' }), sub: d.toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) }; };

let kept = 0;   // where I was on the page, so coming back lands in the same spot
export default function Discover({ events, today, city, onEvent, onIdea, openLink, ready }: { events: EventItem[]; today: string; city: string; onEvent: (e: EventItem) => void; onIdea: (i: Idea) => void; openLink: (u: string) => void; ready: boolean }) {
  const box = useRef<HTMLDivElement>(null), bar = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState(''); const jumping = useRef(0);
  const [roll, setRoll] = useState<{ tile: Tile; done: boolean } | null>(null); const timer = useRef(0);
  const days = useMemo(() => {
    const by = new Map<string, EventItem[]>(); by.set(today, []);
    for (const e of events) { const d = e.day < today ? today : e.day; by.set(d, [...(by.get(d) ?? []), e]); }
    const spare = evergreen(today); let n = 0;
    return [...by.keys()].sort().slice(0, 21).map(day => {
      const list = tidy(by.get(day)!);
      // Places that paid come with a label, never ahead of the rest: order is start time only.
      const tiles: Tile[] = []; let last: Scene | '' = '';
      const ideas = [spare[n++ % spare.length], ideaFrom(list.map(x => x.e), day), ...(list.length < 6 ? [] : [spare[n++ % spare.length]])].filter((x): x is Idea => !!x);
      list.forEach((x, k) => {
        let scene = sceneFor(x.e); if (scene === last) scene = scene === 'club' ? 'festival' : scene === 'live' ? 'cocktail' : scene === 'fireworks' ? 'club' : scene === 'cocktail' ? 'live' : scene; last = scene;
        tiles.push({ kind: 'event', id: 'e' + x.e.id, e: x.e, times: x.times, scene, size: 'half' });
        if ((k === 1 || (k > 1 && (k - 1) % 5 === 0)) && ideas.length) { const i = ideas.shift()!; tiles.push({ kind: 'idea', id: 'i' + day + i.id, i, size: 'half' }); }
      });
      ideas.slice(0, list.length < 6 ? 2 : 0).forEach(i => tiles.push({ kind: 'idea', id: 'i' + day + i.id, i, size: 'half' }));
      // Rhythm: one big, two side by side, two side by side, repeat. An odd one out at the end goes wide, so there is never a hole.
      let k = 0; while (k < tiles.length) { const wide = tiles.length - k === 1 || (tiles.length - k !== 2 && (k === 0 || k % 5 === 0)); if (wide) { tiles[k].size = 'wide'; k++; } else { tiles[k].size = tiles[k + 1].size = k % 4 < 2 ? 'tall' : 'half'; k += 2; } }
      return { day, tiles, count: list.length, ...headline(day, today) };
    });
  }, [events, today]);
  const more = useMemo(() => evergreen(today).slice(0, 10), [today]);

  useEffect(() => { if (!on && days[0]) setOn(days[0].day); }, [days]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => { if (box.current && kept) box.current.scrollTop = kept; }, [days.length > 1]);
  const scrolled = () => {
    if (box.current) kept = box.current.scrollTop;
    if (Date.now() < jumping.current || !box.current) return; const top = box.current.scrollTop + 190; let cur = days[0]?.day ?? '';
    box.current.querySelectorAll<HTMLElement>('[data-day]').forEach(s => { if (s.offsetTop <= top) cur = s.dataset.day!; }); if (cur !== on) setOn(cur);
  };
  useEffect(() => { const b = bar.current?.querySelector<HTMLElement>('[aria-pressed="true"]'); if (b && bar.current) bar.current.scrollTo({ left: b.offsetLeft - 24, behavior: 'smooth' }); }, [on]);
  const jump = (d: string) => { const s = box.current?.querySelector<HTMLElement>(`[data-day="${d}"]`); if (!s) return; setOn(d); jumping.current = Date.now() + 900; box.current!.scrollTo({ top: s.offsetTop - (bar.current?.offsetHeight ?? 60) - 4 - (parseFloat(getComputedStyle(bar.current!).top) || 0), behavior: 'smooth' }); };
  // "Pick for me": flicks through what is on in the next few days and lands on one.
  const spin = () => {
    const pool = days.slice(0, 4).flatMap(d => d.tiles); if (!pool.length) return; window.clearTimeout(timer.current);
    let i = 0, prev = -1; const step = () => { let r = Math.floor(Math.random() * pool.length); if (r === prev && pool.length > 1) r = (r + 1) % pool.length; prev = r; const done = i >= 13; setRoll({ tile: pool[r], done }); try { navigator.vibrate?.(done ? 30 : 5); } catch { /* no haptics */ } if (!done) { i++; timer.current = window.setTimeout(step, 60 + i * i * 1.5); } }; step();
  };
  const open = (t: Tile) => t.kind === 'event' ? onEvent(t.e) : onIdea(t.i);
  const face = (t: Tile) => t.kind === 'event' ? { scene: t.scene, tag: '', title: t.e.title.replace(/\s*\((early|late|noon|\d+ ?[ap]m)[^)]*\)\s*$/i, ''), sub: `${t.e.venue} · ${t.times}` } : { scene: t.i.scene, tag: t.i.mood, title: t.i.title, sub: '' };
  const card = (t: Tile) => { const f = face(t); return (
    <div key={t.id} className={`tile ${t.size}${t.kind === 'idea' ? ' idea' : ''}`}>
      <button className="tilebtn" onClick={() => open(t)} aria-label={`${f.tag ? f.tag + ': ' : ''}${f.title}${f.sub ? ', ' + f.sub : ''}`}>
        <span className="tilepic"><img src={sceneUrl(f.scene)} alt="" loading="lazy" decoding="async" style={framing(t.id)} /></span>
        <span className="tiletext">{f.tag && <span className="mood">{f.tag}</span>}{t.kind === 'event' && t.e.featured && <span className="mood">Featured</span>}<b>{f.title}</b>{f.sub && <small>{f.sub}</small>}</span>
      </button>
      {t.kind === 'event' && t.e.url && t.size === 'wide' && <button className="tiletix" onClick={() => openLink(t.e.url!)}>{Icon.ticket}Get tickets</button>}
    </div>); };
  const r = roll && face(roll.tile);
  return (
    <div className="screen discover" ref={box} onScroll={scrolled}>
      <div className="row" style={{ justifyContent: 'space-between', padding: '0 16px' }}>
        <div className="col" style={{ gap: 2 }}><h1 className="h1">Discover</h1><span className="muted" style={{ fontSize: 14 }}>What's good in {city}</span></div>
        <button className="pickme" onClick={spin}><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"><rect x="4" y="4" width="16" height="16" rx="4.500" transform="rotate(-10 12 12)" /><g fill="currentColor" stroke="none"><circle cx="8.800" cy="9.700" r="1.400" /><circle cx="12" cy="12" r="1.400" /><circle cx="15.200" cy="14.300" r="1.400" /></g></svg>Pick for me</button>
      </div>
      <div className="daybar" ref={bar}>{days.map(d => <button key={d.day} className="chip filter" aria-pressed={on === d.day} onClick={() => jump(d.day)}>{d.short}</button>)}</div>
      {days.map(d => (
        <section key={d.day} data-day={d.day} className="dayset">
          <div className="dayhead"><h2>{d.big}</h2><span className="muted">{d.sub}{d.count > 0 && ` · ${d.count} ${d.count === 1 ? 'thing' : 'things'} on`}</span></div>
          {d.count === 0 && ready && <p className="muted" style={{ fontSize: 14, lineHeight: 1.5, padding: '0 6px 12px' }}>Nothing on the calendar yet. A good excuse to make your own plan.</p>}
          <div className="tiles">{d.tiles.map(card)}</div>
        </section>))}
      <section className="dayset">
        <div className="dayhead"><h2>Any night</h2><span className="muted">For when nothing is planned</span></div>
        <div className="tiles">{more.map((i, k) => card({ kind: 'idea', id: 'x' + i.id, i, size: k === 0 || k === 5 ? 'wide' : 'tall' }))}</div>
      </section>
      {roll && r && <div className="rollwrap" role="dialog" aria-label="Pick for me">
        <button className="scrim" aria-label="Close" style={{ border: 0, width: '100%' }} onClick={() => { window.clearTimeout(timer.current); setRoll(null); }} />
        <div className={'rollcard' + (roll.done ? ' done' : '')}>
          <span className="tilepic"><img src={sceneUrl(r.scene)} alt="" style={framing(roll.tile.id)} /></span>
          <span className="tiletext" aria-live={roll.done ? 'polite' : 'off'}>{r.tag && <span className="mood">{r.tag}</span>}<b>{r.title}</b>{r.sub && <small>{r.sub}{roll.tile.kind === 'event' ? ` · ${headline(roll.tile.e.day, today).short}` : ''}</small>}</span>
        </div>
        <div className="rollbtns" style={{ visibility: roll.done ? 'visible' : 'hidden' }}><button className="btn gold" onClick={() => { const t = roll.tile; setRoll(null); open(t); }}>Let's do it</button><button className="btn ghost" onClick={spin}>Pick again</button></div>
      </div>}
    </div>
  );
}
