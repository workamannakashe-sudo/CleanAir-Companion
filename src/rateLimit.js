/**
 * Fixed-window in-memory rate limiter with bounded memory.
 * @param {object} [opts]
 * @param {number} [opts.limit=30] - Max requests allowed per window
 * @param {number} [opts.windowMs=60000] - Window duration in milliseconds
 * @param {number} [opts.maxKeys=5000] - Max tracked keys before eviction
 * @param {() => number} [opts.now=Date.now] - Clock function
 * @returns {(key: string) => boolean} True if request is allowed
 */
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
