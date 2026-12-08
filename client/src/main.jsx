import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import Storefront from './pages/Storefront.jsx';
import './style.css';
import './features.css';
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

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {isDashboard ? <App /> : <Storefront />}
    <DialogHost />
  </React.StrictMode>,
);
