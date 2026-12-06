import { useEffect, useRef } from 'react';

// Must match IDLE_MINUTES in auth.js (the server ends unused logins after the same time).
export const IDLE_MINUTES = 10;

const KEY = 'kn_last_activity';
const EVENTS = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll', 'wheel'];

const readLast = () => {
  try {
    return Number(localStorage.getItem(KEY)) || 0;
  } catch {
    return 0;
  }
};
const writeLast = (t) => {
  try {
    localStorage.setItem(KEY, String(t));
  } catch {}
};

/**
 * Auto logout: calls `onTimeout` after IDLE_MINUTES without mouse, keyboard or touch.
 * The last activity is shared between tabs, so using the app in one tab keeps the others logged in.
 */
export function useIdleLogout(active, onTimeout) {
  const cb = useRef(onTimeout);
  cb.current = onTimeout;

  useEffect(() => {
    if (!active) return;
    const limit = IDLE_MINUTES * 60000;
    let last = Date.now();
    let fired = false;
    writeLast(last);

    const mark = () => {
      const now = Date.now();
      if (now - last < 5000) return; // at most one write every 5 s
      last = now;
      writeLast(now);
    };
    const check = () => {
      if (fired) return;
      if (Date.now() - Math.max(readLast(), last) >= limit) {
        fired = true;
        cb.current();
      }
    };
    EVENTS.forEach((e) => window.addEventListener(e, mark, { passive: true }));
    // a phone or background tab that wakes up is checked straight away
    document.addEventListener('visibilitychange', check);
    const t = setInterval(check, 5000);
    return () => {
      EVENTS.forEach((e) => window.removeEventListener(e, mark));
      document.removeEventListener('visibilitychange', check);
      clearInterval(t);
    };
  }, [active]);
}
