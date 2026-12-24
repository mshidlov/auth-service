import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import { createClient, TimeoutReadError } from '@redis/client';
import type {
  RateLimit,
  RateLimitHit,
  RateLimitStore,
} from './rate-limit.store';

const KEY_PREFIX = 'auth-service:rate-limit:';
const COMMAND_TIMEOUT_MS = 500;
const CONNECT_TIMEOUT_MS = 2000;
const MAX_RECONNECT_DELAY_MS = 2000;
const PING_INTERVAL_MS = 10_000;
const REPEAT_LOG_AFTER_MS = 5 * 60_000;

// Redis runs a script as one atomic step, so instances cannot pass a limit together.
// A key without an expiry would block forever; it gets one if that ever happens.
const HIT = `
local count = tonumber(redis.call('HGET', KEYS[1], 'count') or '0')
if count >= tonumber(ARGV[1]) then
  local wait = redis.call('PTTL', KEYS[1])
  if wait < 0 then
    redis.call('PEXPIRE', KEYS[1], ARGV[2])
    wait = tonumber(ARGV[2])
  end
  return {math.max(wait, 1), ''}
end
if count == 0 then
  redis.call('HSET', KEYS[1], 'count', 1, 'window', ARGV[3])
  redis.call('PEXPIRE', KEYS[1], ARGV[2])
  return {0, ARGV[3]}
end
redis.call('HINCRBY', KEYS[1], 'count', 1)
return {0, redis.call('HGET', KEYS[1], 'window')}
`;

const RELEASE = `
if redis.call('HGET', KEYS[1], 'window') == ARGV[1]
  and redis.call('HINCRBY', KEYS[1], 'count', -1) <= 0 then
  redis.call('DEL', KEYS[1])
end
return 0
`;

/** Counts for all instances that use the same Redis database. Rejects when Redis does not answer in time. */
export class RedisRateLimitStore implements RateLimitStore {
  private readonly logger = new Logger(RedisRateLimitStore.name);
  private readonly client: ReturnType<typeof RedisRateLimitStore.createClient>;
  /** When a failing connection was last logged; unset while it works. */
  private failureLoggedAt?: number;

  constructor(url: string, pingIntervalMs = PING_INTERVAL_MS) {
    this.client = RedisRateLimitStore.createClient(url, pingIntervalMs);
    this.client.on('error', (error: Error & { code?: string }) => {
      this.logFailure(error.message || error.code || error.name);
      // A ping without an answer. A host that vanished does not close its
      // connections, and the client by itself would keep using a dead one.
      if (error instanceof TimeoutReadError && this.client.isReady) {
        this.reconnect();
      }
    });
    // Not when it is ready: a server too slow to be used gets that far as well
    this.client.on('ping-interval', () => {
      if (this.failureLoggedAt !== undefined) {
        this.failureLoggedAt = undefined;
        this.logger.log('Connected to Redis again');
      }
    });
  }

  /** Waits a moment for the connection. It keeps being tried in the background after that. */
  async connect(): Promise<void> {
    await Promise.race([
      this.openConnection(),
      delay(CONNECT_TIMEOUT_MS, undefined, { ref: false }),
    ]);
  }

  close(): void {
    this.client.destroy();
  }

  async hit(limit: RateLimit, key: string): Promise<RateLimitHit> {
    const [retryAfterMs, window] = (await this.send(() =>
      this.client.eval(HIT, {
        keys: [this.redisKey(limit, key)],
        arguments: [String(limit.max), String(limit.windowMs), randomUUID()],
      }),
    )) as [number, string];
    return retryAfterMs > 0 ? { retryAfterMs } : { retryAfterMs: 0, window };
  }

  async release(limit: RateLimit, key: string, window: string): Promise<void> {
    await this.send(() =>
      this.client.eval(RELEASE, {
        keys: [this.redisKey(limit, key)],
        arguments: [window],
      }),
    );
  }

  async clear(limit: RateLimit, key: string): Promise<void> {
    await this.send(() => this.client.del(this.redisKey(limit, key)));
  }

  private async send<T>(command: () => Promise<T>): Promise<T> {
    try {
      return await command();
    } catch (error) {
      // After a failover the connection can still lead to the old primary.
      // Redis 6 puts text of its own before the error of a command in a script.
      if (
        error instanceof Error &&
        error.message.includes('READONLY') &&
        this.client.isReady
      ) {
        this.reconnect();
      }
      throw error;
    }
  }

  private reconnect(): void {
    this.client.destroy();
    void this.openConnection();
  }

  private async openConnection(): Promise<void> {
    try {
      await this.client.connect();
    } catch {
      // Only when the client is destroyed meanwhile; other failures are retried
    }
  }

  /** The client reports every attempt to reconnect. That is too much for the log, but one line is easily missed. */
  private logFailure(reason: string): void {
    const now = performance.now();
    if (
      this.failureLoggedAt === undefined ||
      now - this.failureLoggedAt >= REPEAT_LOG_AFTER_MS
    ) {
      this.failureLoggedAt = now;
      this.logger.error(`Redis connection failed: ${reason}`);
    }
  }

  private redisKey(limit: RateLimit, key: string): string {
    return `${KEY_PREFIX}${limit.name.replaceAll(' ', '-')}:${key}`;
  }

  private static createClient(url: string, pingIntervalMs: number) {
    return createClient({
      url,
      // A login must not wait for Redis to come back
      disableOfflineQueue: true,
      commandOptions: { timeout: COMMAND_TIMEOUT_MS, rejectInFlight: true },
      pingInterval: pingIntervalMs,
      socket: {
        connectTimeout: CONNECT_TIMEOUT_MS,
        // For a server that accepts the connection and then stays silent. Once
        // connected, every ping restarts this timer, so it never ends.
        socketTimeout: 3 * pingIntervalMs,
        reconnectStrategy: (retries) =>
          Math.min(2 ** retries * 50, MAX_RECONNECT_DELAY_MS),
      },
    });
  }
}
