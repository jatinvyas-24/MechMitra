import { observe } from '../services/dispatchMetrics.js';

// Per-instance overload protection, independent of Redis and assignment state.
// Repeated calls from different sockets of one account share a budget.
export function tokenBucket(perMinute, burst = perMinute, capacity = 50000) {
  const accounts = new Map();
  const msPerToken = 60000 / perMinute;
  return (id, now = performance.now()) => {
    const entry = accounts.get(id);
    const tokens = entry ? Math.min(burst, entry.tokens + (now - entry.at) / msPerToken) : burst;
    accounts.delete(id);
    if (accounts.size >= capacity) accounts.delete(accounts.keys().next().value);
    accounts.set(id, { at: now, tokens: tokens >= 1 ? tokens - 1 : tokens });
    return tokens >= 1 ? 0 : Math.ceil((1 - tokens) * msPerToken / 1000);
  };
}

// A burst of fixes must not consume the opt-in budget needed to recover
// from a disconnected socket or an expired Redis lease.
export const limitOptIn = tokenBucket(12);
export const limitFix = tokenBucket(12, 8);

export function limitRepair(operation, perMinute) {
  const acquire = tokenBucket(perMinute);
  return (req, res, next) => {
    const started = performance.now();
    res.once('finish', () => observe(operation, res.statusCode, started));
    const id = req.auth.userId;
    if (typeof id !== 'string' || !/^[a-f0-9]{24}$/i.test(id)) {
      return res.status(401).json({ error: 'Invalid account identity.' });
    }
    const wait = acquire(id.toLowerCase());
    if (!wait) return next();
    res.set('Retry-After', String(wait)).status(429).json({ error: 'Too many attempts. Please try again shortly.' });
  };
}
