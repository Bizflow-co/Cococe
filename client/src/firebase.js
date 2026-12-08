// Firebase setup.
// Step 1: initialise the app. Step 2: connect Analytics and push notifications (Cloud Messaging).
// The project's settings come from client/.env (see client/.env.example), never from the code.
import { initializeApp, getApps } from 'firebase/app';
import { getAnalytics, isSupported as analyticsSupported } from 'firebase/analytics';
import { getMessaging, isSupported as messagingSupported } from 'firebase/messaging';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
};

// Start Firebase only once the settings are filled in, so the store keeps working without them.
// getApps() stops a second start when Vite reloads this file during development.
export const firebaseApp = firebaseConfig.apiKey
  ? getApps()[0] || initializeApp(firebaseConfig)
  : null;

if (!firebaseApp && import.meta.env.DEV) console.info('Firebase is off: set VITE_FIREBASE_* in client/.env');

// Analytics and push notifications only work in some browsers (not in private mode or old
// browsers), so each is a promise of the service, or of null where it can't run.
export const analytics = firebaseApp && firebaseConfig.measurementId
  ? analyticsSupported().then((ok) => (ok ? getAnalytics(firebaseApp) : null)).catch(() => null)
  : Promise.resolve(null);

export const messaging = firebaseApp
  ? messagingSupported().then((ok) => (ok ? getMessaging(firebaseApp) : null)).catch(() => null)
  : Promise.resolve(null);
