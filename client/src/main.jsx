import React, { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
// Pages load on demand, but their styles are loaded here first, so COCOCE's theme (below) always wins.
import './cococe-docs.css';
import './proforma-designs.css';
import './pages/payroll.css';
import './workshop.css';
import './assistant.css';
import './style.css';
import './features.css';
import './shop-features.css';
import './store.css';
import './store-checkout.css';
import './account.css';
import './brand.css';
import './documents.css';
import './cococe.css';
import './admin-cococe.css';
import './responsive.css';
import { setupPwa } from './pwa.js';
import { DialogHost } from './dialog.jsx';
import { setupResponsiveTables } from './responsiveTables.js';
import './firebase.js';

// The public online store is the front page. The staff/admin dashboard lives at /admin.
const isDashboard = /^\/admin(\/|$)/.test(location.pathname);
setupPwa(isDashboard);
setupResponsiveTables();

// Shoppers never download the admin app, and staff never download the store.
const App = lazy(() => import('./App.jsx'));
const Storefront = lazy(() => import('./pages/Storefront.jsx'));

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Suspense fallback={null}>{isDashboard ? <App /> : <Storefront />}</Suspense>
    <DialogHost />
  </React.StrictMode>,
);
