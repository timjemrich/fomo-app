// The two moments worth feeling: you said you are going, and you made it.
import { useEffect, useRef, useState } from 'react';
import { SAMPLE_QR } from './qr';
import type { Photo } from './photos';
import { Pic } from './Pic';
export interface MomentInfo { stage: 'going' | 'in'; venue: string; title?: string; kind: string; when?: number; photo: Photo | null; perk?: string; seen?: boolean }   // perk: only in the demo, until a real venue offers one; seen: already torn open, just show the code

// One ragged line, used twice: the bottom of the ticket and the top of the piece that rips off it fit together exactly.
const EDGE = Array.from({ length: 31 }, (_, i) => [i / 30 * 100, 2 + (i % 2 ? 4 : 0) + (i * 7 % 5) * .6] as const);
const KEEP = `polygon(0 0,100% 0,${[...EDGE].reverse().map(([x, y]) => `${x.toFixed(1)}% calc(100% - ${y.toFixed(1)}px)`).join(',')})`;
const RIP = `polygon(${EDGE.map(([x, y]) => `${x.toFixed(1)}% ${(10 - y).toFixed(1)}px`).join(',')},100% 100%,0 100%)`;
const TEAR = 1050;   // the ticket lands, a beat to read it, then it rips

export default function Moment({ m, day = '', entries, quiet, onClose, onArrive }: { m: MomentInfo; day?: string; entries: number; quiet: boolean; onClose: () => void; onArrive?: () => void }) {
  const fx = useRef<HTMLCanvasElement>(null); const main = useRef<HTMLButtonElement>(null); const inside = m.stage === 'in';
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches; const [rip, setRip] = useState<0 | 1 | 2>(calm || m.seen || inside ? 2 : 0);   // whole, ripping, open
  useEffect(() => { if (inside) setRip(2); if (rip || inside) return; const t = [setTimeout(() => { setRip(1); try { navigator.vibrate?.([8, 40, 8, 40, 8, 40, 30]); } catch { /* no haptics */ } }, TEAR), setTimeout(() => setRip(2), TEAR + 1000)]; return () => t.forEach(clearTimeout); }, [m.stage]);
  useEffect(() => {
    main.current?.focus({ preventScroll: true }); if (m.seen && !inside) return; try { navigator.vibrate?.(inside ? [20, 60, 40] : 15); } catch { /* no haptics */ }
    const c = fx.current, g = c?.getContext('2d'); if (!c || !g || calm) return;
    const W = c.clientWidth, H = c.clientHeight, d = Math.min(2, devicePixelRatio || 1); c.width = W * d; c.height = H * d; g.scale(d, d);
    const bits = Array.from({ length: inside ? 150 : 46 }, (_, i) => { const a = -Math.PI / 2 + (Math.random() - .5) * (inside ? 2.3 : 2), s = (inside ? 9 : 5) + Math.random() * (inside ? 11 : 7); return { x: W / 2 + (Math.random() - .5) * (inside ? 90 : 240), y: H * (inside ? .52 : .56), vx: Math.cos(a) * s, vy: Math.sin(a) * s, r: Math.random() * 6, w: (Math.random() - .5) * .35, k: i % 3, z: (inside ? 5 : 3.5) + Math.random() * 6, c: (inside ? ['#E3B764', '#EE7B35', '#C8401F', '#FFF4DC', '#8A9A62'] : ['#FCF9F2', '#E3B764', '#FCF9F2', '#F1DFB4', '#C8401F'])[i % 5] }; });
    let id = 0, n = 0; const tick = () => {
      g.clearRect(0, 0, W, H); n++; let alive = false;
      for (const b of bits) { b.vy += .3; b.vx *= .985; b.x += b.vx; b.y += b.vy; b.r += b.w; if (b.y < H + 20) alive = true; g.save(); g.translate(b.x, b.y); g.rotate(b.r); g.globalAlpha = Math.max(0, 1 - n / 200); g.fillStyle = b.c; if (b.k === 0) { g.beginPath(); g.arc(0, 0, b.z / 2, 0, 7); g.fill(); } else if (b.k === 1) g.fillRect(-b.z, -b.z * .3, b.z * 2, b.z * .6); else { g.beginPath(); g.roundRect(-b.z, -b.z * .6, b.z * 2, b.z * 1.2, 2.5); g.fill(); } g.restore(); }
      if (alive && n < 200) id = requestAnimationFrame(tick); else g.clearRect(0, 0, W, H);
    };
    const wait = window.setTimeout(() => { id = requestAnimationFrame(tick); }, inside ? 260 : TEAR + 180); return () => { clearTimeout(wait); cancelAnimationFrame(id); };
  }, [m.stage]);
  const date = new Date(Date.now() + (m.when ?? 0) * 864e5).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  return (
    <div className={'moment ' + m.stage} role="dialog" aria-modal="true" aria-label={inside ? `You're in at ${m.venue}` : `You're going to ${m.venue}`}>
      <div className="momenttop"><h1 key={m.stage}>{inside ? "You're in" : "You're going"}</h1><p>{inside ? `+1 entry. That makes ${entries}.` : quiet ? 'Ghost mode is on. Nobody sees your name.' : `It's on your calendar${day ? ` for ${day.replace(/^on /, '')}` : ''}, and your friends can see it.`}</p></div>
      <div className="stubwrap"><div className={'bigtix r' + rip + (m.seen && !inside ? ' still' : '')}>
        <div className="tixtop"><Pic p={m.photo} eager /><div className="tixname"><b>{m.title?.replace(/\s*\([^)]*\)\s*$/, '') || m.venue}</b><small>{m.title ? m.venue : m.kind} · {date}</small></div></div>
        <div className="perf" aria-hidden="true" style={{ clipPath: KEEP }}><i /></div>
        <div className="under">
          {m.perk ? <div className="stub gold side"><span className="qr"><svg role="img" aria-label="Sample code" viewBox="0 0 21 21" shapeRendering="crispEdges"><path fill="#26241D" d={SAMPLE_QR} /></svg></span><span className="col" style={{ gap: 5, alignItems: 'flex-start', textAlign: 'left' }}><b>{m.perk}</b><span>Show this at the bar{m.when ? `, ${date.split(',')[0]}` : ''}</span><em>SAMPLE</em></span></div>
            : inside ? <div className="stub gold"><span>Entry</span><b style={{ fontSize: 58, lineHeight: 1 }}>{entries}</b><span>{new Date().toLocaleDateString('en-US', { month: 'long' })} drawing</span></div>
            : <div className="stub gold"><b style={{ fontSize: 34 }}>+1 entry</b><span>Be there {day ? day + ' for ' : ''}3 minutes and it counts.</span></div>}
          {rip < 2 && <div className="stub cover" style={{ clipPath: RIP }} aria-hidden="true"><b>Admit one</b><span>{date}</span></div>}
        </div>
      </div></div>
      <div className="momentbtns">
        <button ref={main} className={'btn ' + (inside ? 'gold' : 'cream')} onClick={onClose}>{inside ? 'See the crowd' : 'Done'}</button>
        {!inside && onArrive && <button className="btn plain" onClick={onArrive}>Walk in (demo)</button>}
      </div>
      <canvas ref={fx} aria-hidden="true" />
    </div>
  );
}
