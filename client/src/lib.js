import { createContext, useContext } from 'react';

/* ---------------- API ---------------- */

export class AuthError extends Error {}

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => {
  onUnauthorized = fn;
};

export async function api(path, opts = {}) {
  const res = await fetch('/api' + path, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  }).catch(() => {
    // no connection: a clear message instead of the browser's "Failed to fetch"
    throw new Error(
      navigator.onLine
        ? 'Could not reach the server. Check your connection and try again.'
        : "You're offline. Nothing was saved — connect to the internet and try again.",
    );
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('/auth/')) {
    onUnauthorized();
    throw new AuthError('Please log in');
  }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

/* ---------------- current user / app context ---------------- */

export const AppContext = createContext(null);
export const useApp = () => useContext(AppContext);

export const isAdmin = (me) => me?.role === 'admin';
/** Stock prices this person may see (set per staff member on the Staff page). */
export const canSeeCost = (me) => isAdmin(me) || Boolean(me?.see_cost);
export const canSeePrice = (me) => isAdmin(me) || me?.see_price !== false;
export const canView = (me, m) => isAdmin(me) || ['view', 'edit'].includes(me?.permissions?.[m]);
export const canEdit = (me, m) => isAdmin(me) || me?.permissions?.[m] === 'edit';
/** Deleting and voiding is for the admin and accountants (deleting a sale is admin-only). */
/** Printing and exporting the stock list: admins and accountants only. */
export const canExportStock = (me) => isAdmin(me) || me?.staff_type === 'accountant';
/** Is an optional shop feature switched on by the admin? */
export const hasFeature = (me, f) => Boolean(me?.features?.[f]);

/** The shop's payment methods, as listed in Settings. */
export const paymentMethods = (shop) =>
  (shop?.payment_methods || 'Cash')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);

/**
 * "Pending" = nothing is paid now. Offered on sales and purchases only (not in Settings, so it never
 * shows on expenses, payroll…): a sale's whole total goes to Credits, a purchase's to Loans.
 */
export const PENDING = 'Pending';
export const isPending = (m) => String(m || '').trim().toLowerCase() === 'pending';
export const withPending = (methods) => [...methods.filter((m) => !isPending(m)), PENDING];

/** Payment methods of the admin's personal workspace (keep in step with PERSONAL_ACCOUNTS in personal.js). */
export const PERSONAL_METHODS = [
  'Bank of Kigali',
  'Equity Bank',
  'I&M Bank',
  'Mobile Money',
  'Airtel Money',
  'Tunsi',
  'Trust Capital',
  'Cash',
];

export const CONDITION_LABEL = { new: 'New', refurbished: 'Refurbished', used: 'Used' };

/** Downscales a picked image file to a small JPEG data URL (keeps the database light). */
export function resizeImage(file, max = 320, type = 'image/jpeg') {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the image'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('That file is not an image'));
      img.onload = () => {
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * scale);
        c.height = Math.round(img.height * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL(type, 0.75)); // PNG keeps transparency (logos, stamps)
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

/* ---------------- formatting ---------------- */

export const todayStr = () => new Date().toLocaleDateString('en-CA');

export const formatMoney = (n, currency) =>
  (currency ? currency + ' ' : '') +
  Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function dueText(d) {
  if (d.status === 'paid') return '';
  if (d.days_left < 0) return `${-d.days_left} day(s) overdue`;
  if (d.days_left === 0) return 'due today';
  return `in ${d.days_left} day(s)`;
}

export const STATUS_LABEL = {
  ok: 'In stock',
  low: 'Low',
  out: 'Out',
  paid: 'Paid',
  partial: 'Partly paid',
  unpaid: 'Unpaid',
  overdue: 'Overdue',
  pending: 'Waiting approval',
  active: 'Active',
  disabled: 'Disabled',
  admin: 'Admin',
  superadmin: 'Super admin',
  staff: 'Staff',
  accountant: 'Accountant',
  seller: 'Seller',
  technician: 'Technician',
  in_stock: 'In stock',
  sold: 'Sold',
  removed: 'Removed',
  open: 'Open',
  resolved: 'Resolved',
  rejected: 'Rejected',
  active_w: 'Under warranty',
  expired: 'Expired',
  upcoming: 'Upcoming',
  none: '—',
  cancelled: 'Cancelled',
  voided: 'Voided',
  credit: 'On credit',
  to_verify: 'Waiting verification',
  verified: 'Verified',
  o_new: 'New',
  o_paid: 'Paid',
  o_ready: 'Ready',
  o_completed: 'Completed',
  o_cancelled: 'Cancelled',
};

/** Deleting and voiding (anything) is for the admin and accountants only. */
export const canDelete = (me) => isAdmin(me) || me?.staff_type === 'accountant';
/** Analytics (profit and loss) and counting the cash: admin and accountants only. */
export const canSeeAnalytics = (me) => isAdmin(me) || me?.staff_type === 'accountant';
/** The dashboard: admin, accountants and technicians (technicians only look). */
export const canSeeDashboard = (me) => canSeeAnalytics(me) || me?.staff_type === 'technician';
