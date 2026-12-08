// Store analytics (Firebase / Google Analytics): what customers look at, add to the cart and buy.
// Page views (also when moving between store pages) are counted by Google Analytics itself
// ("Enhanced measurement", on by default). These are the shop events on top of that, named as
// Google Analytics expects, so its Monetization / E-commerce reports fill in.
// Does nothing when Analytics is off (no settings, or a browser that blocks it).
import { logEvent } from 'firebase/analytics';
import { analytics } from './firebase.js';

export function track(name, params = {}) {
  analytics.then((a) => a && logEvent(a, name, params)).catch(() => {});
}

/** One product as an analytics item. */
export const gaItem = (p, qty = 1) => ({
  item_id: String(p.id),
  item_name: p.name,
  item_brand: p.brand || undefined,
  item_category: p.category || undefined,
  price: Number(p.price) || 0,
  quantity: qty,
});
