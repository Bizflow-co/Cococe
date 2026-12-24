import { LOGO_MARK } from './brand.js';
import { POWERED_BY } from './poweredBy.js';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  LayoutGrid,
  Package,
  HandCoins,
  Wallet,
  BarChart3,
  Users,
  History,
  Settings as SettingsIcon,
  Search,
  Bell,
  ChevronDown,
  CalendarDays,
  Plus,
  KeyRound,
  LogOut,
  Menu,
  AlertTriangle,
  ShoppingCart,
  UserRound,
  Contact,
  Truck,
  Receipt,
  ShieldCheck,
  Repeat,
  FileText,
  Store,
  Briefcase,
  Lock,
  ExternalLink,
  ListTodo,
  ShoppingBag,
  ClipboardList,
  MessageCircle,
  PackageCheck,
  Wrench,
  CalendarClock,
  Tags,
  CalendarRange,
  BadgeCheck,
  MonitorDown,
  Banknote,
  LineChart,
  BellRing,
  BellOff,
  SlidersHorizontal,
  Terminal,
} from 'lucide-react';
import { useInstall } from './pwa.js';
import { useIdleLogout } from './idle.js';
import { usePush, turnOnPush, turnOffPush } from './push.js';

/** Which kinds of notification I get (only the kinds my role and permissions allow are listed). */
function PushSettings({ toast, onClose }) {
  const [kinds, setKinds] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    api('/push/prefs')
      .then(setKinds)
      .catch((e) =>
        setError(
          /404|not found/i.test(e.message)
            ? 'The server is an older version: restart it (Ctrl+C, then npm start) and try again.'
            : e.message,
        ),
      );
  }, []);
  const set = (key, on) => setKinds((ks) => ks.map((k) => (k.key === key ? { ...k, on } : k)));
  const save = async () => {
    setSaving(true);
    try {
      await api('/push/prefs', { method: 'PUT', body: { off: kinds.filter((k) => !k.on).map((k) => k.key) } });
      toast('Notification settings saved');
      onClose();
    } catch (e) {
      toast(e.message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal title="Notification settings" onClose={onClose}>
      <p className="muted">Choose what you get notified about, on all your devices.</p>
      {error ? (
        <>
          <p className="error">{error}</p>
          <div className="row end">
            <button type="button" onClick={onClose}>Close</button>
          </div>
        </>
      ) : !kinds ? (
        <p className="muted">Loading…</p>
      ) : (
        <>
          <div className="push-kinds">
            {kinds.map((k) => (
              <label key={k.key} className="push-kind">
                <input type="checkbox" checked={k.on} onChange={(e) => set(k.key, e.target.checked)} />
                {k.label}
              </label>
            ))}
          </div>
          <div className="push-kinds-all">
            <button type="button" className="link-btn" onClick={() => setKinds((ks) => ks.map((k) => ({ ...k, on: true })))}>
              All on
            </button>
            <button type="button" className="link-btn" onClick={() => setKinds((ks) => ks.map((k) => ({ ...k, on: false })))}>
              All off
            </button>
          </div>
          <div className="row end">
            <button type="button" onClick={onClose}>Cancel</button>
            <button type="button" className="primary" disabled={saving} onClick={save}>
              Save
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}

/** Sidebar: push notifications on this device (new online orders, new orders with deposit). */
function PushNotifications({ toast }) {
  const { ready, on, setOn } = usePush();
  const [busy, setBusy] = useState(false);
  const [settings, setSettings] = useState(false);
  if (!ready) return null;
  const run = (fn) => async () => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  };
  const settingsButton = (
    <>
      <button type="button" className="side-link" onClick={() => setSettings(true)}>
        <SlidersHorizontal />
        Notification settings
      </button>
      {/* rendered on the page body, so the window is above the dashboard, not inside the sidebar */}
      {settings && createPortal(<PushSettings toast={toast} onClose={() => setSettings(false)} />, document.body)}
    </>
  );
  if (!on)
    return (
      <>
        <button
          type="button"
          className="side-link"
          disabled={busy}
          onClick={run(async () => {
            await turnOnPush();
            setOn(true);
            toast('Notifications are on for this device');
          })}
        >
          <BellRing />
          Turn on notifications
        </button>
        {settingsButton}
      </>
    );
  return (
    <>
      <button
        type="button"
        className="side-link"
        disabled={busy}
        onClick={run(async () => {
          await turnOffPush();
          setOn(false);
          toast('Notifications are off for this device');
        })}
      >
        <BellOff />
        Turn off notifications
      </button>
      {settingsButton}
    </>
  );
}

/** Sidebar link: install the dashboard as its own app ("COCOCE Admin"). */
function InstallAdminApp({ toast }) {
  const { can, ios, install } = useInstall();
  if (!can) return null;
  return (
    <button
      type="button"
      className="side-link"
      onClick={async () => {
        if (ios) toast('On iPhone / iPad: tap Share in Safari, then “Add to Home Screen”.');
        else if (await install()) toast('COCOCE Admin installed');
      }}
    >
      <MonitorDown />
      Install admin app
    </button>
  );
}
import {
  api,
  AppContext,
  canView,
  canEdit,
  canSeeDashboard,
  canSeeAnalytics,
  isAdmin,
  hasFeature,
  setUnauthorizedHandler,
  formatMoney,
  dueText,
  useApp as useCtx,
} from './lib.js';
import { Badge, FormModal, Modal, Toast } from './components/ui.jsx';
import AuthPage from './pages/AuthPage.jsx';
import './dev.css';

/**
 * Not signed in to the dashboard: everyone (admin, staff, customers) signs in on the one page at /signin.
 * This page stays only for creating the very first (owner) account on a brand-new install.
 */
function SignedOut({ idle, onLoggedIn }) {
  const [firstUser, setFirstUser] = useState(null);
  useEffect(() => {
    api('/auth/status')
      .then((s) => setFirstUser(Boolean(s.firstUser)))
      .catch(() => setFirstUser(false));
  }, []);
  const toSignIn = firstUser === false;
  useEffect(() => {
    if (!toSignIn) return;
    const back = location.pathname; // every sign-in opens on Sales
    location.replace(`/signin?next=${encodeURIComponent(back)}${idle ? '&idle=1' : ''}`);
  }, [toSignIn, idle]);
  if (firstUser === null || toSignIn) return <div className="loading">Loading…</div>;
  return (
    <AuthPage
      notice={idle ? 'You were logged out after 10 minutes without using the app.' : ''}
      onLoggedIn={onLoggedIn}
    />
  );
}
import UnlockGate from './components/UnlockGate.jsx';
import './workshop.css';
import { playChime } from './sound.js';
import { HolidayGreeting } from './components/HolidayGreeting.jsx';

// Each page is downloaded only when it is first opened.
const StorefrontAdmin = lazy(() => import('./pages/StorefrontAdmin.jsx'));
const Calendar = lazy(() => import('./pages/Calendar.jsx'));
const OnlineOrders = lazy(() => import('./pages/OnlineOrders.jsx'));
const Deposits = lazy(() => import('./pages/Deposits.jsx'));
const Sales = lazy(() => import('./pages/Sales.jsx'));
const Customers = lazy(() => import('./pages/Customers.jsx'));
const Purchases = lazy(() => import('./pages/Purchases.jsx'));
const Expenses = lazy(() => import('./pages/Expenses.jsx'));
const Payroll = lazy(() => import('./pages/Payroll.jsx'));
const Warranty = lazy(() => import('./pages/Warranty.jsx'));
const TradeIns = lazy(() => import('./pages/TradeIns.jsx'));
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'));
const Analytics = lazy(() => import('./pages/Analytics.jsx'));
const PersonalDashboard = lazy(() => import('./pages/PersonalDashboard.jsx'));
const PersonalAnalytics = lazy(() => import('./pages/PersonalAnalytics.jsx'));
const Reminders = lazy(() => import('./pages/Reminders.jsx'));
const Stock = lazy(() => import('./pages/Stock.jsx'));
const Categories = lazy(() => import('./pages/Categories.jsx'));
const Brands = lazy(() => import('./pages/Brands.jsx'));
const Installments = lazy(() => import('./pages/Installments.jsx'));
const Debts = lazy(() => import('./pages/Debts.jsx'));
const People = lazy(() => import('./pages/People.jsx'));
const Reports = lazy(() => import('./pages/Reports.jsx'));
const Staff = lazy(() => import('./pages/Staff.jsx'));
const Activity = lazy(() => import('./pages/Activity.jsx'));
const Settings = lazy(() => import('./pages/Settings.jsx'));
const Chat = lazy(() => import('./pages/Chat.jsx'));
const WorkshopHub = lazy(() => import('./pages/WorkshopHub.jsx'));
const Proformas = lazy(() => import('./pages/Proformas.jsx'));
const Deliveries = lazy(() =>
  import('./pages/Proformas.jsx').then((m) => ({ default: m.Deliveries })),
);

const anyReport = (me) =>
  canView(me, 'reports') &&
  (['stock', 'loans', 'credits'].some((m) => canView(me, m)) ||
    (hasFeature(me, 'sales') && canView(me, 'sales')) ||
    (hasFeature(me, 'profit') && isAdmin(me)));
const feat = (f, mod) => (me) => hasFeature(me, f) && canView(me, mod);

const TABS = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    icon: LayoutGrid,
    sub: 'Here is the summary of overall data',
    allowed: canSeeDashboard,
  },
  {
    id: 'analytics',
    label: 'Analytics',
    icon: LineChart,
    sub: 'Daily income, profit and losses, and money in and out',
    allowed: canSeeAnalytics,
  },
  {
    id: 'reminders',
    label: 'Reminders',
    icon: BellRing,
    sub: 'Customers to remind about payments, and past buyers to follow up, with the message ready',
    allowed: (me) =>
      canView(me, 'credits') || canView(me, 'deposits') || (hasFeature(me, 'sales') && canView(me, 'sales')),
  },
  {
    id: 'chat',
    label: 'Chat',
    icon: MessageCircle,
    sub: 'Talk with your team: one shared room and private messages',
    allowed: () => true,
  },
  {
    id: 'sales',
    label: 'Sales',
    icon: ShoppingCart,
    sub: 'Sell products, print receipts and see past sales',
    allowed: feat('sales', 'sales'),
  },
  {
    id: 'installments',
    label: 'Installments',
    icon: CalendarRange,
    sub: 'Products sold now and paid over time under a signed agreement',
    allowed: (me) => canView(me, 'installments'),
  },
  {
    id: 'proformas',
    label: 'Proforma',
    icon: FileText,
    sub: 'Create, print and keep proforma invoices (quotations) for clients',
    allowed: (me) => canView(me, 'proformas'),
  },
  {
    id: 'deliveries',
    label: 'Delivery',
    icon: PackageCheck,
    sub: 'Create and print delivery notes for goods handed to clients',
    allowed: (me) => canView(me, 'deliveries'),
  },
  {
    id: 'stock',
    label: 'Stock',
    icon: Package,
    sub: 'Add, remove and update your stock',
    allowed: (me) => canView(me, 'stock'),
  },
  {
    id: 'brands',
    label: 'Brands',
    icon: BadgeCheck,
    sub: 'Product brands and their logos, used on products and the online store',
    allowed: (me) => canView(me, 'stock'),
  },
  {
    id: 'categories',
    label: 'Categories',
    icon: Tags,
    sub: 'Product categories and the pictures customers see on the online store',
    allowed: (me) => canView(me, 'stock'),
  },
  {
    id: 'deposits',
    label: 'Orders',
    icon: ClipboardList,
    sub: 'Customer orders with a deposit. Print the deposit slip',
    allowed: (me) => canView(me, 'deposits'),
  },
  {
    id: 'orders',
    label: 'Online orders',
    icon: ShoppingBag,
    sub: 'Orders customers placed on the online store',
    allowed: (me) => canView(me, 'orders'),
  },
  {
    id: 'storefront',
    label: 'Storefront',
    icon: Store,
    sub: 'Choose which products customers see in your online shop',
    allowed: (me) => canView(me, 'storefront'),
  },
  {
    id: 'workshop',
    label: 'Workshop',
    icon: Wrench,
    sub: 'Repair tickets, installations and a stock count of what is in the workshop',
    allowed: (me) => canView(me, 'repairs') || canView(me, 'installations'),
  },
  {
    id: 'customers',
    label: 'Customers',
    icon: UserRound,
    sub: 'Customer contacts, purchase history and balances',
    allowed: feat('customers', 'customers'),
  },
  {
    id: 'purchases',
    label: 'Purchases',
    icon: Truck,
    sub: 'Suppliers and stock you buy from them',
    allowed: feat('suppliers', 'suppliers'),
  },
  {
    id: 'warranty',
    label: 'Warranty',
    icon: ShieldCheck,
    sub: 'Check warranty by serial, receipt or customer, and track claims',
    allowed: feat('warranty', 'warranty'),
  },
  {
    id: 'tradeins',
    label: 'Trade-ins',
    icon: Repeat,
    sub: 'Devices customers gave as part payment',
    allowed: feat('tradeins', 'tradeins'),
  },
  {
    id: 'expenses',
    label: 'Expenses',
    icon: Receipt,
    sub: 'Rent, salaries, bills and other running costs',
    allowed: feat('expenses', 'expenses'),
  },
  {
    id: 'payroll',
    label: 'Payroll',
    icon: Banknote,
    sub: 'Record employee salaries and track payments as business expenses',
    allowed: feat('expenses', 'expenses'),
  },
  {
    id: 'loans',
    label: 'Loans',
    icon: HandCoins,
    sub: 'Money you owe and what you have paid back',
    allowed: (me) => canView(me, 'loans'),
  },
  {
    id: 'credits',
    label: 'Credits',
    icon: Wallet,
    sub: 'Money owed to you and what has been collected',
    allowed: (me) => canView(me, 'credits'),
  },
  {
    id: 'people',
    label: 'People',
    icon: Contact,
    sub: 'Saved contacts: full names, phone numbers and emails from loans, credits, customers and suppliers',
    allowed: (me) => canView(me, 'loans') || canView(me, 'credits'),
  },
  {
    id: 'reports',
    label: 'Reports',
    icon: BarChart3,
    sub: 'Weekly, monthly and annual reports',
    allowed: anyReport,
  },
  {
    id: 'staff',
    label: 'Staff',
    icon: Users,
    sub: 'Approve staff and control what they can access',
    allowed: isAdmin,
    group: 'admin',
  },
  {
    id: 'activity',
    label: 'Activity',
    icon: History,
    sub: 'Who did what, and when',
    allowed: (me) => canView(me, 'activity'),
    group: 'admin',
  },
  {
    id: 'settings',
    label: 'Settings',
    icon: SettingsIcon,
    sub: 'Email alerts and preferences',
    allowed: isAdmin,
    group: 'admin',
  },
  // Admin's personal workspace — staff never see these.
  {
    id: 'calendar',
    label: 'Calendar',
    icon: CalendarDays,
    sub: 'Your plans two months at a time, with personal loan and credit due dates',
    allowed: isAdmin,
    ws: 'personal',
  },
  {
    id: 'p-dashboard',
    label: 'Dashboard',
    icon: LayoutGrid,
    sub: 'Your own money by payment method — only you can see this',
    allowed: isAdmin,
    ws: 'personal',
  },
  {
    id: 'p-analytics',
    label: 'Analytics',
    icon: LineChart,
    sub: 'Your income, spending and savings — only you can see this',
    allowed: isAdmin,
    ws: 'personal',
  },
  {
    id: 'p-loans',
    label: 'Loans',
    icon: HandCoins,
    sub: 'Personal money you owe — only you can see this',
    allowed: isAdmin,
    ws: 'personal',
  },
  {
    id: 'p-credits',
    label: 'Credits',
    icon: Wallet,
    sub: 'Personal money owed to you — only you can see this',
    allowed: isAdmin,
    ws: 'personal',
  },
  {
    id: 'p-expenses',
    label: 'Expenses',
    icon: Receipt,
    sub: 'Your personal spending — only you can see this',
    allowed: isAdmin,
    ws: 'personal',
  },
];
const wsOf = (t) => t?.ws || 'business';
// The company's money, and the admin's own: these open only after the sign-in password is typed again.
const LOCKED_TABS = ['dashboard', 'analytics', 'p-dashboard', 'p-analytics'];
const isHome = (t) => t.id === 'dashboard' || t.id === 'p-dashboard';

const initials = (name = '') =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');

function useOutside(ref, onOutside) {
  useEffect(() => {
    const h = (e) => ref.current && !ref.current.contains(e.target) && onOutside();
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [ref, onOutside]);
}

export default function App() {
  const [me, setMe] = useState(undefined); // undefined = loading, null = logged out
  const [currency, setCurrency] = useState('');
  const [shop, setShop] = useState({});
  // A notification opens /admin?go=<page>&q=<search>&sub=<section>: start there, searched for the record.
  const [link] = useState(() => {
    const p = new URLSearchParams(location.search);
    const go = p.get('go');
    return go
      ? { tab: go, q: p.get('q') || undefined, sub: p.get('sub') || undefined, n: Date.now() }
      : null;
  });
  const [tab, setTab] = useState(() => {
    if (link) return link.tab;
    const h = location.hash.slice(1);
    // a fresh visit opens on Sales, not the dashboard
    return h === 'installations' ? 'workshop' : h || 'sales';
  });
  const [intent, setIntent] = useState(link);
  const [summary, setSummary] = useState(null);
  const [chatUnread, setChatUnread] = useState(0);
  const [toastMsg, setToastMsg] = useState('');
  const [changingPw, setChangingPw] = useState(false);
  const [editingProfile, setEditingProfile] = useState(false);
  const [sideOpen, setSideOpen] = useState(false);
  // The page (dashboard or analytics) the password was just typed for. Every time one of them is
  // opened (from the menu, by switching between the two, or by reloading) the password is asked again.
  const [unlockedTab, setUnlockedTab] = useState(null);
  const toastTimer = useRef();

  const toast = useCallback((msg) => {
    setToastMsg(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(''), 2600);
  }, []);

  const loadMe = useCallback(async () => {
    try {
      const user = await api('/me');
      setMe(user);
      // an unlock left over from before (another tab, a reload): close it, the password is asked again
      if (user.dashboard_unlocked) api('/auth/lock', { method: 'POST' }).catch(() => {});
      const s = await api('/settings').catch(() => ({}));
      setCurrency(s.currency || '');
      setShop(s);
    } catch {
      setMe(null);
    }
  }, []);

  const refresh = useCallback(() => {
    api('/summary')
      .then(setSummary)
      .catch(() => {});
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => setMe(null));
    loadMe();
  }, [loadMe]);

  // Auto logout after 10 minutes without using the app.
  const [loggedOutIdle, setLoggedOutIdle] = useState(false);
  useIdleLogout(Boolean(me), () => {
    setLoggedOutIdle(true);
    api('/auth/logout', { method: 'POST' }).catch(() => {});
    setMe(null);
  });

  useEffect(() => {
    if (!me) return;
    refresh();
    const t = setInterval(refresh, 60000);
    return () => clearInterval(t);
  }, [me, refresh]);

  // Unread chat messages for the menu badge (the Chat page updates it faster while open).
  // Keeps checking while the tab is in the background so the sound still plays.
  useEffect(() => {
    if (!me) return;
    const check = () =>
      api('/chat/unread')
        .then((r) => setChatUnread(r.total))
        .catch(() => {});
    check();
    const t = setInterval(check, 15000);
    return () => clearInterval(t);
  }, [me]);

  // Chime when the unread count goes up (new message from someone else). Skip the first load.
  const prevUnread = useRef(null);
  useEffect(() => {
    if (prevUnread.current !== null && chatUnread > prevUnread.current) playChime();
    prevUnread.current = chatUnread;
  }, [chatUnread]);

  // Show unread count in the browser tab title, e.g. "(2) COCOCE".
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\)\s*/, '');
    document.title = chatUnread > 0 ? `(${chatUnread}) ${base}` : base;
  }, [chatUnread]);

  const visibleTabs = useMemo(() => (me ? TABS.filter((t) => t.allowed(me)) : []), [me]);
  // without access to the section asked for: Sales, else the first section (the dashboard last)
  const activeTab = visibleTabs.some((t) => t.id === tab)
    ? tab
    : visibleTabs.some((t) => t.id === 'sales')
      ? 'sales'
      : visibleTabs.find((t) => t.id !== 'chat' && !LOCKED_TABS.includes(t.id))?.id ||
        visibleTabs[0]?.id ||
        'dashboard';
  const current = TABS.find((t) => t.id === activeTab);

  useEffect(() => {
    history.replaceState(null, '', location.pathname + '#' + activeTab);
  }, [activeTab]);

  // Leaving the page that was unlocked locks it again (on the server too).
  useEffect(() => {
    if (unlockedTab && unlockedTab !== activeTab) {
      setUnlockedTab(null);
      api('/auth/lock', { method: 'POST' }).catch(() => {});
    }
  }, [activeTab, unlockedTab]);

  const go = useCallback((id, extra) => {
    setTab(id);
    setSideOpen(false);
    setIntent(extra ? { tab: id, ...extra, n: Date.now() } : null);
  }, []);

  const ctx = useMemo(
    () => ({
      me,
      toast,
      currency,
      setCurrency,
      refresh,
      go,
      shop,
      reloadMe: loadMe,
      feature: (f) => hasFeature(me, f),
      money: (n) => formatMoney(n, currency),
    }),
    [me, toast, currency, refresh, go, shop, loadMe],
  );

  async function logout() {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    setMe(null);
  }

  async function lockDashboard() {
    await api('/auth/lock', { method: 'POST' }).catch(() => {});
    setUnlockedTab(null);
    toast(`${current.label} locked`);
  }

  if (me === undefined) return <div className="loading">Loading…</div>;
  if (me === null)
    return (
      <SignedOut
        idle={loggedOutIdle}
        onLoggedIn={() => {
          setLoggedOutIdle(false);
          setTab('sales'); // every sign-in opens on Sales; the dashboard needs the password again
          setIntent(null);
          return loadMe();
        }}
      />
    );

  const a = summary?.alerts || { stock: [], loans: [], credits: [] };
  const counts = {
    stock: a.stock.length,
    loans: a.loans.length,
    credits: a.credits.length,
    orders: summary?.newOrders || 0,
    deposits: summary?.pendingDeposits || 0, // store orders with a deposit waiting to be checked
    chat: chatUnread,
  };
  const alertTotal = counts.stock + counts.loans + counts.credits;
  const pageIntent = intent?.tab === activeTab ? intent : null;

  const ws = wsOf(current);
  const personalAdd = [
    { label: 'Add to my plan', icon: ListTodo, tab: 'calendar' },
    { label: 'Add personal loan', icon: HandCoins, tab: 'p-loans' },
    { label: 'Add personal credit', icon: Wallet, tab: 'p-credits' },
    { label: 'Add personal expense', icon: Receipt, tab: 'p-expenses' },
  ];
  const quickAdd =
    ws === 'personal'
      ? personalAdd
      : [
          hasFeature(me, 'sales') &&
            canEdit(me, 'sales') && { label: 'New sale', icon: ShoppingCart, tab: 'sales' },
          canEdit(me, 'installments') && {
            label: 'New installment sale',
            icon: CalendarRange,
            tab: 'installments',
          },
          canEdit(me, 'deposits') && {
            label: 'New order (deposit)',
            icon: ClipboardList,
            tab: 'deposits',
          },
          canEdit(me, 'proformas') && { label: 'New proforma', icon: FileText, tab: 'proformas' },
          canEdit(me, 'deliveries') && {
            label: 'New delivery note',
            icon: PackageCheck,
            tab: 'deliveries',
          },
          canEdit(me, 'stock') && { label: 'Add stock item', icon: Package, tab: 'stock' },
          canEdit(me, 'repairs') && {
            label: 'New repair ticket',
            icon: Wrench,
            tab: 'workshop',
            sub: 'repairs',
          },
          canEdit(me, 'installations') && {
            label: 'Schedule installation',
            icon: CalendarClock,
            tab: 'workshop',
            sub: 'installations',
          },
          hasFeature(me, 'suppliers') &&
            canEdit(me, 'suppliers') && { label: 'Record purchase', icon: Truck, tab: 'purchases' },
          hasFeature(me, 'customers') &&
            canEdit(me, 'customers') && {
              label: 'Add customer',
              icon: UserRound,
              tab: 'customers',
            },
          hasFeature(me, 'expenses') &&
            canEdit(me, 'expenses') && { label: 'Add expense', icon: Receipt, tab: 'expenses' },
          hasFeature(me, 'expenses') &&
            canEdit(me, 'expenses') && { label: 'Add payroll', icon: Banknote, tab: 'payroll' },
          canEdit(me, 'loans') && { label: 'Add loan (I owe)', icon: HandCoins, tab: 'loans' },
          canEdit(me, 'credits') && {
            label: 'Add credit (owed to me)',
            icon: Wallet,
            tab: 'credits',
          },
          isAdmin(me) && { label: 'Add staff member', icon: Users, tab: 'staff' },
        ].filter(Boolean);

  // Menu in A–Z order (Dashboard, the home page, stays first).
  const az = (list) =>
    [...list].sort((x, y) =>
      isHome(x) ? -1 : isHome(y) ? 1 : x.label.localeCompare(y.label),
    );
  const mainTabs = az(visibleTabs.filter((t) => !t.group && wsOf(t) === ws));
  const adminTabs = ws === 'business' ? az(visibleTabs.filter((t) => t.group === 'admin')) : [];
  const switchWs = (to) => {
    if (to === ws) return;
    let last = null;
    try {
      last = localStorage.getItem('ws-tab-' + to);
    } catch {}
    const target =
      visibleTabs.find((t) => t.id === last && wsOf(t) === to) ||
      visibleTabs.find((t) => wsOf(t) === to);
    try {
      localStorage.setItem('ws-tab-' + ws, activeTab);
    } catch {}
    if (target) go(target.id);
  };
  const dueSoon = [
    ...a.loans.map((x) => ({ ...x, mod: 'loans' })),
    ...a.credits.map((x) => ({ ...x, mod: 'credits' })),
  ]
    .sort((x, y) => x.days_left - y.days_left)
    .slice(0, 4);

  return (
    <AppContext.Provider value={ctx}>
      <div className="shell">
        <aside className={`sidebar ${sideOpen ? 'open' : ''}`}>
          <div className="brand">
            <span className="brand-mark">
              <img src={LOGO_MARK} alt="" />
            </span>
            {me.super_admin ? (
              <span className="brand-text dev-brand">
                cococe<i>.dev</i>
              </span>
            ) : (
              'COCOCE Ltd'
            )}
          </div>

          {isAdmin(me) && (
            <div className="ws-switch" role="group" aria-label="Workspace">
              <button
                className={ws === 'business' ? 'on' : ''}
                aria-pressed={ws === 'business'}
                onClick={() => switchWs('business')}
              >
                <Briefcase />
                Business
              </button>
              <button
                className={ws === 'personal' ? 'on personal' : ''}
                aria-pressed={ws === 'personal'}
                onClick={() => switchWs('personal')}
              >
                <UserRound />
                Personal
              </button>
            </div>
          )}

          <div className="side-label">{ws === 'personal' ? 'Personal · only you' : 'Menu'}</div>
          <nav className={`side-nav ${ws === 'personal' ? 'personal' : ''}`}>
            {mainTabs.map((t) => (
              <button
                key={t.id}
                className={t.id === activeTab ? 'active' : ''}
                onClick={() => go(t.id)}
              >
                <t.icon />
                <span className="side-text">{t.label}</span>
                {counts[t.id] > 0 && <span className="count">{counts[t.id]}</span>}
              </button>
            ))}
          </nav>

          {adminTabs.length > 0 && (
            <>
              <div className="side-label">Administration</div>
              <nav className="side-nav">
                {adminTabs.map((t) => (
                  <button
                    key={t.id}
                    className={t.id === activeTab ? 'active' : ''}
                    onClick={() => go(t.id)}
                  >
                    <t.icon />
                    <span className="side-text">{t.label}</span>
                  </button>
                ))}
              </nav>
            </>
          )}

          {ws === 'business' && canView(me, 'stock') && (
            <a className="side-link" href="/" target="_blank" rel="noreferrer">
              <Store />
              Open online store
              <ExternalLink />
            </a>
          )}
          <InstallAdminApp toast={toast} />
          <PushNotifications toast={toast} />
          {ws === 'personal' && (
            <div className="side-panel lock-note">
              <Lock />
              Staff can't see your personal workspace.
            </div>
          )}

          {ws === 'business' && (canView(me, 'loans') || canView(me, 'credits')) && (
            <div className="side-panel">
              <h4>
                Due soon <span>{dueSoon.length}</span>
              </h4>
              {dueSoon.length === 0 ? (
                <div className="empty-mini">
                  Nothing due in the next {summary?.reminderDays ?? 3} days.
                </div>
              ) : (
                <ul>
                  {dueSoon.map((d) => (
                    <li
                      key={d.mod + d.id}
                      style={{ cursor: 'pointer' }}
                      onClick={() => go(d.mod, { q: d.person })}
                    >
                      <span className={`avatar sm ${d.mod === 'loans' ? '' : 'staff'}`}>
                        {initials(d.person)}
                      </span>
                      <span style={{ flex: 1, minWidth: 0 }}>
                        {d.person}
                        <span className="meta">
                          {d.mod === 'loans' ? 'Pay' : 'Collect'} · {dueText(d)}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </aside>
        <div className={`scrim ${sideOpen ? 'show' : ''}`} onClick={() => setSideOpen(false)} />

        <div className="main">
          <header className="topbar">
            <button
              className="icon-btn menu-btn"
              onClick={() => setSideOpen(true)}
              aria-label="Open menu"
            >
              <Menu />
            </button>
            <GlobalSearch />
            <div className="top-right">
              {me.super_admin && (
                <span className="dev-chip" title="Signed in as the developer (super admin)">
                  <Terminal />
                  <span>
                    <span className="dev-prompt">$</span> sudo <b>dev</b>
                  </span>
                </span>
              )}
              {isAdmin(me) ? (
                <StaffActivityBell alerts={a} />
              ) : (
                <Notifications alerts={a} total={alertTotal} />
              )}
              {ws === 'business' &&
                summary?.totals?.loans != null &&
                summary?.totals?.credits != null && (
                  <div className="balance">
                    <small>Net position</small>
                    <b className={summary.totals.credits - summary.totals.loans < 0 ? 'neg' : ''}>
                      {formatMoney(summary.totals.credits - summary.totals.loans, currency)}
                    </b>
                  </div>
                )}
              <ProfileMenu
                me={me}
                onChangePw={() => setChangingPw(true)}
                onEditProfile={() => setEditingProfile(true)}
                onLogout={logout}
              />
            </div>
          </header>

          <div className={`page-head${isHome(current) ? ' dashboard-page-head' : ''}`}>
            <div>
              <h1>{current.label}</h1>
              <p>{current.sub}</p>
            </div>
            <div className="head-actions">
              <span className="chip">
                <CalendarDays />
                {new Date().toLocaleDateString('en-GB', {
                  day: 'numeric',
                  month: 'long',
                  year: 'numeric',
                })}
              </span>
              {LOCKED_TABS.includes(activeTab) && unlockedTab === activeTab && (
                <button type="button" onClick={lockDashboard} title="Lock until the password is typed again">
                  <Lock />
                  Lock
                </button>
              )}
              {quickAdd.length > 0 && (
                <QuickAdd
                  items={quickAdd}
                  onPick={(i) => go(i.tab, { action: 'add', ...(i.sub && { sub: i.sub }) })}
                />
              )}
            </div>
          </div>

          <div className="content">
            {/* Christmas & New Year greeting during the season */}
            <HolidayGreeting />
            <Suspense fallback={<p className="hint page-loading">Loading…</p>}>
            {LOCKED_TABS.includes(activeTab) && unlockedTab !== activeTab ? (
              <UnlockGate
                key={activeTab}
                page={ws === 'personal' ? `Personal ${current.label.toLowerCase()}` : current.label}
                onUnlocked={() => setUnlockedTab(activeTab)}
                onLeave={
                  ws === 'personal'
                    ? () => go('calendar')
                    : visibleTabs.some((t) => t.id === 'sales')
                      ? () => go('sales')
                      : null
                }
                leaveLabel={ws === 'personal' ? 'Go to Calendar' : 'Go to Sales'}
              />
            ) : (
              <>
                {activeTab === 'dashboard' && <Dashboard />}
                {activeTab === 'analytics' && <Analytics />}
                {activeTab === 'p-dashboard' && <PersonalDashboard />}
                {activeTab === 'p-analytics' && <PersonalAnalytics />}
              </>
            )}
            {activeTab === 'reminders' && <Reminders />}
            {activeTab === 'stock' && <Stock intent={pageIntent} />}
            {activeTab === 'categories' && <Categories intent={pageIntent} />}
            {activeTab === 'brands' && <Brands intent={pageIntent} />}
            {activeTab === 'sales' && <Sales intent={pageIntent} />}
            {activeTab === 'installments' && <Installments intent={pageIntent} />}
            {activeTab === 'proformas' && <Proformas intent={pageIntent} />}
            {activeTab === 'deliveries' && <Deliveries intent={pageIntent} />}
            {activeTab === 'customers' && <Customers intent={pageIntent} />}
            {activeTab === 'purchases' && <Purchases intent={pageIntent} />}
            {activeTab === 'warranty' && <Warranty intent={pageIntent} />}
            {activeTab === 'tradeins' && <TradeIns intent={pageIntent} />}
            {activeTab === 'expenses' && <Expenses key="b-expenses" intent={pageIntent} />}
            {activeTab === 'payroll' && <Payroll intent={pageIntent} />}
            {activeTab === 'loans' && <Debts key="loan" kind="loan" intent={pageIntent} />}
            {activeTab === 'credits' && <Debts key="credit" kind="credit" intent={pageIntent} />}
            {activeTab === 'people' && <People />}
            {activeTab === 'storefront' && <StorefrontAdmin intent={pageIntent} />}
            {activeTab === 'orders' && <OnlineOrders intent={pageIntent} />}
            {activeTab === 'deposits' && <Deposits intent={pageIntent} />}
            {activeTab === 'calendar' && <Calendar intent={pageIntent} />}
            {activeTab === 'p-loans' && (
              <Debts key="p-loan" kind="loan" personal intent={pageIntent} />
            )}
            {activeTab === 'p-credits' && (
              <Debts key="p-credit" kind="credit" personal intent={pageIntent} />
            )}
            {activeTab === 'p-expenses' && (
              <Expenses key="p-expenses" personal intent={pageIntent} />
            )}
            {activeTab === 'reports' && <Reports />}
            {activeTab === 'staff' && <Staff intent={pageIntent} />}
            {activeTab === 'activity' && <Activity />}
            {activeTab === 'settings' && <Settings />}
            {activeTab === 'chat' && <Chat onUnreadChange={setChatUnread} />}
            {activeTab === 'workshop' && <WorkshopHub intent={pageIntent} />}
            </Suspense>
          </div>
          <footer className="powered-by app-credit no-print">{POWERED_BY}</footer>
        </div>
      </div>

      {changingPw && (
        <FormModal
          title="Change your password"
          fields={[
            {
              name: 'current',
              label: 'Current password',
              type: 'password',
              required: true,
              full: true,
            },
            {
              name: 'password',
              label: 'New password (min 8)',
              type: 'password',
              required: true,
              minLength: 8,
              full: true,
            },
            {
              name: 'confirm',
              label: 'Confirm new password',
              type: 'password',
              required: true,
              minLength: 8,
              full: true,
            },
          ]}
          onSave={async (d) => {
            if (d.password !== d.confirm) throw new Error('New passwords do not match');
            await api('/me/password', { method: 'POST', body: d });
            toast('Password changed');
          }}
          onClose={() => setChangingPw(false)}
        />
      )}
      {editingProfile && (
        <FormModal
          title="Edit your profile"
          initial={{ name: me.name, email: me.email, profile_image: me.profile_image || '' }}
          fields={[
            { name: 'name', label: 'Username', required: true, full: true },
            ...(me.role === 'admin'
              ? [
                  {
                    name: 'email',
                    label: 'Email (used to log in)',
                    type: 'email',
                    required: true,
                    full: true,
                  },
                  {
                    name: 'current_password',
                    label: 'Current password',
                    type: 'password',
                    help: 'Only needed when you change your email',
                    full: true,
                    showIf: (v) => (v.email || '').trim().toLowerCase() !== me.email.toLowerCase(),
                  },
                ]
              : []),
            {
              name: 'profile_image',
              label: 'Profile photo',
              type: 'image',
              imageMax: 180,
              full: true,
            },
          ]}
          onSave={async (d) => {
            const user = await api('/me/profile', { method: 'PUT', body: d });
            setMe((current) => ({ ...current, ...user }));
            toast('Profile updated');
          }}
          onClose={() => setEditingProfile(false)}
        />
      )}
      <Toast message={toastMsg} />
    </AppContext.Provider>
  );
}

/* ---------------- top bar pieces ---------------- */

const TYPE_ICON = {
  stock: Package,
  loans: HandCoins,
  credits: Wallet,
  sales: ShoppingCart,
  customers: UserRound,
  warranty: ShieldCheck,
};

function GlobalSearch() {
  const { go } = useCtx();
  const [q, setQ] = useState('');
  const [results, setResults] = useState(null);
  const ref = useRef();
  useOutside(
    ref,
    useCallback(() => setResults(null), []),
  );

  useEffect(() => {
    if (q.trim().length < 2) {
      setResults(null);
      return;
    }
    const t = setTimeout(
      () =>
        api('/search?q=' + encodeURIComponent(q))
          .then(setResults)
          .catch(() => {}),
      200,
    );
    return () => clearTimeout(t);
  }, [q]);

  const pick = (r) => {
    go(r.type, { q: r.query || r.title });
    setQ('');
    setResults(null);
  };

  return (
    <div className="search" ref={ref}>
      <Search />
      <input
        placeholder="Search products, serials, receipts, people…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && results?.[0] && pick(results[0])}
      />
      {results && (
        <div className="search-results">
          {results.length === 0 && (
            <div className="empty" style={{ padding: 14 }}>
              No matches
            </div>
          )}
          {results.map((r) => {
            const Icon = TYPE_ICON[r.type];
            return (
              <button key={r.type + r.id} onClick={() => pick(r)}>
                <span className={`ico ${r.type}`}>
                  <Icon />
                </span>
                <span style={{ flex: 1 }}>
                  <b>{r.title}</b>
                  <span className="sub">{r.sub}</span>
                </span>
                {r.status && <Badge status={r.status} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Notifications({ alerts, total }) {
  const { go, money } = useCtx();
  const [open, setOpen] = useState(false);
  const ref = useRef();
  useOutside(
    ref,
    useCallback(() => setOpen(false), []),
  );
  const items = [
    ...alerts.stock.map((s) => ({
      key: 's' + s.id,
      mod: 'stock',
      q: s.name,
      status: s.status,
      text: (
        <>
          <b>{s.name}</b> — {s.quantity} {s.unit} left
        </>
      ),
    })),
    ...alerts.loans.map((x) => ({
      key: 'l' + x.id,
      mod: 'loans',
      q: x.person,
      status: x.status,
      text: (
        <>
          Pay <b>{x.person}</b> {money(x.balance)} · {dueText(x)}
        </>
      ),
    })),
    ...alerts.credits.map((x) => ({
      key: 'c' + x.id,
      mod: 'credits',
      q: x.person,
      status: x.status,
      text: (
        <>
          Collect {money(x.balance)} from <b>{x.person}</b> · {dueText(x)}
        </>
      ),
    })),
  ];
  return (
    <div className="profile" ref={ref}>
      <button className="icon-btn" onClick={() => setOpen((o) => !o)} aria-label="Notifications">
        <Bell />
        {total > 0 && <span className="dot">{total}</span>}
      </button>
      {open && (
        <div className="dropdown notif-list">
          <div className="head">
            <b>Notifications</b>
            <small>{total ? `${total} item(s) need attention` : 'All clear'}</small>
          </div>
          {items.map((i) => {
            const Icon = TYPE_ICON[i.mod];
            return (
              <div
                key={i.key}
                className="item"
                style={{ cursor: 'pointer' }}
                onClick={() => {
                  go(i.mod, { q: i.q });
                  setOpen(false);
                }}
              >
                <span
                  className={`ico ${i.status === 'out' || i.status === 'overdue' ? 'bad' : i.mod}`}
                >
                  {i.status === 'out' || i.status === 'overdue' ? <AlertTriangle /> : <Icon />}
                </span>
                <span style={{ flex: 1 }}>{i.text}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Admin bell: what staff did in the system (the admin's own actions are left out). Stock and due alerts are on a second tab. */
function StaffActivityBell({ alerts }) {
  const { go } = useCtx();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState('activity');
  const [data, setData] = useState({ unread: 0, items: [] });
  const ref = useRef();
  useOutside(
    ref,
    useCallback(() => setOpen(false), []),
  );

  const load = useCallback(
    () =>
      api('/notifications')
        .then(setData)
        .catch(() => {}),
    [],
  );
  useEffect(() => {
    load();
    const t = setInterval(load, 20000);
    return () => clearInterval(t);
  }, [load]);

  const prev = useRef(null);
  useEffect(() => {
    if (prev.current !== null && data.unread > prev.current) playChime();
    prev.current = data.unread;
  }, [data.unread]);

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next) {
      setView('activity');
      load();
    }
    if (!next && data.unread)
      api('/notifications/seen', { method: 'POST' })
        .then(load)
        .catch(() => {});
  }
  const markRead = () =>
    api('/notifications/seen', { method: 'POST' })
      .then(load)
      .catch(() => {});
  const alertCount = alerts.stock.length + alerts.loans.length + alerts.credits.length;

  return (
    <div className="profile" ref={ref}>
      <button className="icon-btn" onClick={toggle} aria-label="Staff activity notifications">
        <Bell />
        {data.unread > 0 && <span className="dot">{data.unread > 99 ? '99+' : data.unread}</span>}
      </button>
      {open && (
        <div className="dropdown notif-list">
          <div className="head">
            <b>Notifications</b>
            <small>
              {data.unread ? `${data.unread} new from staff` : 'No new staff activity'}
              {data.unread > 0 && (
                <>
                  {' '}
                  ·{' '}
                  <a
                    href="#"
                    onClick={(e) => {
                      e.preventDefault();
                      markRead();
                    }}
                  >
                    Mark all read
                  </a>
                </>
              )}
            </small>
          </div>
          <div className="notif-tabs">
            <button className={view === 'activity' ? 'on' : ''} onClick={() => setView('activity')}>
              Staff activity
            </button>
            <button className={view === 'alerts' ? 'on' : ''} onClick={() => setView('alerts')}>
              Alerts{alertCount ? ` (${alertCount})` : ''}
            </button>
          </div>
          {view === 'activity' ? (
            <>
              {data.items.length === 0 && (
                <div className="empty" style={{ padding: 14 }}>
                  Nothing yet. Actions your staff take will show here.
                </div>
              )}
              {data.items.map((x) => (
                <div
                  key={x.id}
                  className={`item ${x.unread ? 'unread' : ''}`}
                  style={{ cursor: 'pointer' }}
                  onClick={() => {
                    go('activity');
                    setOpen(false);
                  }}
                >
                  <span className="avatar sm staff">{initials(x.user_name)}</span>
                  <span style={{ flex: 1 }}>
                    <b>{x.user_name}</b> {x.action.toLowerCase()}
                    {x.details ? <> · {x.details}</> : null}
                    <span className="when">{x.at}</span>
                  </span>
                </div>
              ))}
            </>
          ) : (
            <AlertItems
              alerts={alerts}
              onPick={(mod, q) => {
                go(mod, { q });
                setOpen(false);
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

function AlertItems({ alerts, onPick }) {
  const { money } = useCtx();
  const items = [
    ...alerts.stock.map((s) => ({
      key: 's' + s.id,
      mod: 'stock',
      q: s.name,
      status: s.status,
      text: (
        <>
          <b>{s.name}</b> — {s.quantity} {s.unit} left
        </>
      ),
    })),
    ...alerts.loans.map((x) => ({
      key: 'l' + x.id,
      mod: 'loans',
      q: x.person,
      status: x.status,
      text: (
        <>
          Pay <b>{x.person}</b> {money(x.balance)} · {dueText(x)}
        </>
      ),
    })),
    ...alerts.credits.map((x) => ({
      key: 'c' + x.id,
      mod: 'credits',
      q: x.person,
      status: x.status,
      text: (
        <>
          Collect {money(x.balance)} from <b>{x.person}</b> · {dueText(x)}
        </>
      ),
    })),
  ];
  if (!items.length)
    return (
      <div className="empty" style={{ padding: 14 }}>
        All clear
      </div>
    );
  return items.map((i) => {
    const Icon = TYPE_ICON[i.mod];
    const bad = i.status === 'out' || i.status === 'overdue';
    return (
      <div
        key={i.key}
        className="item"
        style={{ cursor: 'pointer' }}
        onClick={() => onPick(i.mod, i.q)}
      >
        <span className={`ico ${bad ? 'bad' : i.mod}`}>{bad ? <AlertTriangle /> : <Icon />}</span>
        <span style={{ flex: 1 }}>{i.text}</span>
      </div>
    );
  });
}

function ProfileMenu({ me, onChangePw, onEditProfile, onLogout }) {
  const [open, setOpen] = useState(false);
  const ref = useRef();
  useOutside(
    ref,
    useCallback(() => setOpen(false), []),
  );
  return (
    <div className="profile" ref={ref}>
      <button onClick={() => setOpen((o) => !o)}>
        <span className={`avatar ${me.role === 'admin' ? '' : 'staff'}`}>
          {me.profile_image ? <img src={me.profile_image} alt="" /> : initials(me.name)}
        </span>
        <span className="who">
          <b>{me.name}</b>
          <small>
            {me.super_admin ? 'super admin · dev' : me.role === 'admin' ? 'admin' : me.staff_type || 'staff'}
          </small>
        </span>
        <ChevronDown size={16} color="#7b8194" />
      </button>
      {open && (
        <div className="dropdown">
          <div className="head">
            <b>{me.name}</b>
            <small>{me.email}</small>
          </div>
          <button
            onClick={() => {
              setOpen(false);
              onEditProfile();
            }}
          >
            <UserRound />
            Edit profile
          </button>
          <button
            onClick={() => {
              setOpen(false);
              onChangePw();
            }}
          >
            <KeyRound />
            Change password
          </button>
          <button onClick={onLogout}>
            <LogOut />
            Log out
          </button>
        </div>
      )}
    </div>
  );
}

function QuickAdd({ items, onPick }) {
  const [open, setOpen] = useState(false);
  const ref = useRef();
  useOutside(
    ref,
    useCallback(() => setOpen(false), []),
  );
  return (
    <div className="profile" ref={ref}>
      <button className="fab" onClick={() => setOpen((o) => !o)} aria-label="Quick add">
        <Plus />
      </button>
      {open && (
        <div className="dropdown">
          {items.map((i) => (
            <button
              key={i.label}
              onClick={() => {
                setOpen(false);
                onPick(i);
              }}
            >
              <i.icon />
              {i.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
