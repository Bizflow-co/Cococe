import { useEffect, useState } from 'react';

/*
 * Installable app (PWA): the store installs as "Max Computer", the dashboard (/admin) as "Max Computer Admin".
 * The service worker (public/sw.js) only runs in the built app, not in `npm run dev`.
 */

/** The dashboard gets its own manifest, so it installs as a separate app that opens on /admin. */
export function setupPwa(isDashboard) {
  const link = document.querySelector('link[rel="manifest"]');
  if (link && isDashboard) link.href = '/admin.webmanifest';
  const theme = document.querySelector('meta[name="theme-color"]');
  if (theme && isDashboard) theme.content = '#111111';

  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    });
  }
}

// Chrome / Edge / Android fire this once the app can be installed; we keep it for our own button.
let deferred = null;
const listeners = new Set();
const notify = () => listeners.forEach((l) => l());
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    notify();
  });
}

const standalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
const isIos = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = () => /android/i.test(navigator.userAgent);
/** A phone or tablet (where "Add to Home Screen" makes sense). */
export const isMobileDevice = () =>
  isIos() || isAndroid() || /mobile/i.test(navigator.userAgent);

/**
 * Which instructions to show when the browser has no install prompt ready:
 * 'ios' (Safari: Share → Add to Home Screen), 'android' (browser menu → Add to Home screen) or 'other'.
 */
export const homeScreenHelp = () => (isIos() ? 'ios' : isAndroid() ? 'android' : 'other');
/** Already opened from the home screen (installed). */
export const isInstalled = () => typeof window !== 'undefined' && standalone();

/**
 * { can, ios, install }: `can` = show an "Install app" button. On iPhone/iPad there is no install
 * prompt, so `ios` is true and the button should explain "Share → Add to Home Screen".
 */
export function useInstall() {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => listeners.delete(l);
  }, []);
  if (typeof window === 'undefined' || standalone()) return { can: false, ios: false };
  const ios = isIos() && !deferred;
  return {
    can: Boolean(deferred) || ios,
    ios,
    prompt: Boolean(deferred), // the browser's own install dialog is ready
    install: async () => {
      if (!deferred) return false;
      deferred.prompt();
      const { outcome } = await deferred.userChoice;
      deferred = null;
      notify();
      return outcome === 'accepted';
    },
  };
}

/** true while the device has no connection (for an "offline" notice). */
export function useOnline() {
  const [on, setOn] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const up = () => setOn(true);
    const down = () => setOn(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  return on;
}
