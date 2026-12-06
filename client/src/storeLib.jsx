/* Small helpers shared by the storefront pages (Storefront.jsx, Account.jsx). */

const fire = () => window.dispatchEvent(new Event('popstate'));
export const navigate = (to) => {
  history.pushState(null, '', to);
  fire();
  window.scrollTo(0, 0);
};
export const replaceUrl = (to) => {
  history.replaceState(null, '', to);
  fire();
};

export function Link({ to, children, onNavigate, ...props }) {
  const onClick = (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    navigate(to);
    onNavigate?.();
  };
  return (
    <a href={to} onClick={onClick} {...props}>
      {children}
    </a>
  );
}

// No connection: a clear message instead of the browser's "Failed to fetch".
export const netFetch = (...args) =>
  fetch(...args).catch(() => {
    throw new Error(
      navigator.onLine
        ? 'Could not reach the store. Please check your connection and try again.'
        : "You're offline. Connect to the internet and try again.",
    );
  });

export async function getJSON(path) {
  const r = await netFetch('/api' + path);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}

export async function sendJSON(path, body, method = 'POST') {
  const r = await netFetch('/api' + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || 'Something went wrong'), { data });
  return data;
}

/* Orders this browser has placed (number + private link token), newest first. */
export const ORDERS_KEY = 'maxcomputer-orders';
export const rememberedOrders = () => {
  try {
    return JSON.parse(localStorage.getItem(ORDERS_KEY) || '[]');
  } catch {
    return [];
  }
};
export const rememberOrder = (o) => {
  try {
    const list = rememberedOrders().filter((x) => x.no !== o.no);
    localStorage.setItem(ORDERS_KEY, JSON.stringify([o, ...list].slice(0, 20)));
  } catch {}
};
