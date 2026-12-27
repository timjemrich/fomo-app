// The little people from the map, up close: a couple for a date, a gang for a night out. They dance where they stand.
import { useEffect, useRef } from 'react';
import { person } from './crowd';
import { hash } from './scenes';
export function Folk({ n, seed, live }: { n: number; seed: string; live: boolean }) {
  const el = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const box = el.current; if (!box || !live) return; const h = hash(seed);
    for (let i = 0; i < n; i++) { const k = (h + i * 5) % 28; const one = document.createElement('span'); [0, 1].forEach(a => { const c = person(k, a as 0 | 1, false, 9); c.className = a ? 'up' : 'down'; one.appendChild(c); }); one.style.animationDelay = `${-(i * 137) % 900}ms`; one.style.setProperty('--d', `${-(i * 610) % 3600}ms`); box.appendChild(one); }
    return () => { box.innerHTML = ''; };
  }, [n, seed, live]);
  return <span className="folk" ref={el} aria-hidden="true" />;
}
