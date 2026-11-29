/** Fixed-window in-memory rate limiter with bounded memory. */
export function createRateLimiter({ limit = 30, windowMs = 60_000, maxKeys = 5000, now = () => Date.now() } = {}) {
  const hits = new Map();
  return function allow(key) {
    const t = now();
    if (hits.size > maxKeys) {
      for (const [k, v] of hits) if (t - v.start >= windowMs) hits.delete(k);
      if (hits.size > maxKeys) hits.clear();
    }
    const entry = hits.get(key);
    if (!entry || t - entry.start >= windowMs) {
      hits.set(key, { start: t, count: 1 });
      return true;
    }
    entry.count += 1;
    return entry.count <= limit;
  };
}
