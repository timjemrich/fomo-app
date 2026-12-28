// The two moments worth feeling: you said you are going, and you made it.
import { useEffect, useRef } from 'react';
import { SAMPLE_QR } from './qr';
import type { Photo } from './photos';
import { Pic } from './Pic';
export interface MomentInfo { stage: 'going' | 'in'; venue: string; title?: string; kind: string; when?: number; photo: Photo | null; perk?: string }   // perk: only in the demo, until a real venue offers one

export default function Moment({ m, day = '', entries, quiet, onClose, onArrive, onShare }: { m: MomentInfo; day?: string; entries: number; quiet: boolean; onClose: () => void; onArrive?: () => void; onShare: () => void }) {
  const fx = useRef<HTMLCanvasElement>(null); const main = useRef<HTMLButtonElement>(null); const inside = m.stage === 'in';
  useEffect(() => {
    main.current?.focus({ preventScroll: true }); try { navigator.vibrate?.(inside ? [20, 60, 40] : 15); } catch { /* no haptics */ }
    const c = fx.current, g = c?.getContext('2d'); if (!c || !g || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const W = c.clientWidth, H = c.clientHeight, d = Math.min(2, devicePixelRatio || 1); c.width = W * d; c.height = H * d; g.scale(d, d);
    const bits = Array.from({ length: inside ? 150 : 34 }, (_, i) => { const a = -Math.PI / 2 + (Math.random() - .5) * (inside ? 2.3 : 1.5), s = (inside ? 9 : 6) + Math.random() * (inside ? 11 : 6); return { x: W / 2 + (Math.random() - .5) * 90, y: H * (inside ? .52 : .6), vx: Math.cos(a) * s, vy: Math.sin(a) * s, r: Math.random() * 6, w: (Math.random() - .5) * .35, k: i % 3, z: 5 + Math.random() * 6, c: ['#E3B764', '#EE7B35', '#C8401F', '#FFF4DC', '#8A9A62'][i % 5] }; });
    let id = 0, n = 0; const tick = () => {
      g.clearRect(0, 0, W, H); n++; let alive = false;
      for (const b of bits) { b.vy += .3; b.vx *= .985; b.x += b.vx; b.y += b.vy; b.r += b.w; if (b.y < H + 20) alive = true; g.save(); g.translate(b.x, b.y); g.rotate(b.r); g.globalAlpha = Math.max(0, 1 - n / 200); g.fillStyle = b.c; if (b.k === 0) { g.beginPath(); g.arc(0, 0, b.z / 2, 0, 7); g.fill(); } else if (b.k === 1) g.fillRect(-b.z, -b.z * .3, b.z * 2, b.z * .6); else { g.beginPath(); g.roundRect(-b.z, -b.z * .6, b.z * 2, b.z * 1.2, 2.5); g.fill(); } g.restore(); }
      if (alive && n < 200) id = requestAnimationFrame(tick); else g.clearRect(0, 0, W, H);
    };
    const wait = window.setTimeout(() => { id = requestAnimationFrame(tick); }, inside ? 260 : 420); return () => { clearTimeout(wait); cancelAnimationFrame(id); };
  }, [m.stage]);
  return (
    <div className={'moment ' + m.stage} role="dialog" aria-modal="true" aria-label={inside ? `You're in at ${m.venue}` : `You're going to ${m.venue}`}>
      <div className="momenttop"><h1 key={m.stage}>{inside ? "You're in" : "You're going"}</h1><p>{inside ? `+1 entry. That makes ${entries}.` : quiet ? 'Ghost mode is on. Nobody sees your name.' : `It's on your calendar${day ? ` for ${day.replace(/^on /, '')}` : ''}. Your close friends can see it.`}</p></div>
      <div className="stubwrap"><div className="bigtix">
        <div className="tixtop"><Pic p={m.photo} eager /><div className="tixname"><b>{m.title ?? m.venue}</b><small>{m.title ? m.venue : m.kind} · {new Date(Date.now() + (m.when ?? 0) * 864e5).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}</small></div></div>
        <div className="perf" aria-hidden="true"><i /></div>
        {!inside ? <div className="stub"><svg aria-hidden="true" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#B23A17" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M7 11V8a5 5 0 0 1 10 0v3M6.500 11h11a1.500 1.500 0 0 1 1.500 1.500v6a1.500 1.500 0 0 1-1.500 1.500h-11A1.500 1.500 0 0 1 5 18.500v-6A1.500 1.500 0 0 1 6.500 11zM12 14.500v2" /></svg><b>{m.perk ? "Something's waiting" : 'Your entry is waiting'}</b><span>{m.perk ? `Walk in${day ? ' ' + day : ''} and it opens.` : `Be there ${day ? day + ' for ' : ''}3 minutes and it counts.`}</span></div>
          : m.perk ? <div className="stub gold side"><span className="qr"><svg role="img" aria-label="Sample code" viewBox="0 0 21 21" shapeRendering="crispEdges"><path fill="#26241D" d={SAMPLE_QR} /></svg></span><span className="col" style={{ gap: 5, alignItems: 'flex-start', textAlign: 'left' }}><b>{m.perk}</b><span>Show this at the bar</span><em>SAMPLE</em></span></div>
          : <div className="stub gold"><span>Entry</span><b style={{ fontSize: 58, lineHeight: 1 }}>{entries}</b><span>{new Date().toLocaleDateString('en-US', { month: 'long' })} drawing</span></div>}
      </div></div>
      <div className="momentbtns">
        {inside ? <button ref={main} className="btn gold" onClick={onClose}>See the crowd</button> : onArrive ? <button ref={main} className="btn gold" onClick={onArrive}>Walk in (demo)</button> : <button ref={main} className="btn gold" onClick={onShare}>Tell your friends</button>}
        {!inside && <button className="btn plain" onClick={onClose}>Done</button>}
      </div>
      <canvas ref={fx} aria-hidden="true" />
    </div>
  );
}
