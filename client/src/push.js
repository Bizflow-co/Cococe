// Push notifications in the dashboard (Firebase Cloud Messaging), step 3.
// "Turn on notifications" asks the browser for permission, gets this device's token from Firebase
// and saves it on the server, which then sends alerts (new online orders, new orders with deposit).
// The service worker (public/sw.js) shows them, even when the dashboard is closed.
import { useEffect, useState } from 'react';
import { getToken, deleteToken } from 'firebase/messaging';
import { messaging } from './firebase.js';
import { api } from './lib.js';

const VAPID_KEY = import.meta.env.VITE_FIREBASE_VAPID_KEY;
const SAVED = 'pushToken'; // this device's token, while notifications are on

async function worker() {
  // the built app registers /sw.js at start; in `npm run dev` it is registered here
  return (await navigator.serviceWorker.getRegistration('/')) || navigator.serviceWorker.register('/sw.js');
}

/** Turns notifications on for this device and the signed-in user. Throws a readable message. */
export async function turnOnPush() {
  const m = await messaging;
  if (!m || !VAPID_KEY) throw new Error('Notifications are not available on this device.');
  const allowed = await Notification.requestPermission();
  if (allowed !== 'granted')
    throw new Error('Notifications are blocked. Allow them for this site in the browser settings.');
  const token = await getToken(m, { vapidKey: VAPID_KEY, serviceWorkerRegistration: await worker() });
  await api('/push/register', { method: 'POST', body: { token } });
  localStorage.setItem(SAVED, token);
}

/** Gets this device's current token and saves it on the server again (silently). */
async function refreshPush() {
  const m = await messaging;
  if (!m || !VAPID_KEY) return;
  const token = await getToken(m, { vapidKey: VAPID_KEY, serviceWorkerRegistration: await worker() });
  await api('/push/register', { method: 'POST', body: { token } });
  localStorage.setItem(SAVED, token);
}

/**
 * Turns them off on this device: only when the user clicks "Turn off notifications"
 * (logging out keeps them on, so the device still gets the shop's alerts). Never throws.
 */
export async function turnOffPush() {
  const token = localStorage.getItem(SAVED);
  if (!token) return;
  localStorage.removeItem(SAVED);
  await api('/push/unregister', { method: 'POST', body: { token } }).catch(() => {});
  const m = await messaging;
  if (m) await deleteToken(m).catch(() => {});
}

/**
 * { ready, on, setOn }: `ready` = this browser can get notifications and the server can send them
 * (otherwise the dashboard shows no button). `on` = turned on for this device.
 */
export function usePush() {
  const [state, setState] = useState({ ready: false, on: Boolean(localStorage.getItem(SAVED)) });
  useEffect(() => {
    let live = true;
    (async () => {
      if (!VAPID_KEY || !('Notification' in window) || !('serviceWorker' in navigator)) return;
      if (!(await messaging)) return;
      const { configured } = await api('/push/status').catch(() => ({}));
      if (!live || !configured) return;
      const on = Boolean(localStorage.getItem(SAVED)) && Notification.permission === 'granted';
      setState({ ready: true, on });
      // Still on: register again (the browser may have changed the token, or the server forgot it),
      // so notifications stay on until the user turns them off.
      if (on) await refreshPush().catch(() => {});
    })();
    return () => {
      live = false;
    };
  }, []);
  return { ...state, setOn: (on) => setState((s) => ({ ...s, on })) };
}
