interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

/**
 * Single-flight request coalescer + short TTL cache.
 * Prevents thundering herds when multiple dashboard tabs request identical
 * PromQL/LogQL windows at the same time.
 */
export class SingleFlightCache {
  private readonly cache = new Map<string, CacheEntry<unknown>>();
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly maxEntries: number;

  constructor(maxEntries = 256) {
    this.maxEntries = maxEntries;
  }

  async getOrLoad<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
    const now = Date.now();
    const cached = this.cache.get(key) as CacheEntry<T> | undefined;
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }

    const existingInflight = this.inflight.get(key) as Promise<T> | undefined;
    if (existingInflight) {
      return existingInflight;
    }

    const promise = loader()
      .then((value) => {
        if (this.cache.size >= this.maxEntries) {
          const oldestKey = this.cache.keys().next().value;
          if (oldestKey !== undefined) this.cache.delete(oldestKey);
        }
        this.cache.set(key, { value, expiresAt: Date.now() + ttlMs });
        return value;
      })
      .finally(() => {
        this.inflight.delete(key);
      });

    this.inflight.set(key, promise);
    return promise;
  }

  clear(): void {
    this.cache.clear();
    this.inflight.clear();
  }
}

export const queryCache = new SingleFlightCache(256);
