// Pull a bottom sheet down to close it, the way iOS sheets work.
// The whole sheet follows the finger, the dimmed backdrop fades with it, a long pull or a quick flick closes it,
// and a short pull springs back. If the sheet's content is scrolled, it scrolls normally until it reaches the top;
// pulling further down from there starts moving the sheet instead of stretching the content.
import { useCallback, useRef } from 'react';

const SKIP = 'input, textarea, select, [data-nodrag], .cropframe';   // controls that need their own drags

export function useSheetDrag(onClose: () => void) {
  const close = useRef(onClose); close.current = onClose;
  const undo = useRef<(() => void) | null>(null);
  return useCallback((el: HTMLDivElement | null) => {
    undo.current?.(); undo.current = null;
    if (!el) return;
    const scrim = el.previousElementSibling instanceof HTMLElement && el.previousElementSibling.classList.contains('scrim') ? el.previousElementSibling : null;
    let y0 = 0, x0 = 0, last = 0, lastT = 0, speed = 0, dy = 0, on = false, live = false, closing = false;
    const set = (d: number, animate: boolean) => {
      const ease = animate ? 'transform .26s cubic-bezier(.2,.85,.25,1)' : 'none';
      el.style.transition = ease; el.style.transform = d > 0 ? `translate3d(0, ${d}px, 0)` : '';
      if (scrim) { scrim.style.transition = animate ? 'opacity .26s ease' : 'none'; scrim.style.opacity = d > 0 ? String(Math.max(0, 1 - d / Math.max(1, el.offsetHeight))) : ''; }
    };
    const start = (e: TouchEvent) => {
      live = e.touches.length === 1 && !closing && !(e.target instanceof Element && e.target.closest(SKIP));
      on = false; dy = 0; speed = 0;
      if (live) { y0 = last = e.touches[0].clientY; x0 = e.touches[0].clientX; lastT = performance.now(); }
    };
    const move = (e: TouchEvent) => {
      if (!live) return;
      const y = e.touches[0].clientY, x = e.touches[0].clientX;
      if (!on) {
        // Start moving the sheet only for a downward pull while its content is at the very top.
        if (el.scrollTop > 0) { y0 = y; x0 = x; return; }
        const d = y - y0;
        if (d < 0 || Math.abs(x - x0) > Math.abs(d)) { if (d < -4) y0 = y; return; }
        if (d < 4) { if (e.cancelable) e.preventDefault(); return; }   // holds off the rubber-band stretch while deciding
        on = true; y0 = y; el.style.animation = 'none'; el.style.willChange = 'transform';
      }
      if (e.cancelable) e.preventDefault();
      dy = Math.max(0, y - y0);
      const now = performance.now(); const dt = now - lastT; if (dt > 0) speed = 0.7 * ((y - last) / dt) + 0.3 * speed;
      last = y; lastT = now;
      set(dy, false);
    };
    const end = () => {
      if (!live || !on) { live = false; return; }
      live = false; on = false;
      const h = el.offsetHeight;
      if (dy > Math.min(180, h * 0.3) || (speed > 0.55 && dy > 24)) {
        closing = true; set(h + 40, true);
        window.setTimeout(() => {
          close.current();
          // If the same sheet is shown again straight away (a sub-page going back), start it clean.
          requestAnimationFrame(() => { closing = false; if (el.isConnected) { el.style.transition = 'none'; el.style.transform = ''; el.style.willChange = ''; if (scrim) { scrim.style.transition = 'none'; scrim.style.opacity = ''; } } });
        }, 230);
      } else { set(0, true); window.setTimeout(() => { if (!on) el.style.willChange = ''; }, 300); }
    };
    const hold = (e: TouchEvent) => { if (e.cancelable) e.preventDefault(); };   // nothing behind the sheet scrolls
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end); el.addEventListener('touchcancel', end);
    scrim?.addEventListener('touchmove', hold, { passive: false });
    undo.current = () => {
      el.removeEventListener('touchstart', start); el.removeEventListener('touchmove', move); el.removeEventListener('touchend', end); el.removeEventListener('touchcancel', end);
      scrim?.removeEventListener('touchmove', hold);
    };
  }, []);
}
