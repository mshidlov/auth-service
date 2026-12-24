import { Logger, OnApplicationShutdown } from '@nestjs/common';
import { MemoryRateLimitStore } from './rate-limit.store';
import type {
  RateLimit,
  RateLimitHit,
  RateLimitStore,
} from './rate-limit.store';

const RETRY_AFTER_MS = 5000;
const REPEAT_LOG_AFTER_MS = 5 * 60_000;
const LOCAL_WINDOW = 'local:';

export interface SharedRateLimitStore extends RateLimitStore {
  close(): void;
}

/**
 * Counts in the shared store, and in this process while that one fails. Logins
 * then keep working and stay limited, but by each instance on its own. After a
 * failure the shared store is left alone for a few seconds, so that not every
 * request has to wait for its timeout. A release or clear is dropped then, so
 * hits can stay counted until their window ends, but none is ever forgotten.
 */
export class FallbackRateLimitStore
  implements RateLimitStore, OnApplicationShutdown
{
  private readonly logger = new Logger(FallbackRateLimitStore.name);
  private readonly local = new MemoryRateLimitStore();
  /** When the failure was last logged; unset while the shared store works. */
  private failureLoggedAt?: number;
  private retryAt = 0;

  constructor(private readonly shared: SharedRateLimitStore) {}

  async hit(limit: RateLimit, key: string): Promise<RateLimitHit> {
    const counted = await this.trySharedStore(() =>
      this.shared.hit(limit, key),
    );
    if (counted) {
      // For a blocked key, a Redis that is full or read-only answers as well
      if (counted.window !== undefined) {
        this.reportRecovery();
      }
      return counted;
    }
    const { retryAfterMs, window } = await this.local.hit(limit, key);
    return { retryAfterMs, window: window && LOCAL_WINDOW + window };
  }

  async release(limit: RateLimit, key: string, window: string): Promise<void> {
    if (window.startsWith(LOCAL_WINDOW)) {
      await this.local.release(limit, key, window.slice(LOCAL_WINDOW.length));
    } else {
      await this.trySharedStore(() => this.shared.release(limit, key, window));
    }
  }

  async clear(limit: RateLimit, key: string): Promise<void> {
    await this.local.clear(limit, key);
    await this.trySharedStore(() => this.shared.clear(limit, key));
  }

  onApplicationShutdown(): void {
    this.shared.close();
  }

  /** Waits a few seconds for another failure, so that a Redis that fails now and then does not flood the log. */
  private reportRecovery(): void {
    if (
      this.failureLoggedAt !== undefined &&
      performance.now() >= this.retryAt + RETRY_AFTER_MS
    ) {
      this.failureLoggedAt = undefined;
      this.logger.log('Rate limits are shared between instances again');
    }
  }

  /** Undefined if the shared store failed, or did so a moment ago. */
  private async trySharedStore<T>(
    action: () => Promise<T>,
  ): Promise<T | undefined> {
    if (performance.now() < this.retryAt) {
      return undefined;
    }
    try {
      return await action();
    } catch (error) {
      const now = performance.now();
      this.retryAt = now + RETRY_AFTER_MS;
      if (
        this.failureLoggedAt === undefined ||
        now - this.failureLoggedAt >= REPEAT_LOG_AFTER_MS
      ) {
        this.failureLoggedAt = now;
        this.logger.error(
          `Rate limits are counted per instance, because Redis failed: ${error instanceof Error ? error.message || error.name : 'unknown error'}`,
        );
      }
      return undefined;
    }
  }
}
