// Firebase setup (step 1: initialise only; no Firebase service is used yet).
// The project's settings come from client/.env (see client/.env.example), never from the code.
import { initializeApp, getApps } from 'firebase/app';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

// Start Firebase only once the settings are filled in, so the store keeps working without them.
// getApps() stops a second start when Vite reloads this file during development.
export const firebaseApp = firebaseConfig.apiKey
  ? getApps()[0] || initializeApp(firebaseConfig)
  : null;

if (!firebaseApp && import.meta.env.DEV) console.info('Firebase is off: set VITE_FIREBASE_* in client/.env');
