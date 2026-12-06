import { hasFeature } from './db.js';

/** Wraps a route so thrown errors become a 400 JSON response. */
export const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
};

export const num = (v, name, { min = 0 } = {}) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min) throw new Error(`${name} must be a number ≥ ${min}`);
  return n;
};

export const required = (v, name) => {
  if (v == null || String(v).trim() === '') throw new Error(`${name} is required`);
  return String(v).trim();
};

export const opt = (v) => (v == null || String(v).trim() === '' ? null : String(v).trim());

export const round2 = (n) => Math.round(Number(n) * 100) / 100;

/** Blocks a route unless the admin has switched the feature on. */
export const feature = (name) => (req, res, next) => {
  if (!hasFeature(name))
    return res
      .status(404)
      .json({ error: 'This feature is turned off. An admin can enable it in Settings.' });
  next();
};
