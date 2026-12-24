import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import { createClient } from '@redis/client';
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
  private disconnected = false;

  constructor(url: string) {
    this.client = RedisRateLimitStore.createClient(url);
    // Emitted at every attempt to reconnect, so only the first one is logged
    this.client.on('error', (error: Error & { code?: string }) => {
      if (!this.disconnected) {
        this.disconnected = true;
        this.logger.error(
          `Redis connection failed: ${error.message || error.code || error.name}`,
        );
      }
    });
    this.client.on('ready', () => {
      this.disconnected = false;
      this.logger.log('Connected to Redis');
    });
  }

  /** Waits a moment for the connection. It keeps being tried in the background after that. */
  async connect(): Promise<void> {
    // Rejects only when close() is called before there was a connection
    const connected = this.client.connect().catch(() => undefined);
    await Promise.race([
      connected,
      delay(CONNECT_TIMEOUT_MS, undefined, { ref: false }),
    ]);
  }

  close(): void {
    this.client.destroy();
  }

  async hit(limit: RateLimit, key: string): Promise<RateLimitHit> {
    const [retryAfterMs, window] = (await this.client.eval(HIT, {
      keys: [this.redisKey(limit, key)],
      arguments: [String(limit.max), String(limit.windowMs), randomUUID()],
    })) as [number, string];
    return retryAfterMs > 0 ? { retryAfterMs } : { retryAfterMs: 0, window };
  }

  async release(limit: RateLimit, key: string, window: string): Promise<void> {
    await this.client.eval(RELEASE, {
      keys: [this.redisKey(limit, key)],
      arguments: [window],
    });
  }

  async clear(limit: RateLimit, key: string): Promise<void> {
    await this.client.del(this.redisKey(limit, key));
  }

  private redisKey(limit: RateLimit, key: string): string {
    return `${KEY_PREFIX}${limit.name.replaceAll(' ', '-')}:${key}`;
  }

  private static createClient(url: string) {
    return createClient({
      url,
      // A login must not wait for Redis to come back
      disableOfflineQueue: true,
      commandOptions: { timeout: COMMAND_TIMEOUT_MS, rejectInFlight: true },
      // Together these notice a connection that died without being closed
      pingInterval: PING_INTERVAL_MS,
      socket: {
        connectTimeout: CONNECT_TIMEOUT_MS,
        socketTimeout: 3 * PING_INTERVAL_MS,
        reconnectStrategy: (retries) =>
          Math.min(2 ** retries * 50, MAX_RECONNECT_DELAY_MS),
      },
    });
  }
}
