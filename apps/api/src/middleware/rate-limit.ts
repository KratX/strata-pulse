import type { FastifyReply, FastifyRequest } from "fastify";

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * Lightweight in-memory fixed-window rate limiter for auth and ingest endpoints.
 * Bounds map size to avoid memory growth under distributed scans.
 */
export function createRateLimiter(options: {
  max: number;
  windowMs: number;
  keyPrefix: string;
  keyFn?: (req: FastifyRequest) => string;
}) {
  const buckets = new Map<string, Bucket>();
  const maxBuckets = 10_000;

  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const now = Date.now();
    const id = options.keyFn ? options.keyFn(request) : request.ip;
    const key = `${options.keyPrefix}:${id}`;

    const existing = buckets.get(key);
    if (!existing || now >= existing.resetAt) {
      if (buckets.size >= maxBuckets) {
        const oldest = buckets.keys().next().value;
        if (oldest !== undefined) buckets.delete(oldest);
      }
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      return;
    }

    existing.count += 1;
    if (existing.count > options.max) {
      const retrySec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      reply.header("Retry-After", String(retrySec));
      reply.code(429).send({
        error: "rate_limited",
        message: `Too many requests. Please retry in ${retrySec}s.`,
        retryAfterSeconds: retrySec,
      });
    }
  };
}
