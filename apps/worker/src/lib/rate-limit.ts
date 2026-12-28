interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 5_000;

function pruneExpired(now: number): void {
  if (buckets.size < MAX_BUCKETS) return;
  for (const [k, v] of buckets) {
    if (v.resetAt <= now) buckets.delete(k);
  }
  // If still full after pruning expired entries, drop oldest keys (FIFO insertion order).
  if (buckets.size >= MAX_BUCKETS) {
    let drop = Math.ceil(MAX_BUCKETS * 0.1);
    for (const k of buckets.keys()) {
      buckets.delete(k);
      drop -= 1;
      if (drop <= 0) break;
    }
  }
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Bounded per-isolate fixed-window rate limiter for Cloudflare Workers.
 * Uses zero external storage so it stays 100% free with zero added latency.
 * Note: Limits are enforced per isolate/PoP rather than globally strong-consistent.
 */
export function checkEdgeRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  nowMs = Date.now()
): RateLimitResult {
  pruneExpired(nowMs);
  const existing = buckets.get(key);
  if (!existing || existing.resetAt <= nowMs) {
    buckets.set(key, { count: 1, resetAt: nowMs + windowMs });
    return {
      allowed: true,
      remaining: Math.max(0, limit - 1),
      retryAfterSeconds: Math.ceil(windowMs / 1000),
    };
  }

  if (existing.count >= limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000)),
    };
  }

  existing.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, limit - existing.count),
    retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000)),
  };
}

export function getClientIp(header: (name: string) => string | undefined): string {
  // When traffic arrives via Vercel's rewrite proxy, cf-connecting-ip is Vercel's egress IP;
  // prefer Vercel's real visitor IP header when present, otherwise use Cloudflare's cf-connecting-ip.
  if (header("x-vercel-id") || header("x-vercel-forwarded-for")) {
    const vff = header("x-vercel-forwarded-for")?.split(",")[0]?.trim();
    if (vff) return vff;
    const xri = header("x-real-ip")?.trim();
    if (xri) return xri;
  }
  const cf = header("cf-connecting-ip")?.trim();
  if (cf) return cf;
  const xff = header("x-forwarded-for")?.split(",")[0]?.trim();
  if (xff) return xff;
  return "unknown";
}
