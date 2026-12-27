import type { Level } from './data';
import { levelStep } from './data';
export function Meter({ level, width }: { level: Level; width?: number }) {
  const n = levelStep(level);
  return <span className="meter" aria-hidden="true" style={width ? { width } : undefined}>{[0, 1, 2, 3].map(i => <span key={i} className={i < n ? 'on' : ''} />)}</span>;
}
export function Avatar({ initials, src, size = 36, overlap = false }: { initials: string; src?: string; size?: number; overlap?: boolean }) {
  return <span className={'avatar' + (src ? ' photo' : '')} aria-hidden="true" style={{ width: size, height: size, marginLeft: overlap ? -10 : 0, ...(src ? { backgroundImage: `url(${src})` } : {}) }}>{src ? '' : initials}</span>;
}
const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
export const Icon = {
  map: <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" {...stroke}><path d="M9 4L3 6.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5L9 4z" /><path d="M9 4v13.5M15 6.5V20" /></svg>,
  discover: <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" {...stroke}><rect x="3.500" y="3.500" width="9" height="11" rx="2.200" /><rect x="15.500" y="3.500" width="5" height="6" rx="1.800" /><rect x="15.500" y="12.500" width="5" height="8" rx="1.800" /><rect x="3.500" y="17.500" width="9" height="3" rx="1.500" /></svg>,
  friends: <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" {...stroke}><circle cx="9" cy="9" r="3.5" /><path d="M2.5 19c.6-3.2 3.2-5 6.5-5s5.9 1.8 6.5 5" /><circle cx="17" cy="8" r="2.5" /><path d="M17.5 13.5c2.2.3 3.7 1.8 4 4" /></svg>,
  you: <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" {...stroke}><circle cx="12" cy="8.5" r="4" /><path d="M4 20c1-3.8 4-6 8-6s7 2.2 8 6" /></svg>,
  search: <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" {...stroke} strokeWidth={2}><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>,
  cal: <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" {...stroke}><rect x="4" y="5.5" width="16" height="14" rx="3" /><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" /></svg>,
  plans: <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" {...stroke}><rect x="4" y="5.5" width="16" height="14" rx="3" /><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4M8.500 14.500l2.300 2.300 4.700-4.600" /></svg>,
  ticket: <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" {...stroke} strokeWidth={1.9}><path d="M4 8.500a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v1.700a1.800 1.800 0 0 0 0 3.600v1.700a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-1.700a1.800 1.800 0 0 0 0-3.600z" /><path d="M14.500 7v2M14.500 11v2M14.500 15v2" /></svg>,
  lock: <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" {...stroke} strokeWidth={2}><rect x="5" y="10.5" width="14" height="10" rx="2.5" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></svg>,
  share: <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" {...stroke} strokeWidth={2}><path d="M12 15V4M8 7.5L12 3.5l4 4M5 12v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" /></svg>,
  gear: <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" {...stroke} strokeWidth={1.8}><circle cx="12" cy="12" r="3.2" /><path d="M19.2 13.6a7.4 7.4 0 0 0 0-3.2l2-1.5-2-3.4-2.3.9a7.4 7.4 0 0 0-2.8-1.6L13.7 2.4h-3.4l-.4 2.4a7.4 7.4 0 0 0-2.8 1.6l-2.300-.9-2 3.4 2 1.500a7.400 7.400 0 0 0 0 3.200l-2 1.500 2 3.400 2.300-.9a7.400 7.400 0 0 0 2.800 1.600l.4 2.400h3.400l.4-2.400a7.400 7.400 0 0 0 2.800-1.600l2.300.9 2-3.400-2-1.500z" /></svg>,
  sun: <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" {...stroke} strokeWidth={1.8}><circle cx="12" cy="12" r="4" /><path d="M12 2.500v2.500M12 19v2.500M2.500 12h2.500M19 12h2.500M5.300 5.300l1.800 1.800M16.900 16.900l1.800 1.800M5.300 18.700l1.800-1.800M16.900 7.100l1.800-1.800" /></svg>,
  moon: <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" {...stroke} strokeWidth={1.8}><path d="M20 14.500A8 8 0 0 1 9.500 4a8 8 0 1 0 10.500 10.500z" /></svg>,
  chev: <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" {...stroke} strokeWidth={2}><path d="M9 6l6 6-6 6" /></svg>,
};
