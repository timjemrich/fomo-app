// A real picture, or whatever the page shows instead when there is none (or it will not load).
import { useState, type ReactNode } from 'react';
import { markBroken, type Photo } from './photos';
export function Pic({ p, children, eager, className = 'pic', ratio }: { p: Photo | null; children?: ReactNode; eager?: boolean; className?: string; ratio?: number }) {
  const [bad, setBad] = useState(''); const [ok, setOk] = useState(false);
  if (!p || bad === p.url) return <>{children}</>;
  // Posters are read from the top, photos from the middle.
  return <span className={className + (ok ? ' ok' : '')} style={ratio ? { aspectRatio: String(ratio), '--r': ratio } as React.CSSProperties : undefined}><img src={p.url} alt="" loading={eager ? 'eager' : 'lazy'} decoding="async" referrerPolicy="no-referrer" style={{ objectPosition: p.ratio < .95 ? '50% 12%' : '50% 45%' }} onLoad={() => setOk(true)} onError={() => { markBroken(p.url); setBad(p.url); }} /></span>;
}
