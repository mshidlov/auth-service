export const RATE_LIMIT_STORE = Symbol('RATE_LIMIT_STORE');

export interface RateLimit {
  /** Says what is counted, for the log. Counters of different names are separate. */
  name: string;
  max: number;
  windowMs: number;
}

export interface RateLimitHit {
  /** 0 if the hit was counted, otherwise the time until the block ends. */
  retryAfterMs: number;
  /** The window the hit was counted in; unset if it was not counted. */
  window?: string;
}

/** Asynchronous, so that a store shared by several instances can replace the one in memory. */
export interface RateLimitStore {
  /** Counts a hit, unless `max` hits were already counted. Checking and counting are one atomic step. */
  hit(limit: RateLimit, key: string): Promise<RateLimitHit>;
  /** Takes back one hit; does nothing if its window is over. */
  release(limit: RateLimit, key: string, window: string): Promise<void>;
  clear(limit: RateLimit, key: string): Promise<void>;
}

interface Counter {
  count: number;
  window: string;
  expiresAt: number;
}

const MAX_KEYS_PER_LIMIT = 50_000;

/**
 * Counts in fixed windows that start at the first hit. Every limit has a fixed
 * window length, so the insertion order of its counters is also the order in
 * which they expire.
 */
export class MemoryRateLimitStore implements RateLimitStore {
  private readonly counters = new Map<string, Map<string, Counter>>();
  private windows = 0;

  constructor(private readonly maxKeys = MAX_KEYS_PER_LIMIT) {}

  hit(limit: RateLimit, key: string): Promise<RateLimitHit> {
    // Unlike Date.now(), this never jumps, which could make a block last longer
    const now = performance.now();
    const counters = this.countersOf(limit);
    this.removeExpired(counters, now);

    let counter = counters.get(key);
    if (!counter) {
      if (counters.size >= this.maxKeys && !this.evict(limit, counters)) {
        // Every counter is a block. Letting new keys pass would leave them unlimited.
        const [oldest] = counters.values();
        return Promise.resolve({ retryAfterMs: oldest.expiresAt - now });
      }
      counter = {
        count: 0,
        window: String(++this.windows),
        expiresAt: now + limit.windowMs,
      };
      counters.set(key, counter);
    }
    if (counter.count >= limit.max) {
      return Promise.resolve({ retryAfterMs: counter.expiresAt - now });
    }
    counter.count++;
    return Promise.resolve({ retryAfterMs: 0, window: counter.window });
  }

  release(limit: RateLimit, key: string, window: string): Promise<void> {
    const counters = this.countersOf(limit);
    const counter = counters.get(key);
    if (counter?.window === window && --counter.count === 0) {
      counters.delete(key);
    }
    return Promise.resolve();
  }

  clear(limit: RateLimit, key: string): Promise<void> {
    this.countersOf(limit).delete(key);
    return Promise.resolve();
  }

  /** The number of keys that are kept for a limit. */
  size(limit: RateLimit): number {
    return this.countersOf(limit).size;
  }

  private countersOf(limit: RateLimit): Map<string, Counter> {
    let counters = this.counters.get(limit.name);
    if (!counters) {
      counters = new Map();
      this.counters.set(limit.name, counters);
    }
    return counters;
  }

  private removeExpired(counters: Map<string, Counter>, now: number): void {
    for (const [key, counter] of counters) {
      if (counter.expiresAt > now) {
        return;
      }
      counters.delete(key);
    }
  }

  /** Makes room by dropping the oldest counter that is not a block, if there is one. */
  private evict(limit: RateLimit, counters: Map<string, Counter>): boolean {
    for (const [key, counter] of counters) {
      if (counter.count < limit.max) {
        return counters.delete(key);
      }
    }
    return false;
  }
}
