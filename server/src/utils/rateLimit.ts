import type { Context, Next } from 'hono';

/**
 * Fixed-window in-memory rate limiter for the realtime endpoints
 * (/api/negotiate, /api/broadcast*) — the launch-hardening item from the
 * v1.0 epic. Keyed by client IP + limiter name.
 *
 * In-memory state is per-process: on a scaled-out App Service each instance
 * enforces the limit independently, which is acceptable as an abuse brake
 * (the intent here) rather than a strict global quota. Front Door / App
 * Service-level rules can be layered on top for network-level enforcement.
 */

interface WindowEntry {
  count: number;
  windowStart: number;
}

const buckets = new Map<string, WindowEntry>();

/** Cap total tracked keys so an attacker rotating IPs can't grow memory unboundedly. */
const MAX_TRACKED_KEYS = 10000;

/**
 * Azure Container Apps (the production ingress) only guarantees the
 * RIGHTMOST X-Forwarded-For hop — every hop to the left is client-supplied
 * and trivially forged. Trusting the first hop (correct for the retired
 * App Service / Front Door target this used to describe) lets a single
 * caller mint an unlimited number of fresh rate-limit buckets just by
 * sending a different left-most value each time, defeating every limiter
 * that uses this key.
 */
export function clientIp(c: Context): string {
  const forwarded = c.req.header('x-forwarded-for');
  if (forwarded) {
    const hops = forwarded.split(',').map((h) => h.trim()).filter(Boolean);
    if (hops.length > 0) return hops[hops.length - 1];
  }
  return c.req.header('x-client-ip') || 'unknown';
}

export interface RateLimitOptions {
  /** Limiter name — separates buckets between endpoints */
  name: string;
  /** Max requests per window per client */
  limit: number;
  /** Window length in milliseconds */
  windowMs: number;
}

/**
 * Count one request against a fixed-window per-IP limit. Returns null when the
 * request is allowed, or the seconds until the window resets when it is over
 * the limit. Exposed so a handler can limit only an expensive branch.
 */
export function consumeRateLimit(c: Context, { name, limit, windowMs }: RateLimitOptions): number | null {
  const key = `${name}:${clientIp(c)}`;
  const now = Date.now();

  let entry = buckets.get(key);
  if (!entry || now - entry.windowStart >= windowMs) {
    entry = { count: 0, windowStart: now };
    // Opportunistic cleanup: when at capacity, drop expired entries first
    if (!buckets.has(key) && buckets.size >= MAX_TRACKED_KEYS) {
      for (const [k, v] of buckets) {
        if (now - v.windowStart >= windowMs) buckets.delete(k);
      }
      // Still full → refuse new tracking keys rather than grow: allow the
      // request through (fail-open) since dropping traffic on limiter
      // overflow would let an attacker DoS legitimate clients.
      if (buckets.size >= MAX_TRACKED_KEYS) return null;
    }
    buckets.set(key, entry);
  }

  entry.count++;
  if (entry.count > limit) {
    return Math.max(1, Math.ceil((entry.windowStart + windowMs - now) / 1000));
  }
  return null;
}

/** Hono middleware enforcing a fixed-window per-IP rate limit. */
export function rateLimit(options: RateLimitOptions) {
  return async (c: Context, next: Next) => {
    const retryAfterSeconds = consumeRateLimit(c, options);
    if (retryAfterSeconds !== null) {
      c.header('Retry-After', String(retryAfterSeconds));
      return c.json({ error: 'Too many requests — please slow down' }, 429);
    }
    await next();
  };
}

/** Test hook: reset all limiter state. */
export function resetRateLimits(): void {
  buckets.clear();
}
